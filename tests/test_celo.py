#!/usr/bin/env python3
"""Tests for the Celo implementation of the lego contract.

Two layers, deliberately:

  OFFLINE (always run)  manifests, schemas, generated types, and the app's handling
                        of ok / error / crash envelopes — driven by a fake module so
                        no chain is touched.
  LIVE (opt-in)         conformance and real calls against forno.celo.org. Enable with
                        CELO_LIVE=1. The framework's rules forbid network access in the
                        suite, and a chain is as networked as it gets.

Run:
    python3 tests/test_celo.py
    CELO_LIVE=1 python3 tests/test_celo.py
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODULES = os.path.join(ROOT, "modules")
APP_DIR = os.path.join(ROOT, "app")
APP = os.path.join(APP_DIR, "dist", "cli.js")
TYPES_TOOL = os.path.join(ROOT, "tools", "lego_types.py")
CONFORM_TOOL = os.path.join(ROOT, "tools", "lego_conform.py")

MODULE_DIRS = {"celo.block": "block", "celo.balance": "balance", "celo.tx": "tx"}

LIVE = os.environ.get("CELO_LIVE") == "1"


def ensure_app_built() -> None:
    """The compiled app is not committed; build it once per run if it is missing.

    Building needs the app's dev dependencies. On a fresh clone they are absent, and
    `npx tsc` would reach the network — which the framework's rules forbid in the
    suite. So skip with an instruction instead of silently going online.
    """
    if os.path.isfile(APP):
        return
    if not os.path.isdir(os.path.join(APP_DIR, "node_modules")):
        raise unittest.SkipTest(
            "app is not built and its dependencies are not installed; "
            "run: (cd app && npm ci && npm run build)")
    subprocess.run(["npx", "tsc"], cwd=APP_DIR, capture_output=True, timeout=300,
                   check=False)


def run_app(args, env=None):
    ensure_app_built()
    merged = dict(os.environ)
    merged.pop("CELO_MODULES_DIR", None)
    if env:
        merged.update(env)
    return subprocess.run(["node", APP] + list(args), capture_output=True,
                          text=True, timeout=120, env=merged)


# ---------------------------------------------------------------------------
# offline: the modules as artifacts
# ---------------------------------------------------------------------------

class ModuleArtifacts(unittest.TestCase):
    def test_three_celo_modules_are_present(self):
        found = {}
        for name in sorted(os.listdir(MODULES)):
            manifest_path = os.path.join(MODULES, name, "lego.json")
            if os.path.isfile(manifest_path):
                with open(manifest_path) as f:
                    found[json.load(f)["id"]] = name
        self.assertEqual(set(found), set(MODULE_DIRS))

    def test_each_module_declares_the_chain_it_reads(self):
        for mid, name in MODULE_DIRS.items():
            with open(os.path.join(MODULES, name, "lego.json")) as f:
                manifest = json.load(f)
            reads = manifest["effects"]["reads"]
            self.assertTrue(any("forno.celo.org" in r for r in reads),
                            f"{mid} reads a chain but does not declare it")
            self.assertTrue(manifest["nondeterministic"],
                            f"{mid} returns live chain state; it cannot claim determinism")

    def test_generated_types_match_the_schemas(self):
        """A stale wire.ts types fields the schema no longer has."""
        for mid, name in MODULE_DIRS.items():
            proc = subprocess.run(
                [sys.executable, TYPES_TOOL, os.path.join(MODULES, name),
                 "--lang", "ts", "--check"],
                capture_output=True, text=True, timeout=120)
            self.assertEqual(proc.returncode, 0,
                             f"{mid}: {proc.stderr.strip() or proc.stdout.strip()}")

    def test_schemas_are_valid_json(self):
        for name in MODULE_DIRS.values():
            for schema in ("run.input.json", "run.output.json"):
                path = os.path.join(MODULES, name, "schemas", schema)
                with open(path) as f:
                    parsed = json.load(f)
                self.assertIsInstance(parsed, dict)


# ---------------------------------------------------------------------------
# offline: the app's side of the contract
# ---------------------------------------------------------------------------

FAKE_OK = '''import json, sys
req = json.load(sys.stdin)
print(json.dumps({"contract": "1.0", "callId": req["callId"], "status": "ok",
                  "output": {"echoed": req["input"]}}))
'''

FAKE_ERROR = '''import json, sys
req = json.load(sys.stdin)
print(json.dumps({"contract": "1.0", "callId": req["callId"], "status": "error",
                  "error": {"code": "SOURCE_UNAVAILABLE", "message": "upstream said no",
                            "retryable": True}}))
sys.exit(0 if False else 1)
'''

FAKE_CRASH = '''import sys
sys.stdin.read()
raise RuntimeError("boom")
'''

FAKE_WRONG_CALL = '''import json, sys
req = json.load(sys.stdin)
print(json.dumps({"contract": "1.0", "callId": "not-the-one-i-was-given",
                  "status": "ok", "output": {}}))
'''


class AppContract(unittest.TestCase):
    """The consumer must tell ok, error and crash apart. Proven without a chain."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="celo-app-")
        self.mods = os.path.join(self.tmp, "modules")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _fake(self, name, module_id, code):
        d = os.path.join(self.mods, name)
        os.makedirs(os.path.join(d, "schemas"))
        with open(os.path.join(d, "lego.json"), "w") as f:
            json.dump({
                "manifestVersion": "1", "id": module_id, "version": "1.0.0",
                "contract": "1.0", "title": name, "kind": "other",
                "command": ["python3", "main.py"],
                "ops": {"run": {"inputSchema": "./schemas/run.input.json",
                                "outputSchema": "./schemas/run.output.json",
                                "description": "fake"}},
                "effects": {"reads": [], "writes": [], "destructive": False},
            }, f)
        for schema in ("run.input.json", "run.output.json"):
            with open(os.path.join(d, "schemas", schema), "w") as f:
                json.dump({"type": "object"}, f)
        with open(os.path.join(d, "main.py"), "w") as f:
            f.write(code)
        return d

    def test_list_reports_capabilities(self):
        self._fake("echo", "fake.echo", FAKE_OK)
        proc = run_app(["list"], env={"CELO_MODULES_DIR": self.mods})
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("fake.echo", proc.stdout)
        self.assertIn("run", proc.stdout)

    def test_ok_envelope_is_unwrapped(self):
        self._fake("echo", "fake.echo", FAKE_OK)
        proc = run_app(["run", "fake.echo", '{"hello":"world"}'],
                       env={"CELO_MODULES_DIR": self.mods})
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(json.loads(proc.stdout), {"echoed": {"hello": "world"}})

    def test_reported_error_exits_1_and_prints_the_code(self):
        self._fake("err", "fake.err", FAKE_ERROR)
        proc = run_app(["run", "fake.err", "{}"], env={"CELO_MODULES_DIR": self.mods})
        self.assertEqual(proc.returncode, 1, proc.stdout + proc.stderr)
        self.assertIn("SOURCE_UNAVAILABLE", proc.stderr)

    def test_crash_is_not_a_reported_error(self):
        """An uncaught exception exits 1 with no envelope — a crash, not a failure."""
        self._fake("crash", "fake.crash", FAKE_CRASH)
        proc = run_app(["run", "fake.crash", "{}"], env={"CELO_MODULES_DIR": self.mods})
        self.assertEqual(proc.returncode, 3, proc.stdout + proc.stderr)
        self.assertIn("crashed", proc.stderr)

    def test_callid_mismatch_is_a_crash(self):
        self._fake("wrong", "fake.wrong", FAKE_WRONG_CALL)
        proc = run_app(["run", "fake.wrong", "{}"], env={"CELO_MODULES_DIR": self.mods})
        self.assertEqual(proc.returncode, 3, proc.stdout + proc.stderr)
        self.assertIn("callId", proc.stderr)

    def test_unknown_module_exits_2(self):
        self._fake("echo", "fake.echo", FAKE_OK)
        proc = run_app(["run", "nope.nothing", "{}"], env={"CELO_MODULES_DIR": self.mods})
        self.assertEqual(proc.returncode, 2)
        self.assertIn("no module", proc.stderr)

    def test_bad_input_json_is_rejected_before_spawning(self):
        self._fake("echo", "fake.echo", FAKE_OK)
        proc = run_app(["run", "fake.echo", "{not json"], env={"CELO_MODULES_DIR": self.mods})
        self.assertEqual(proc.returncode, 2)
        self.assertIn("not valid JSON", proc.stderr)


