import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkAnswer, splitUnits, stem, quantities, normalise } from "../src/checker.js";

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

// ---- Role swaps: who does the action ---------------------------------------------------

test("who acts: 'after you mail / drop off / ship the item' is no longer trusted (the clause says 'we receive')", () => {
  for (const verb of ["mail", "drop off", "ship"]) {
    const [c] = checkAnswer(policy, `Refunds are issued to the original payment method within 5 to 7 business days after you ${verb} the item.`).claims;
    assert.equal(c.verdict, "partial");
    // "ship" is stopped earlier by the key-word rule, so its reason names that rule instead.
    if (verb !== "ship") assert.match(c.reason, /customer doing it, the cited clause has the company/);
  }
});

test("who acts: customers vs the company is also caught when the clause uses a noun, not a pronoun", () => {
  const ref = "Customers pay shipping to send a device in for repair; we pay shipping to send it back.";
  assert.notEqual(checkAnswer(ref, "We pay shipping to send a device in for repair.").claims[0].verdict, "supported");
  assert.equal(checkAnswer(ref, "Customers pay shipping to send a device in for repair.").claims[0].verdict, "supported");
});

test("who acts: no false alarm when the answer keeps the same actor, or adds 'you' as the one being refunded", () => {
  for (const a of [
    "Refunds are issued to the original payment method within 5 to 7 business days after we receive the item.",
    "You will get your refund to the original payment method within 5 to 7 business days after we receive the item.",
  ]) {
    assert.equal(checkAnswer(policy, a).claims[0].verdict, "supported", a);
  }
});

test("KNOWN LIMITATION: a swap is flagged only when the cited clause names a side; a clause with no 'we' or 'you' is not checked", () => {
  // Nothing to compare against, and treating every unmatched 'you' as a swap would flag harmless wording
  // ("you will get a refund"). The swap is reported as partial ("may be swapped"), never as contradicted.
  const ref = "Refunds are issued within 5 days after the item is received.";
  const [c] = checkAnswer(ref, "Refunds are issued within 5 days after you receive the item.").claims;
  assert.equal(c.verdict, "supported");
});

// ---- Splitter fixes found with the owner-supplied samples (docs/user-samples-findings.md) ----

test("samples fix A: the reference is not split inside 'X and Y are ...' (evidence is the full clause)", () => {
  const ref = "Final-sale items and digital licenses are non-refundable unless defective upon arrival. Refunds take 5 days.";
  const [c] = checkAnswer(ref, "Final-sale goods are non-refundable.").claims;
  assert.equal(c.verdict, "partial");
  assert.match(c.evidence ?? c.closest, /digital licenses are non-refundable unless defective/);
  assert.match(c.reason, /unless/); // the dropped exception is named, not a missing word
});

test("samples fix B: an em dash and ', so' separate claims, so a hidden contradiction surfaces", () => {
  assert.deepEqual(splitUnits("Call support within 7 days\u2014no photos needed."), ["Call support within 7 days", "no photos needed"]);
  assert.deepEqual(splitUnits("We waive inspection, so refunds clear fast."), ["We waive inspection", "refunds clear fast"]);
  // Uses the real owner-supplied policy. Note the catch is fragile: "no photos needed" matches the photos
  // clause at just over the 40% word-coverage gate, so a shorter reference would miss it (see the findings).
  const ref = readFileSync(new URL("../eval/policy-refund-v24.txt", import.meta.url), "utf8");
  const claims = checkAnswer(ref, "For transit damage, just call support within 7 days\u2014no photos needed.").claims;
  assert.equal(claims.length, 2);
  assert.equal(claims[1].verdict, "contradicted");
  assert.match(claims[1].evidence, /photos submitted within 48 hours/);
});

test("samples: a numeric range written with an en dash is not split (5\u20137 business days)", () => {
  assert.equal(splitUnits("Refunds are issued within 5\u20137 business days.").length, 1);
});

// ---- Paraphrase work (docs/paraphrase-work.md) -----------------------------------

