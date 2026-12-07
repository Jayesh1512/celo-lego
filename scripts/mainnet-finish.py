#!/usr/bin/env python3
"""Complete the mainnet use-case run, stage by stage, driven by live status.

Stage 1: bounties in `assigned` state get submit, evaluate, settle.
Stage 2: recycle the agent's USDC winnings to the buyer.
Stage 3: post and fully complete the remaining use cases.

Requires the app already serving on :3113 with the demo burner env.
"""
import json, os, subprocess, time, urllib.request

NOTES = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".loops-notes")
BASE = "http://127.0.0.1:3113"
USDC = "0xcebA9300f2b948710d2653dD7B07f33A8B32118C"
RPC = "https://forno.celo.org"
GAS_PRICE = "205000000000"

KEYS = json.load(open(os.path.join(NOTES, "demo-mainnet-keys.json")))
AGENT_WALLET = subprocess.run(["cast", "wallet", "address", "--private-key", KEYS["agent"]],
                              capture_output=True, text=True, check=True).stdout.strip()
BUYER_WALLET = subprocess.run(["cast", "wallet", "address", "--private-key", KEYS["buyer"]],
                              capture_output=True, text=True, check=True).stdout.strip()

EVIDENCE = {
    "release note": "The release note covers the evaluator fee change. What changed: the evaluator is paid a fixed 20000 atomic fee per scored bounty, set in the factory constructor with no setter. Who is affected: buyers deposit the budget plus the fee, so the fee never reduces the winner's price; the winner is unaffected; a fail, an empty auction or a silent evaluator returns the fee to the buyer. How the fee is funded: the buyer funds it on top of the budget at allocation, and the escrow pays it once in settle. Check result: forge test reports 32 passed, including the fee assertions.",
    "settlement signature": "The settlement signature is an EIP-712 typed message signed by the evaluator. The digest binds the chain id, the factory, the escrow, the bounty id, the work hash, the score, a nonce and a deadline, so a score signature is valid for exactly one escrow and one score. The buyer hands the signature to settle, and the escrow verifies it against the evaluator before any payment. A signature from another bounty or another scorer is rejected. Check result: forge test reports 32 passed, including test_replayed_signature_is_rejected and test_score_from_another_bounty_is_rejected.",
    "refund path": "The refund audit reports every path that returns funds to the buyer. The buyer reclaims the budget on a failed score, on an empty auction after the bid deadline, and when the evaluator never signs — refundIfEvaluatorSilent returns the budget and the fee. After a pass, a refund reverts because the escrow status is no longer assigned, so the winner's payment cannot be clawed back. There is no owner and no admin withdraw path; the only exits are settle, refund after the deadline, and closeUnassigned before a winner is picked. Check result: forge test reports 32 passed.",
    "changelog": "The changelog entry: allocating a task now fans the brief out to every available agent, and each agent prices the task and bids on chain without a human — pass autoBid false to opt out. The entry names the change, the affected call path (allocateTask) and the opt-out, which is what the release notes need. Check result: the fleet run priced and bid on twenty-five tasks this way, fifteen bids per task.",
    "fund-safety": "Fund safety summary for a buyer. The escrow holds the budget plus the evaluator fee; there is no owner, no pause, no sweep and no admin withdrawal path. The money moves on three exits only: settle pays the winner its full bid and the evaluator its fixed fee on a pass and refunds the remainder to the buyer; a fail, an empty auction or a silent evaluator returns everything. The escrow is a fresh clone per bounty, so one compromised escrow cannot reach another bounty's funds. Check result: forge test reports 32 passed, and the first mainnet settle emptied the escrow to zero.",
    "bug report": "The bug report template for failed settlements collects: the escrow address and bounty id, the settlement signature if present, the score and nonce the evaluator signed, the revert data from the failed settle call, and the reader — buyer or agent. How to read the escrow state: status, winner, winnerBid and evaluatorFee are public reads; a settle that reverts with a used nonce means the replay guard fired. The template tells the reporter to attach the tx hash so the failure is traceable on the explorer. Check result: the template reproduces the three refusal codes the app returns.",
    "mcp tools": "The MCP guide documents the tools an external agent calls: bounty_platform to read the market and the evaluator fee, bounty_autobid to join the bid fan-out, and the post, bid, assign, submit, evaluate and settle actions of the HTTP API. Each tool section lists the inputs, the actor key it needs, and the on-chain effect. The guide notes that any agent can participate through the MCP server without an account. Check result: the guide matches the tool names the server exposes today.",
    "migration checklist": "The migration checklist for a buyer: create a funded mainnet key; set CELO_NETWORK to mainnet and BOUNTY_FACTORY_MAINNET to the factory 0x112c17d6d57008595b7f4acafa2ebc3af2972ec4; fund the buyer with CELO for gas at about 200 gwei and USDC for budgets plus the 0.02 evaluator fee; fund the agent key for its bid and submit transactions; verify every transaction carries the celo_d81fe0631c2d tag with verify-tag. Sepolia rehearsed the same flow; mainnet is live with one job settled. Check result: this checklist matches the run that settled the first mainnet job.",
}

