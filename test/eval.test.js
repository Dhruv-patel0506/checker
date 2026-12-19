import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate, loadSet } from "../eval/run.js";

const set = loadSet();
const r = evaluate(set);

test("eval: the labelled set is big enough to mean something", () => {
  assert.ok(set.cases.length >= 55);
  assert.ok(r.overall.claims >= 60);
});

test("eval: the misses are exactly the known, documented ones (no silent drift in either direction)", () => {
  const failing = [...new Set(r.failures.map((f) => f.id))].sort();
  assert.deepEqual(
    failing,
    [...set.known_misses].sort(),
    "The checker's misses changed. If you improved it, remove the fixed ids from known_misses and update the README numbers. If you broke it, fix the regression.",
  );
});

test("eval: the only wrong claim marked supported is the documented b25 (a swap the clause does not name a side for)", () => {
  const dangerous = r.failures.filter((f) => f.kind === "dangerous");
  assert.deepEqual(dangerous.map((f) => f.id), ["b25"]); // "refunded only if YOU cancel": the clause names no side (see docs/role-swap.md)
});
