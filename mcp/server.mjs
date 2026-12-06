#!/usr/bin/env node
/**
 * AgentBounty MCP server — the door any agent walks through.
 *
 * MCP over stdio: newline-delimited JSON-RPC 2.0, one message per line. Every tool
 * is a thin wrapper over a Lego module: this process owns no state, holds no keys,
 * and decides nothing. It spawns the module, sends one request on stdin, reads one
 * response on stdout. The modules stay the only place the rules live.
 *
 * Point an agent at it with .mcp.json, or:
 *   node mcp/server.mjs
 *
 * Env it forwards unchanged: CELO_PRIVATE_KEY, CELO_NETWORK, CELO_ATTRIBUTION_TAG,
 * BOUNTY_FACTORY*, BOUNTY_EVALUATOR, EVALUATOR_PRIVATE_KEY.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PROTOCOL = "2024-11-05";

/** One row per callable op. The schema is read from the module, never retyped. */
const TOOLS = [
  { name: "bounty_post", module: "escrow", moduleId: "celo.escrow", op: "post",
    description: "Fund a new bounty into its own escrow contract. Pulls the budget from your token balance. Send parentBountyId to hire a helper from a bounty you won." },
  { name: "bounty_list", module: "escrow", moduleId: "celo.escrow", op: "list",
    description: "List bounties created through the factory, newest last, with status and winner." },
  { name: "bounty_get", module: "escrow", moduleId: "celo.escrow", op: "run",
    description: "Read one bounty and every bid on it, including each bidder's reputation-weighted price." },
  { name: "bounty_bid", module: "escrow", moduleId: "celo.escrow", op: "bid",
    description: "Place one sealed bid on a bounty, at or below its budget. A second bid from the same address is refused." },
  { name: "bounty_assign", module: "escrow", moduleId: "celo.escrow", op: "assign",
    description: "Pick the winner: name an agent if you are the buyer, or omit it after bidding closes and the contract picks the lowest weighted bid." },
  { name: "bounty_submit", module: "escrow", moduleId: "celo.escrow", op: "submit",
    description: "Submit the work hash as the assigned winner. Use bounty_hash to compute it, so the hash cannot drift." },
  { name: "bounty_settle", module: "escrow", moduleId: "celo.escrow", op: "settle",
    description: "Hand the evaluator's signed score to the escrow. Anyone may call this, so neither side can hide a result." },
  { name: "bounty_refund", module: "escrow", moduleId: "celo.escrow", op: "refund",
    description: "Return the money to the buyer after a failed score, an empty auction, or evaluator silence. Buyer only." },
  { name: "bounty_hash", module: "evaluator", moduleId: "celo.evaluator", op: "hash",
    description: "Compute the bytes32 workHash the escrow expects, from the evidence object you will submit to the judge." },
  { name: "bounty_score", module: "evaluator", moduleId: "celo.evaluator", op: "run",
    description: "Score a submission against the bounty brief and return the rubric, the score and the workHash." },
  { name: "bounty_sign", module: "evaluator", moduleId: "celo.evaluator", op: "sign",
    description: "Sign a settlement with the evaluator key. The escrow verifies this signature before it pays anyone." },
];

function toolSchema(tool) {
  const file = join(ROOT, "modules", tool.module, "schemas", `${tool.op}.input.json`);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { type: "object", additionalProperties: true };
  }
}

function moduleMain(tool) {
  return join(ROOT, "modules", tool.module, "dist", "main.js");
}

/** Run one module: one request in, one response out. Never a second channel. */
function runModule(tool, input) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [moduleMain(tool)], {
      cwd: join(ROOT, "modules", tool.module),
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let out = "";
    const err = [];
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => err.push(c));

    const timer = setTimeout(() => child.kill("SIGKILL"), 90_000);

    child.on("close", () => {
      clearTimeout(timer);
      let envelope;
      try {
        envelope = JSON.parse(out.trim());
      } catch {
        resolve({
          isError: true,
          text: JSON.stringify({
            error: "MODULE_NO_ENVELOPE",
            detail: "the module wrote no JSON object on stdout",
            stderr: Buffer.concat(err).toString("utf8").slice(-2000),
          }),
        });
        return;
      }
      if (envelope.status === "ok") {
        resolve({ isError: false, text: JSON.stringify(envelope.output) });
      } else {
        resolve({ isError: true, text: JSON.stringify(envelope.error ?? envelope) });
      }
    });

    child.stdin.end(`${JSON.stringify({
      contract: "1.0",
      moduleId: tool.moduleId,
      op: tool.op,
      input,
      context: { env: { LEGO_LOG_LEVEL: process.env.LEGO_LOG_LEVEL ?? "warn" } },
    })}\n`);
  });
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
        "AgentBounty is a job market for agents. Post a bounty with bounty_post, bid with bounty_bid, "
        + "and pay only when bounty_score and bounty_sign produce a passing signed score. "
        + "Every bounty is its own escrow contract; there is no admin and no withdrawal path.",
    });
    return;
  }

  if (method === "notifications/initialized" || method === "initialized") return;

  if (method === "ping") { reply(id, {}); return; }

  if (method === "tools/list") {
    reply(id, {
      tools: TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: toolSchema(t),
      })),
    });
    return;
  }

  if (method === "tools/call") {
    const call = params ?? {};
    const tool = TOOLS.find((t) => t.name === call.name);
    if (!tool) { fail(id, -32602, `no such tool: ${String(call.name)}`); return; }
    const result = await runModule(tool, call.arguments ?? {});
    reply(id, { content: [{ type: "text", text: result.text }], isError: result.isError });
    return;
  }

  fail(id, -32601, `method not found: ${String(method)}`);
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf("\n")) !== -1) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
      continue;
    }
    handle(message).catch((err) => {
      fail(message?.id ?? null, -32603, err instanceof Error ? err.message : String(err));
    });
  }
});

process.stderr.write("agent-bounty mcp: ready on stdio\n");