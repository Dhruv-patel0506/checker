import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkAnswer, splitUnits } from "../src/checker.js";

const read = (f) => readFileSync(new URL(`../examples/${f}`, import.meta.url), "utf8");
const policy = read("policy.txt");
const verdicts = (answer) => checkAnswer(policy, answer).claims.map((c) => c.verdict);

// ---- The three required cases -------------------------------------------------

test("case 1 - supported: every claim is backed by the policy", () => {
  const r = checkAnswer(policy, read("01-supported.txt"));
  assert.deepEqual(r.claims.map((c) => c.verdict), ["supported", "supported", "supported"]);
  assert.equal(r.overall, "supported");
  assert.match(r.claims[0].evidence, /within 14 days of delivery/);
});

test("case 2 - unsupported: invented claims get no evidence, and the wording says so honestly", () => {
  const r = checkAnswer(policy, read("02-unsupported.txt"));
  assert.deepEqual(r.claims.map((c) => c.verdict), ["unsupported", "unsupported"]);
  assert.equal(r.overall, "unsupported");
  for (const c of r.claims) {
    assert.equal(c.evidence, null, "must not present a weak match as evidence");
    assert.match(c.reason, /No evidence found/);
    assert.doesNotMatch(c.reason, /\bfalse\b|\bwrong\b|\bincorrect\b/i);
  }
});

test("case 3 - in between: one backed, one only partly backed, one invented", () => {
  const r = checkAnswer(policy, read("03-in-between.txt"));
  assert.deepEqual(r.claims.map((c) => c.verdict), ["supported", "partial", "unsupported"]);
  assert.equal(r.overall, "mixed");
  assert.match(r.claims[1].reason, /range/);
});

// ---- Stretch cases ------------------------------------------------------------

test("contradicted: negation flip and a changed number are both caught", () => {
  const r = checkAnswer(policy, read("04-contradicted.txt"));
  assert.deepEqual(r.claims.map((c) => c.verdict), ["contradicted", "contradicted"]);
  assert.equal(r.overall, "contradicted");
  assert.match(r.claims[0].evidence, /cannot be returned/);
  assert.match(r.claims[1].reason, /2 days.*14 days/);
});

test("off topic: shares no content word with the document", () => {
  assert.deepEqual(verdicts(read("05-off-topic.txt")), ["off_topic"]);
});

test("a confident answer that changes only one number is caught (30 vs 14 days)", () => {
  const [c] = checkAnswer(policy, "Items can be returned within 30 days of delivery for a full refund.").claims;
  assert.equal(c.verdict, "contradicted");
  assert.match(c.reason, /30 days.*14 days/);
});

test("an absolute word the document never uses downgrades an otherwise matching claim", () => {
  const [c] = checkAnswer(policy, "Items can always be returned within 14 days of delivery for a full refund.").claims;
  assert.equal(c.verdict, "partial");
  assert.match(c.reason, /always/);
});

test("omitted facts: reports limits the answer never mentioned, but only for an on-topic answer", () => {
  const onTopic = checkAnswer(policy, "Items can be returned within 14 days of delivery for a full refund.");
  assert.ok(onTopic.omitted.some((o) => /Sale items cannot be returned/.test(o.fact)));
  assert.deepEqual(checkAnswer(policy, read("05-off-topic.txt")).omitted, []);
});

// ---- Our own checks on the checker --------------------------------------------

test("deterministic: same input gives identical output", () => {
  const a = checkAnswer(policy, read("03-in-between.txt"));
  const b = checkAnswer(policy, read("03-in-between.txt"));
  assert.deepEqual(a, b);
});

test("empty answer is reported as empty, not as supported", () => {
  assert.equal(checkAnswer(policy, "").overall, "empty");
});

test("splitUnits splits sentences, bullets and 'but' clauses", () => {
  assert.deepEqual(splitUnits("One thing. Another thing; third thing\n- a bullet\n1. numbered"), [
    "One thing", "Another thing", "third thing", "a bullet", "numbered",
  ]);
  assert.deepEqual(splitUnits("Items may be returned, but shipping is not refunded."), [
    "Items may be returned", "shipping is not refunded",
  ]);
});

// ---- Known limitation, pinned so nobody mistakes it for a feature -------------

test("KNOWN LIMITATION: a correct paraphrase is only 'partial' (word overlap cannot see synonyms)", () => {
  assert.deepEqual(verdicts(read("06-paraphrase-known-miss.txt")), ["partial"]);
});

// ---- Regressions from the review round (docs/review-log.md) --------------------

test("review: a swapped direction word is not 'supported' (under vs over $50)", () => {
  const [c] = checkAnswer(policy, "Standard shipping is free for orders under $50.").claims;
  assert.equal(c.verdict, "contradicted");
  assert.match(c.reason, /under.*over/);
});

test("review: one changed word is not 'supported' (partial vs full refund)", () => {
  const [c] = checkAnswer(policy, "Items can be returned within 14 days of delivery for a partial refund.").claims;
  assert.equal(c.verdict, "contradicted");
});

test("review: a dropped exception is not 'supported'", () => {
  const plans = "All plans except Basic include API access.";
  const [c] = checkAnswer(plans, "Basic plan includes API access.").claims;
  assert.notEqual(c.verdict, "supported");
  assert.match(c.reason, /except/);
});

test("review: right words but the wrong clause cannot be 'supported' (return shipping is free)", () => {
  const [c] = checkAnswer(policy, "Return shipping is free.").claims;
  assert.notEqual(c.verdict, "supported");
  assert.match(c.evidence, /Return shipping costs \$6/);
});

test("review: business vs calendar days is a mismatch and cites the refund clause", () => {
  const [c] = checkAnswer(policy, "Refunds take 5 to 7 calendar days.").claims;
  assert.equal(c.verdict, "contradicted");
  assert.match(c.evidence, /business days/);
});

test("review: a negation flip that is cancelled by a direction flip is only 'partial'", () => {
  const [c] = checkAnswer(policy, "Items cannot be returned after 14 days.").claims;
  assert.equal(c.verdict, "partial");
});

test("review: an empty reference is warned about, not silently 'unsupported'", () => {
  const r = checkAnswer("", "Items can be returned within 14 days.");
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /reference has no checkable text/);
});

test("review: 'and' splits two real claims but not a list", () => {
  assert.equal(splitUnits("Sale items cannot be returned and refunds arrive within five days").length, 2);
  assert.equal(splitUnits("Items must be unused and in their original packaging").length, 1);
});

test("review: the 'supported' wording never claims the answer is true", () => {
  const [c] = checkAnswer(policy, "Items can be returned within 14 days of delivery for a full refund.").claims;
  assert.equal(c.verdict, "supported");
  assert.match(c.reason, /not proof/);
});

// ---- Known limitation 2: pronoun/role swap is invisible to word overlap --------

test("KNOWN LIMITATION: swapping who acts (you ship vs we receive) is still marked supported", () => {
  const [c] = checkAnswer(policy, "Refunds are issued within 5 to 7 business days after you ship the item.").claims;
  assert.equal(c.verdict, "supported"); // wrong, and documented in the README
});
