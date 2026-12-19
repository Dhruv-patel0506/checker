import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const ex = (f) => fileURLToPath(new URL(`../examples/${f}`, import.meta.url));
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", cwd: tmpdir(), env: { ...process.env, CHECKER_NLI: "off" } });

test("cli: checks two files, from any working directory", () => {
  const r = run(ex("policy.txt"), ex("01-supported.txt"));
  assert.equal(r.status, 0);
  assert.match(r.stdout, /\[SUPPORTED\]/);
  assert.match(r.stdout, /Overall: supported/);
});

test("cli: --json is valid JSON and --trace controls the per-claim steps", () => {
  const plain = JSON.parse(run(ex("policy.txt"), ex("03-in-between.txt"), "--json").stdout);
  assert.equal(plain.overall, "mixed");
  assert.equal(plain.claims[0].trace, undefined);
  const traced = JSON.parse(run(ex("policy.txt"), ex("03-in-between.txt"), "--json", "--trace").stdout);
  assert.ok(traced.claims[0].trace.length > 0);
});

test("cli: a missing file gives a readable error and exit code 2, not a stack trace", () => {
  const r = run(ex("policy.txt"), "/no/such/file.txt");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot read "\/no\/such\/file.txt"/);
  assert.doesNotMatch(r.stderr, /at .*node:/);
});

test("cli: wrong usage prints usage and exits 2", () => {
  const r = run(ex("policy.txt"));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Usage/);
});

test("cli: --demo runs every example", () => {
  const r = run("--demo");
  assert.equal(r.status, 0);
  for (const n of ["01-supported", "02-unsupported", "03-in-between", "04-contradicted", "05-off-topic"]) {
    assert.match(r.stdout, new RegExp(n));
  }
});

test("cli: --agents prints the discussion log, and --json gives the ledger", () => {
  const text = run(ex("policy.txt"), ex("03-in-between.txt"), "--agents");
  assert.equal(text.status, 0);
  assert.match(text.stdout, /QUESTIONS ASKED AND REASONS GIVEN/);
  const j = JSON.parse(run(ex("policy.txt"), ex("03-in-between.txt"), "--agents", "--json").stdout);
  assert.ok(j.ledger.length > 5);
  assert.equal(j.final.overall, "mixed");
});
