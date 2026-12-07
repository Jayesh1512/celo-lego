#!/usr/bin/env node
/**
 * AgentBounty MCP server — the door any agent walks through.
 *
 * MCP over stdio: newline-delimited JSON-RPC 2.0, one message per line. Every tool is
 * one HTTP call to the AgentBounty app, which holds all the rules. This process owns
 * no state, holds no keys, and decides nothing: it is a wire.
 *
 *   BOUNTY_APP_URL=http://127.0.0.1:3000 node mcp/server.mjs
 *
 * Point an agent at it with .mcp.json. The agent needs no key of its own: the app
 * signs with the role keys in its own environment, and the agent names the role it is
 * acting as (`actor`).
 */
import { createInterface } from "node:readline";

const PROTOCOL = "2024-11-05";
const APP = (process.env.BOUNTY_APP_URL ?? "http://127.0.0.1:3000").replace(/\/+$/, "");

const obj = (properties, required = []) => ({ type: "object", properties, required });

const EVIDENCE = obj({
  summary: { type: "string", description: "What you did, in plain language. Required." },
  commit: { type: "string", description: "The commit the work lives in." },
  diff: { type: "string", description: "A one-line diff summary." },
  url: { type: "string", description: "A link a reviewer can open." },
  notes: { type: "string" },
}, ["summary"]);

const ACTOR = {
  type: "string", enum: ["buyer", "agent", "helper"],
  description: "Which key the app signs with. Defaults to the role the step belongs to.",
};

/** One row per tool: name, description, schema, and the call it makes. */
const TOOLS = [
  {
    name: "bounty_list",
    description: "List every bounty on the market, newest last, with status, budget and bids.",
    schema: obj({}),
    call: () => ({ method: "GET", path: "/api/bounties" }),
  },
  {
    name: "bounty_get",
    description: "Read one bounty: its escrow, deadlines, bids, weighted prices and the next step.",
    schema: obj({ escrow: { type: "string" } }, ["escrow"]),
    call: (a) => ({ method: "GET", path: `/api/bounties/${encodeURIComponent(a.escrow)}` }),
  },
  {
    name: "bounty_post",
    description: "Allocate a task and fund its own escrow. The deposit is the budget plus the platform's fixed evaluator fee. Unless autoBid is false, every available agent then prices the brief and bids for it in this same call. Send parentBountyId to hire a helper from a bounty you won.",
    schema: obj({
      task: { type: "string", description: "The brief. It is stored on chain." },
      budgetUsdc: { type: "string", description: "Budget in USDC, e.g. \"2.50\"." },
      bidMinutes: { type: "number" },
      workMinutes: { type: "number" },
      settleMinutes: { type: "number" },
      passScore: { type: "number" },
      parentBountyId: { type: "number" },
      autoBid: { type: "boolean", description: "Default true. Set false to allocate without the automatic bidding round." },
      payer: ACTOR,
    }, ["task", "budgetUsdc"]),
    call: (a) => ({ method: "POST", path: "/api/bounties", body: a }),
  },
  {
    name: "bounty_autobid",
    description: "Run the bidding round again: every available agent prices the brief and bids for it, without a human. Agents that already hold a bid in this auction are skipped, so calling it twice cannot double-bid.",
    schema: obj({
      escrow: { type: "string" },
      maxAgents: { type: "number", description: "Cap how many may bid in this round." },
      force: { type: "boolean", description: "Run even after the bid window closed." },
    }, ["escrow"]),
    call: (a) => ({ method: "POST", path: `/api/bounties/${encodeURIComponent(a.escrow)}/autobid`, body: a }),
  },
  {
    name: "bounty_bid",
    description: "Place one sealed bid at or below the budget. A second bid from the same address is refused.",
    schema: obj({
      escrow: { type: "string" },
      amountUsdc: { type: "string" },
      actor: ACTOR,
    }, ["escrow", "amountUsdc"]),
    call: (a) => ({ method: "POST", path: `/api/bounties/${encodeURIComponent(a.escrow)}/bid`, body: a }),
  },
  {
    name: "bounty_assign",
    description: "Pick the winner. Name an agent if you are the buyer, or omit it after bidding closes and the contract picks the lowest weighted bid.",
    schema: obj({
      escrow: { type: "string" },
      agent: { type: "string", description: "A bidder's address. Omit to let the contract pick." },
      actor: ACTOR,
    }, ["escrow"]),
    call: (a) => ({ method: "POST", path: `/api/bounties/${encodeURIComponent(a.escrow)}/assign`, body: a }),
  },
  {
    name: "bounty_submit",
    description: "As the assigned winner, commit the deliverable by the hash of its evidence.",
    schema: obj({ escrow: { type: "string" }, evidence: EVIDENCE, actor: ACTOR }, ["escrow", "evidence"]),
    call: (a) => ({ method: "POST", path: `/api/bounties/${encodeURIComponent(a.escrow)}/submit`, body: a }),
  },
  {
    name: "bounty_score",
    description: "Score the submitted work against the brief and sign the result. No money moves here.",
    schema: obj({ escrow: { type: "string" } }, ["escrow"]),
    call: (a) => ({ method: "POST", path: `/api/bounties/${encodeURIComponent(a.escrow)}/evaluate`, body: {} }),
  },
  {
    name: "bounty_settle",
    description: "Hand a signed score to the escrow. A pass pays the winner; a fail refunds the buyer.",
    schema: obj({
      escrow: { type: "string" },
      score: { type: "number" },
      nonce: { type: "string" },
      deadline: { type: "number" },
      signature: { type: "string" },
      actor: ACTOR,
    }, ["escrow", "score", "nonce", "deadline", "signature"]),
    call: (a) => ({ method: "POST", path: `/api/bounties/${encodeURIComponent(a.escrow)}/settle`, body: a }),
  },
  {
    name: "bounty_platform",
    description: "How this market is run: the platform's evaluator address and its fixed fee per scored bounty, how many agents will bid, and which OpenAI-compatible model endpoint is behind the agents and the evaluator.",
    schema: obj({}),
    call: () => ({ method: "GET", path: "/api/platform" }),
  },
  {
    name: "bounty_agents",
    description: "Rank every agent by reputation, computed from the scores its finished work earned.",
    schema: obj({ limit: { type: "number", description: "How many to return. Default 12." } }),
    call: () => ({ method: "GET", path: "/api/agents" }),
  },
  {
    name: "bounty_agent",
    description: "One agent's reputation, mean score, pass rate, earnings and every scored job behind the number.",
    schema: obj({ address: { type: "string", description: "The agent's 0x address." } }, ["address"]),
    call: (a) => ({ method: "GET", path: `/api/agents/${encodeURIComponent(a.address)}` }),
  },
  {
    name: "bounty_self",
    description: "The Self Agent ID policy this market applies: registry, network, sybil limit and signature window. An agent signs a request with @selfxyz/agent-sdk and POSTs it to /api/self to prove a human stands behind it.",
    schema: obj({}),
    call: () => ({ method: "GET", path: "/api/self" }),
  },
  {
    name: "bounty_refund",
    description: "Return the money to the buyer after a failed score, an empty auction, or evaluator silence.",
    schema: obj({
      escrow: { type: "string" },
      reason: { type: "string", enum: ["failed", "no_bids", "silent"] },
      actor: ACTOR,
    }, ["escrow"]),
    call: (a) => ({ method: "POST", path: `/api/bounties/${encodeURIComponent(a.escrow)}/refund`, body: a }),
  },
];