# ---------------------------------------------------------------------------
# live: the real chain
# ---------------------------------------------------------------------------

@unittest.skipUnless(LIVE, "set CELO_LIVE=1 to run against forno.celo.org")
class LiveChain(unittest.TestCase):
    def test_every_module_conforms(self):
        for mid, name in MODULE_DIRS.items():
            proc = subprocess.run(
                [sys.executable, CONFORM_TOOL, os.path.join(MODULES, name),
                 "--examples", "--json"],
                capture_output=True, text=True, timeout=180)
            report = json.loads(proc.stdout)
            self.assertTrue(report["conforms"],
                            f"{mid} does not conform: {report['failures']}")

    def test_block_reads_a_real_block(self):
        proc = run_app(["block", "latest"])
        self.assertEqual(proc.returncode, 0, proc.stderr)
        block = json.loads(proc.stdout)
        self.assertGreater(block["number"], 80_000_000)
        self.assertTrue(block["hash"].startswith("0x"))

    def test_balance_of_the_zero_address_parses(self):
        proc = run_app(["balance", "0x0000000000000000000000000000000000000000"])
        self.assertEqual(proc.returncode, 0, proc.stderr)
        balance = json.loads(proc.stdout)
        self.assertEqual(balance["address"], "0x0000000000000000000000000000000000000000")
        self.assertGreaterEqual(int(balance["wei"]), 0)

    def test_unknown_transaction_is_a_reported_error(self):
        fake_hash = "0x" + "11" * 32
        proc = run_app(["tx", fake_hash])
        self.assertEqual(proc.returncode, 1, proc.stdout + proc.stderr)
        self.assertIn("TX_NOT_FOUND", proc.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