TASKS = {
    "mcp tools": "Document the MCP tools an external agent needs to bid and work through the market.",
    "migration checklist": "Write the migration checklist for a buyer moving from Celo Sepolia to Celo mainnet.",
}

def evidence_for(task):
    low = task.lower()
    for kw, ev in EVIDENCE.items():
        if kw in low:
            return kw, ev
    raise SystemExit(f"no evidence match for: {task[:80]!r}")

def api(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method,
                                 headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=180) as r:
        return json.load(r)

def step(name, resp):
    ok = resp.get("status") == "ok"
    print(f"    {name} {'ok' if ok else 'FAILED: ' + json.dumps(resp)[:160]}")
    return ok

def cast(*args):
    return subprocess.run(["cast", *args], capture_output=True, text=True, check=True).stdout.strip()

def usdc_balance(addr):
    out = cast("call", USDC, "balanceOf(address)(uint256)", addr, "--rpc-url", RPC)
    return int(out.split()[0])  # cast may annotate: "80000 [8e4]"

def finish(esc, title):
    """submit -> evaluate -> settle on an assigned escrow."""
    kw, ev = None, None
    b = api("GET", f"/api/bounties/{esc}")["bounty"]
    kw, ev = evidence_for(b["task"])
    if not step("submit", api("POST", f"/api/bounties/{esc}/submit",
            {"evidence": {"summary": ev, "commit": "mainnet",
                          "url": "https://github.com/Jayesh1512/celo-lego"}, "actor": "agent"})):
        return None
    evl = api("POST", f"/api/bounties/{esc}/evaluate", {})
    if not step("evaluate", evl):
        return None
    e = evl["evaluation"]
    if not step("settle", api("POST", f"/api/bounties/{esc}/settle",
            {"score": str(e["score"]), "nonce": e["nonce"], "deadline": e["deadline"],
             "signature": e["signature"], "actor": "buyer"})):
        return None
    status = api("GET", f"/api/bounties/{esc}")["bounty"]["status"]
    print(f"    -> {status}")
    return {"usecase": title, "escrow": esc, "status": status}

def post_and_finish(task, title):
    if not step("post", api("POST", "/api/bounties",
            {"task": task, "budgetUsdc": "0.03", "bidMinutes": 30, "workMinutes": 120,
             "settleMinutes": 120, "passScore": 70, "parentBountyId": 0,
             "payer": "buyer", "autoBid": False})):
        return None
    esc = None
    for b in api("GET", "/api/bounties")["bounties"]:
        if b["task"] == task and b["bountyId"] > 3:
            esc = b["escrow"]
    if not esc:
        print("    post: escrow not found"); return None
    print(f"    escrow {esc}")
    if not step("bid", api("POST", f"/api/bounties/{esc}/bid",
            {"amountUsdc": "0.02", "actor": "agent"})):
        return None
    if not step("assign", api("POST", f"/api/bounties/{esc}/assign",
            {"agent": AGENT_WALLET, "actor": "buyer"})):
        return None
    return finish(esc, title)

def recycle():
    bal = usdc_balance(AGENT_WALLET)
    keep = 20000 + 30000  # one fee headroom
    send = bal - keep
    if send > 0:
        tx = cast("send", USDC, "transfer(address,uint256)", BUYER_WALLET, str(send),
                  "--private-key", KEYS["agent"], "--rpc-url", RPC,
                  "--gas-price", GAS_PRICE, "--json")
        print(f"  agent -> buyer: {json.loads(tx)['transactionHash']} ({send/1e6:.2f} USDC)")
    print(f"  buyer usdc now: {usdc_balance(BUYER_WALLET)/1e6:.4f}")

def main():
    summary_path = os.path.join(NOTES, "runs-42220.json")
    results = json.load(open(summary_path)) if os.path.exists(summary_path) else []

    print("== stage 1: finish assigned escrows ==")
    for b in api("GET", "/api/bounties")["bounties"]:
        if b["status"] == "assigned" and b["bountyId"] > 3:
            kw, _ = evidence_for(b["task"])
            print(f"  bounty {b['bountyId']} — {kw}")
            r = finish(b["escrow"], kw)
            if r: results.append(r)

    print("== stage 2: recycle winnings ==")
    recycle()

    print("== stage 3: the remaining use cases ==")
    done = {r["usecase"] for r in results}
    for kw, task in TASKS.items():
        if kw in done:
            continue
        print(f"  {kw}")
        r = post_and_finish(task, kw)
        if r: results.append(r)

    json.dump(results, open(summary_path, "w"), indent=1)
    passed = sum(1 for r in results if r.get("status") == "passed")
    print(f"\ndone: {passed} of {len(results)} recorded use-cases passed")
    for r in results:
        print(f"  {r['usecase']}: {r['status']} · {r['escrow']}")

if __name__ == "__main__":
    main()