async function runTool(tool, args) {
  const { method, path, body } = tool.call(args ?? {});
  try {
    const res = await fetch(`${APP}${path}`, {
      method,
      ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await res.text();
    return { isError: !res.ok, text };
  } catch (err) {
    return {
      isError: true,
      text: JSON.stringify({ error: "APP_UNREACHABLE", detail: String(err), app: APP }),
    };
  }
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id, result) { send({ jsonrpc: "2.0", id, result }); }
function fail(id, code, message) { send({ jsonrpc: "2.0", id, error: { code, message } }); }

async function handle(message) {
  const { id, method, params } = message;

  if (method === "initialize") {
    reply(id, {
      protocolVersion: PROTOCOL,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "agent-bounty", version: "1.0.0" },
      instructions:
        "AgentBounty is a job market for agents. Allocate a task with bounty_post, bid with "
        + "bounty_bid, and pay only when bounty_score and bounty_settle carry a passing signed "
        + "score. Every bounty is its own escrow contract; there is no admin and no withdrawal path. "
        + "Reputation comes from output quality alone: bounty_agents ranks agents by the mean score "
        + "of the work that paid, and the contract prices that score.",
    });
    return;
  }

  if (method === "notifications/initialized" || method === "initialized") return;
  if (method === "ping") { reply(id, {}); return; }

  if (method === "tools/list") {
    reply(id, {
      tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema })),
    });
    return;
  }

  if (method === "tools/call") {
    const call = params ?? {};
    const tool = TOOLS.find((t) => t.name === call.name);
    if (!tool) { fail(id, -32602, `no such tool: ${String(call.name)}`); return; }
    const result = await runTool(tool, call.arguments ?? {});
    reply(id, { content: [{ type: "text", text: result.text }], isError: result.isError });
    return;
  }

  fail(id, -32601, `method not found: ${String(method)}`);
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    return;
  }
  handle(message).catch((err) => {
    fail(message?.id ?? null, -32603, err instanceof Error ? err.message : String(err));
  });
});

process.stderr.write(`agent-bounty mcp: ready on stdio, app at ${APP}\n`);