test("paraphrase: listed equivalents meet on one word (money back / card or account / warehouse checks it)", () => {
  // the owner's sample 1, last sentence, against its own policy
  const v24 = readFileSync(new URL("../eval/policy-refund-v24.txt", import.meta.url), "utf8");
  const [c] = checkAnswer(v24, "Once the warehouse checks it, expect the money back on your original card or account in 5 to 7 business days.").claims;
  assert.equal(c.verdict, "supported");
  assert.match(c.evidence, /original payment method/);
});

test("paraphrase: postage means shipping", () => {
  const ref = "Customers pay shipping to send a device in for repair. Orders over $75 ship free.";
  assert.equal(checkAnswer(ref, "Customers pay the postage to send a device in for repair.").claims[0].verdict, "supported");
});

test("paraphrase: an exact number and unit counts as evidence (orders over $50 ship for free)", () => {
  const [c] = checkAnswer(policy, "Orders over $50 ship for free.").claims;
  assert.equal(c.verdict, "supported");
});

test("paraphrase: a CHANGED number is never filtered out as 'no evidence' (numbers only ever add support)", () => {
  const [c] = checkAnswer(policy, "Orders over $75 ship for free.").claims;
  assert.equal(c.verdict, "contradicted");
});

test("paraphrase: years are written as months, so 3 years is caught against a 2-year term", () => {
  const ref = "All laptops include a 2-year limited warranty covering manufacturing defects.";
  assert.equal(checkAnswer(ref, "Laptops include a three-year limited warranty.").claims[0].verdict, "contradicted");
  assert.notEqual(checkAnswer(ref, "Laptops include a two-year limited warranty.").claims[0].verdict, "contradicted");
});

test("paraphrase: stemming joins shipping/ship and stopped/stop", () => {
  assert.equal(stem("shipping"), stem("ship"));
  assert.equal(stem("shipped"), stem("ship"));
  assert.equal(stem("stopped"), stem("stop"));
  assert.equal(stem("returning"), stem("returned"));
});

test("paraphrase traps: look-alike terms are NOT treated as equal", () => {
  // store credit is not a refund
  assert.notEqual(checkAnswer(policy, "You can get store credit within 14 days of delivery.").claims[0].verdict, "supported");
  // a return label is not the policy's replacement label (inside the real policy the key-word rule catches it)
  const v24 = readFileSync(new URL("../eval/policy-refund-v24.txt", import.meta.url), "utf8");
  assert.notEqual(checkAnswer(v24, "Defective hardware qualifies for a free return label within 12 months.").claims[0].verdict, "supported");
});

test("KNOWN LIMITATION: one swapped word in a long claim is tolerated (return label vs replacement label)", () => {
  // Against a one-sentence reference there is no other clause to trip the key-word rule, and 83% word
  // coverage clears the 75% bar, so the meaning-changing word goes unnoticed.
  const ref = "Defective hardware qualifies for a free replacement label within 12 months.";
  assert.equal(checkAnswer(ref, "Defective hardware qualifies for a free return label within 12 months.").claims[0].verdict, "supported");
});

test("paraphrase: weeks are not converted to days (two weeks vs 10 business days must not become a false contradiction)", () => {
  const ref = "Warranty repairs take 10 business days from the date we receive the device.";
  assert.notEqual(checkAnswer(ref, "Warranty repairs take about two weeks.").claims[0].verdict, "contradicted");
});

// ---- Found with the owner's support-policy cases (examples/07..09) ----------------------------

test("splitter: a second verb phrase is not cut into a subject-less stub ('is paged and aims to acknowledge')", () => {
  assert.equal(splitUnits("P1 Engineering is paged automatically and aims to acknowledge within 30 minutes").length, 1);
  // a second clause with its own subject is still split
  assert.equal(splitUnits("Sale items cannot be returned and refunds arrive within five days").length, 2);
});

test("normalise: \"there's\" is 'there is', and a product name like P1 is not the number 1", () => {
  assert.equal(quantities(normalise("P1 Engineering is paged")).length, 0);
  assert.ok(!/\bs\b/.test(normalise("there's no promised ship date")));
});
