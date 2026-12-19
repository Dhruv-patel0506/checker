// Claim checker: which parts of an answer does a reference document support?
//
// Pure functions, no dependencies, no I/O -> the same file runs in the CLI,
// the tests and the browser page. Deterministic: same input, same output.
//
// The pipeline has four small "roles". They are labelled FUNCTION STAGES, plain
// deterministic code, not LLMs or agents. Each records WHY it exists (STAGES) and
// writes a one-line note per claim (the trace), so a reader can audit every verdict.
// Known blind spots are listed in the README ("Where it gets it wrong").

export const STAGES = [
  {
    role: "Splitter",
    reason:
      "A verdict only makes sense for one claim at a time, so the answer is cut into sentence/clause claims first.",
  },
  {
    role: "Finder",
    reason:
      "A verdict needs quoted evidence, so each claim is matched to the single reference clause that shares the most (rarity-weighted) words with it.",
  },
  {
    role: "Skeptic",
    reason:
      "Confident-wrong answers reuse the document's words and change one detail, so the Skeptic tries to break each match: numbers, negation, direction words (over/under), dropped exceptions (unless/except/only) and strong words (always/free) the document never uses.",
  },
  {
    role: "Judge",
    reason:
      "Turns the evidence and the Skeptic's objections into one verdict. It says 'no evidence found', never 'false', and never calls a claim proven: missing evidence is not proof of falsehood, and matching words are not proof of truth.",
  },
];

export const VERDICTS = [
  "supported",
  "partial",
  "unsupported",
  "contradicted",
  "off_topic",
];

// Thresholds are judgement calls, not fitted truth. See README "Where it gets it wrong".
export const THRESHOLDS = {
  supported: 0.75, // weighted word coverage needed for "supported"
  partial: 0.4, // below this the document does not really back the claim
};
// "off_topic" is structural, not a threshold: the claim shares NO content word with the document.

const STOPWORDS = new Set(
  (
    "a an the and or but if of to in on at by for with from as is are was were be been being am " +
    "do does did have has had will would can could may might must shall should that this these " +
    "those it its they them their you your we our us i me my he she his her there here also then " +
    "than so such not no nor just very more most some into onto about get got gets what which who " +
    "when where how why while up out off one take takes took business calendar working " +
    "otherwise though although once expect re ll ve"
  ).split(/\s+/),
);

const NEGATIONS = new Set(["not", "no", "never", "without", "non", "neither", "nor"]);

// Words that make a claim stronger than most policies allow.
const ABSOLUTES = new Set([
  "always", "all", "every", "only", "never", "guaranteed", "guarantee", "guarantees", "unlimited",
  "lifetime", "free", "anyone", "anytime", "immediately", "instantly", "everything",
]);

// Same meaning, different words. Applied to the document AND the answer before matching, so the two
// meet on one canonical word. Small and explicit on purpose: only near-exact equivalents belong here.
// Deliberately NOT mapped (they differ in meaning, or are ambiguous): "store credit" vs "refund",
// "return label" vs "replacement label", "damaged" vs "defective", and "covered for" vs "qualifies for"
// ("covered" is too ambiguous: mapping it made "laptops are covered for two years" match the battery clause).
// Weeks are NOT converted to days either: "two weeks" and "10 business days" are the same length, but a
// numeric conversion cannot tell business days from calendar days and produced a false contradiction.
// Written with the owner's sample 1 in view, so it is tested on a fresh set (eval/policy-warranty.txt).
const PHRASES = [
  [/\bdead on arrival\b/g, "defective upon arrival"],
  [/\bdoa\b/g, "defective upon arrival"],
  [/\b(?:faulty|malfunctioning)\b/g, "defective"],
  [/\bsend(?:s|ing)?\s+(?:it |them |the item |the items |the device )?back\b/g, "return"],
  [/\bsent\s+(?:it |them |the item |the items |the device )?back\b/g, "returned"],
  [/\bpostage\b/g, "shipping"],
  [/\bmoney back\b/g, "refund"],
  [/\breimburs(?:e|es|ed|ing|ement)\b/g, "refund"],
  [/\b(?:original )?card or account\b/g, "original payment method"],
  [/\boriginal card\b/g, "original payment method"],
  [/\bunopened\b/g, "unused in original packaging"],
  [/\bwarehouse (?:checks|inspects|checked|inspected)(?: it| the item| them)?\b/g, "warehouse inspection"],
];

const NUMBER_WORDS = {
  two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8",
  nine: "9", ten: "10", twelve: "12", fourteen: "14", twenty: "20", thirty: "30",
  forty: "40", fifty: "50", sixty: "60", ninety: "90",
};

// Opposite pairs that keep the same words but flip the meaning. Deliberately small and explicit.
const OPPOSITES = [
  ["over", "under"], ["above", "below"], ["before", "after"], ["more", "less"],
  ["full", "partial"], ["increase", "decrease"], ["include", "exclude"], ["within", "after"],
];

// Words that attach a condition or exception to a rule.
const EXCEPTION_MARKERS = new Set(["except", "unless", "excluding", "exclude", "only"]);

// ---------------------------------------------------------------- text helpers

export function normalise(text) {
  const mapped = text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\bcan't\b/g, "can not")
    .replace(/\bcannot\b/g, "can not")
    .replace(/\bwon't\b/g, "will not")
    .replace(/\b(there|here|that|it|he|she|what|who)'s\b/g, "$1 is") // "there's no date" is not "there" + "s"
    .replace(/(\w)'s\b/g, "$1")
    .replace(/n't\b/g, " not")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/\$\s*(\d+(?:\.\d+)?)/g, "$1 dollar")
    .replace(/(\d+(?:\.\d+)?)\s*%/g, "$1 percent")
    .replace(/\b[a-z]+\b/g, (w) => NUMBER_WORDS[w] ?? w)
    // years are written as months, so "a year" meets "12 months"
    .replace(/\b(?:a|one|1)\s+year\b/g, "12 months")
    .replace(/\b(\d+)[\s-]+years?\b/g, (_, n) => `${n * 12} months`)
    .replace(/\bhalf a year\b/g, "6 months");
  return PHRASES.reduce((t, [re, to]) => t.replace(re, to), mapped);
}

// "shipping" -> "shipp" -> "ship", "stopped" -> "stopp" -> "stop" (a doubled final consonant came from the suffix)
function undouble(w) {
  return /([bdgmnprt])\1$/.test(w) ? w.slice(0, -1) : w;
}

export function stem(word) {
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 5 && w.endsWith("ing")) w = undouble(w.slice(0, -3));
  else if (w.length > 4 && w.endsWith("ed")) w = undouble(w.slice(0, -2));
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

function words(normalised) {
  return normalised.match(/[a-z0-9]+(?:\.[0-9]+)?/g) ?? [];
}

// Map of stem -> surface word (stems for matching, surface words for readable messages).
function contentWords(normalised) {
  const map = new Map();
  for (const w of words(normalised)) {
    if (STOPWORDS.has(w) || NEGATIONS.has(w) || /^\d/.test(w)) continue;
    const st = stem(w);
    if (!map.has(st)) map.set(st, w);
  }
  return map;
}

function isNegated(normalised) {
  const count = words(normalised).filter((w) => NEGATIONS.has(w)).length;
  return count % 2 === 1;
}

// " and " joins two claims only when each side has enough content to stand alone
// ("sale items cannot be returned and refunds take 5 days"), not for lists ("unused and in packaging").
const NEW_SUBJECT_START = /^(?:(?:the|a|an|any|all|each|every|no|our|your|my|their|its|we|you|they|it|he|she|there)\b|[A-Z0-9$]|[a-z]+s\s+(?!(?:to|in|on|for|at|by|up|out|off|with|from|over|under)\b)[a-z]+)/;
function splitLongAnd(s) {
  const parts = s.split(/\s+and\s+/i);
  if (parts.length !== 2) return [s];
  if (!parts.every((p) => contentWords(normalise(p)).size >= 3)) return [s];
  // The right side must open like a new subject ("the", "our", "refunds", "P1 Engineering"), not like a
  // continuation of the left side's verb ("... is paged automatically and AIMS to acknowledge ...").
  return NEW_SUBJECT_START.test(parts[1]) ? parts : [s];
}

// Splitter: sentences, list items, and clauses joined by ; / but / however / ", and" / ", so" / an em dash.
export function splitUnits(text, opts = {}) {
  return text
    .replace(/\r/g, "")
    .split(/\n+/)
    .flatMap((line) =>
      line
        .replace(/^\s*(?:[-*\u2022]|\d+[.)])\s+/, "")
        .split(/(?<=[.!?])\s+(?=[A-Z"'(\d$])/),
    )
    .flatMap((s) => s.split(/;\s+|,\s+(?:but|however)\s+|\s+but\s+|\s+however,?\s+|,\s+and\s+|\s*\u2014\s*|,\s+so\s+/i))
    .flatMap((x) => (opts.splitAnd === false ? [x] : splitLongAnd(x)))
    .map((s) => s.trim().replace(/[.!?:]+$/, "").trim())
    .filter((s) => /[a-z0-9]/i.test(s));
}

// ------------------------------------------------------------------ quantities

// "5 to 7 business days" -> {lo:5, hi:7, unit:"day"};  "$6" -> {lo:6, unit:"dollar"}
export function quantities(normalised) {
  const re =
    /(?<![a-z0-9.])(?<![a-z]-)(\d+(?:\.\d+)?)(?:\s*(?:-|\u2013|to|or)\s*(\d+(?:\.\d+)?))?(?:\s+(business|calendar|working))?(?:\s+([a-z]+))?/g;
  const found = [];
  for (const m of normalised.matchAll(re)) {
    const unitWord = m[4] && !STOPWORDS.has(m[4]) ? stem(m[4]) : null;
    found.push({
      lo: Number(m[1]),
      hi: m[2] === undefined ? null : Number(m[2]),
      unit: unitWord,
      unitText: unitWord ? m[4] : null,
      kind: m[3] ?? null, // business | calendar | working
    });
  }
  return found;
}

function fmtQuantity(q) {
  const span = q.hi === null ? `${q.lo}` : `${q.lo}-${q.hi}`;
  if (q.unit === "dollar") return `$${span}`;
  if (q.unit === "percent") return `${span}%`;
  return q.unitText ? `${span}${q.kind ? ` ${q.kind}` : ""} ${q.unitText}` : span;
}

// match | range | mismatch | unverified
function compareQuantity(claimQ, evidenceQs) {
  const cHi = claimQ.hi ?? claimQ.lo;
  const sameUnit = evidenceQs.filter((e) => claimQ.unit && e.unit === claimQ.unit);
  const pool = sameUnit.length ? sameUnit : evidenceQs.filter((e) => !claimQ.unit || !e.unit);
  if (pool.length === 0) return { status: "unverified", against: null };
  for (const e of pool) {
    if (e.lo === claimQ.lo && (e.hi ?? e.lo) === cHi) {
      // same number, but "5 calendar days" is not "5 business days"
      if (claimQ.kind && e.kind && claimQ.kind !== e.kind) return { status: "mismatch", against: e };
      return { status: "match", against: e };
    }
  }
  for (const e of pool) {
    const eHi = e.hi ?? e.lo;
    if (claimQ.hi === null && e.hi !== null && claimQ.lo >= e.lo && claimQ.lo <= eHi) {
      return { status: "range", against: e };
    }
  }
  return sameUnit.length
    ? { status: "mismatch", against: sameUnit[0] }
    : { status: "unverified", against: null };
}

// ---------------------------------------------------------------------- Finder

function buildReference(reference) {
  // splitAnd:false: "Final-sale items and digital licenses are non-refundable" is one clause with a shared
  // predicate. Splitting it would leave the stub "Final-sale items" as evidence.
  const units = splitUnits(reference, { splitAnd: false }).map((text) => {
    const norm = normalise(text);
    return { text, norm, content: contentWords(norm), negated: isNegated(norm), quantities: quantities(norm) };
  });
  const df = new Map();
  for (const u of units) for (const w of u.content.keys()) df.set(w, (df.get(w) ?? 0) + 1);
  const weight = (w) => Math.log(1 + units.length / (df.get(w) ?? 0.5));
  return { units, weight, inDocument: (w) => df.has(w), numberWeight: Math.log(1 + units.length) };
}

// An exact number-and-unit match ("30 days" = "30 days") is evidence as strong as a rare word, so it
// counts toward the match. A MISMATCH counts for nothing here (never against the claim): the Skeptic
// owns contradictions, and a changed number must still reach it instead of being filtered out as "no evidence".
function sameQuantity(a, b) {
  return a.lo === b.lo && (a.hi ?? a.lo) === (b.hi ?? b.lo) && (!a.unit || !b.unit || a.unit === b.unit);
}

function coverage(claimContent, unitContent, weight, claimQs = [], unitQs = [], numberWeight = 0) {
  let total = 0;
  let hit = 0;
  const missing = [];
  let shared = 0;
  for (const [w, surface] of claimContent) {
    const wt = weight(w);
    total += wt;
    if (unitContent.has(w)) {
      hit += wt;
      shared++;
    } else missing.push([w, surface, wt]);
  }
  missing.sort((a, b) => b[2] - a[2]);
  const matchedNumbers = claimQs.filter((q) => unitQs.some((e) => sameQuantity(q, e))).length;
  if (matchedNumbers > 0 && shared > 0) {
    hit += matchedNumbers * numberWeight;
    total += matchedNumbers * numberWeight;
  }
  return {
    score: total === 0 ? 0 : hit / total,
    shared,
    missing: missing.map(([w, surface]) => ({ stem: w, word: surface })),
  };
}

// Ties on word overlap are broken toward the clause that contains the claim's own numbers,
// so "refunds take 5 to 7 days" is compared with the refund clause, not the return window.
function find(claimContent, claimQs, ref) {
  let best = null;
  let bestRank = -Infinity;
  ref.units.forEach((unit, index) => {
    const c = coverage(claimContent, unit.content, ref.weight, claimQs, unit.quantities, ref.numberWeight);
    const sameNumbers = claimQs.filter((q) => unit.quantities.some((e) => e.lo === q.lo && (e.hi ?? e.lo) === (q.hi ?? q.lo))).length;
    const rank = c.score + 0.001 * sameNumbers;
    if (rank > bestRank) {
      bestRank = rank;
      best = { ...c, unit, index };
    }
  });
  return best;
}

// Anchor clause. The best clause by overall word overlap can still lack the claim's
// rarest word ("Return shipping is free" matches "Standard shipping is free..." but lacks
// "return"). If that word lives in another clause that also matches reasonably, judge the
// claim against THAT clause (this is what finds "Sale items CANNOT be returned").
// If no such clause exists, the Skeptic is told the cited clause lacks a key word.
function anchorClause(found, claimContent, claimQs, ref) {
  const top = found.missing.find((m) => ref.inDocument(m.stem));
  if (!top) return { top: null, anchor: null };
  let anchor = null;
  ref.units.forEach((unit, index) => {
    if (index === found.index || !unit.content.has(top.stem)) return;
    const c = coverage(claimContent, unit.content, ref.weight, claimQs, unit.quantities, ref.numberWeight);
    if (c.score >= THRESHOLDS.partial && (!anchor || c.score > anchor.score)) anchor = { ...c, unit, index };
  });
  return { top, anchor };
}

// Which side the sentence says does things: the customer ("you", "customers") or the
// company ("we", "I", "the company"). Possessives and objects (your, our, us, me) are
// ignored on purpose, and so is any sentence that names neither side.
const CUSTOMER_SIDE = new Set(["you", "customer", "customers", "buyer", "buyers", "shopper", "shoppers", "user", "users"]);
const COMPANY_SIDE = new Set(["we", "i", "company", "store", "seller", "retailer", "merchant"]);
function actorsIn(normalised) {
  const out = new Set();
  for (const w of words(normalised)) {
    if (CUSTOMER_SIDE.has(w)) out.add("customer");
    else if (COMPANY_SIDE.has(w)) out.add("company");
  }
  return out;
}

// The claim's rarest word lives only in clauses that do not back the claim. If exactly one such clause has a number in
// the same unit as a claim number but a different value, that clause is the claim's real subject and the number is wrong.
function keyWordConflict(top, claimContent, claimQs, ref) {
  if (claimQs.length === 0) return null;
  const hits = [];
  ref.units.forEach((unit, index) => {
    if (!unit.content.has(top.stem)) return;
    const mismatch = claimQs.some((q) => q.unit && compareQuantity(q, unit.quantities).status === "mismatch" && unit.quantities.some((e) => e.unit === q.unit));
    if (mismatch) hits.push({ unit, index });
  });
  if (hits.length !== 1) return null;
  const { unit, index } = hits[0];
  return { ...coverage(claimContent, unit.content, ref.weight, claimQs, unit.quantities, ref.numberWeight), unit, index };
}

// --------------------------------------------------------------------- Skeptic

// Each check returns {check, status: ok|warn|fail, note}. "fail" = the document says otherwise.
function skeptic(claimNorm, claimQs, evidence, missingKeyWord) {
  const checks = [];
  const claimWords = new Set(words(claimNorm));
  const evidenceWords = new Set(words(evidence.norm));
  const stemsOf = (set) => new Set([...set].map(stem));
  const claimStems = stemsOf(claimWords);
  const evidenceStems = stemsOf(evidenceWords);

  // 1. Numbers: the cheapest way for a confident answer to be wrong.
  //    match = same value; range = claim is inside a documented range (partial);
  //    mismatch = same unit, different value; unverified = no comparable number in the clause.
  let quantity = "none";
  for (const q of claimQs) {
    const r = compareQuantity(q, evidence.quantities);
    if (r.status === "mismatch") {
      quantity = "mismatch";
      checks.push({ check: "numbers", status: "fail", note: `answer says ${fmtQuantity(q)}, document says ${fmtQuantity(r.against)}` });
    } else if (r.status === "range" && quantity !== "mismatch") {
      quantity = "range";
      checks.push({ check: "numbers", status: "warn", note: `answer says ${fmtQuantity(q)}, document gives a range (${fmtQuantity(r.against)})` });
    } else if (r.status === "unverified" && quantity === "none") {
      quantity = "unverified";
      checks.push({ check: "numbers", status: "warn", note: `${fmtQuantity(q)} does not appear in the cited clause` });
    } else if (r.status === "match") {
      checks.push({ check: "numbers", status: "ok", note: `${fmtQuantity(q)} matches the document` });
    }
  }
  if (claimQs.length === 0) checks.push({ check: "numbers", status: "ok", note: "no numbers in the claim" });

  // 2. Negation: same words, opposite meaning.
  const flipped = isNegated(claimNorm) !== evidence.negated;
  checks.push({
    check: "negation",
    status: flipped ? "fail" : "ok",
    note: flipped ? "answer and document disagree on negation (not / no / cannot)" : "negation agrees",
  });

  // 3. Direction words: over/under, full/partial, before/after ...
  //    (a negation flip AND a direction flip can cancel out: "cannot return AFTER 14 days"
  //    is consistent with "can return WITHIN 14 days", so that pair is reported as unsure, not wrong)
  const flips = [];
  for (const [a, b] of OPPOSITES) {
    for (const [x, y] of [[a, b], [b, a]]) {
      if (claimStems.has(stem(x)) && evidenceStems.has(stem(y)) && !evidenceStems.has(stem(x))) {
        flips.push(`answer says "${x}", document says "${y}"`);
      }
    }
  }
  const cancels = flipped && flips.length > 0;
  if (cancels) {
    checks.find((c) => c.check === "negation").status = "warn";
    checks.find((c) => c.check === "negation").note += ", but a direction word also flips; the two may cancel out";
  }
  checks.push({
    check: "direction",
    status: flips.length ? (cancels ? "warn" : "fail") : "ok",
    note: flips.length ? flips.join("; ") : "no opposite direction words",
  });

  // 3b. Who acts: "after YOU mail the item" vs "after WE receive the item". The two sides
  //     reuse the same words but swap who does the thing, which word overlap cannot see.
  //     Only subject-like words count (you, we, I, customers, the company; not your, our, us).
  //     The check fires only when the two sides name different actors and share none, so
  //     "we refund you" is not flagged against "we receive it".
  const claimActors = actorsIn(claimNorm);
  const evidenceActors = actorsIn(evidence.norm);
  const actorClash = claimActors.size > 0 && evidenceActors.size > 0 && ![...claimActors].some((a) => evidenceActors.has(a));
  checks.push({
    check: "who acts",
    status: actorClash ? "warn" : "ok",
    note: actorClash
      ? `answer has the ${[...claimActors].join("/")} doing it, the cited clause has the ${[...evidenceActors].join("/")}; who does the action may be swapped`
      : "no change in who does the action",
  });

  // 4. Exceptions: the document attaches a condition the answer drops.
  const dropped = [...EXCEPTION_MARKERS].filter((w) => evidenceWords.has(w) && !claimWords.has(w));
  checks.push({
    check: "exceptions",
    status: dropped.length ? "warn" : "ok",
    note: dropped.length ? `document adds a condition the answer drops: "${dropped.join('", "')}"` : "no dropped conditions",
  });

  // 5. Strong words the cited clause does not use.
  const absolutes = [...new Set([...claimWords].filter((w) => ABSOLUTES.has(w) && !evidenceWords.has(w)))];
  checks.push({
    check: "strong words",
    status: absolutes.length ? "warn" : "ok",
    note: absolutes.length ? `answer adds strong word(s) not in the cited clause: ${absolutes.join(", ")}` : "no unsupported strong words",
  });

  // 6. Key word: the claim's rarest in-document word is missing from the cited clause.
  checks.push({
    check: "key word",
    status: missingKeyWord ? "warn" : "ok",
    note: missingKeyWord ? `"${missingKeyWord}" appears in the document only in other clauses, so the cited clause may be about something else` : "cited clause has the claim's key words",
  });

  return { checks, quantity, missingKeyWord };
}

// ----------------------------------------------------------------------- Judge

function judge(found, sk) {
  const pct = Math.round(found.score * 100);
  const warnings = sk.checks.filter((c) => c.status !== "ok").map((c) => c.note);
  const hardFails = sk.checks.filter((c) => c.status === "fail").map((c) => c.note);

  if (sk.keyConflict && hardFails.length) {
    return { verdict: "contradicted", reason: `The only clause that mentions "${sk.keyConflict}" says something different: ${hardFails.join("; ")}.` };
  }
  if (found.shared === 0) {
    return { verdict: "off_topic", reason: "Shares no content word with the document. No evidence found; it may simply be unrelated." };
  }
  if (found.score < THRESHOLDS.partial) {
    const gap = found.missing.slice(0, 4).map((m) => m.word).join(", ");
    return { verdict: "unsupported", reason: `No evidence found. Closest clause covers only ${pct}% of the claim; not found in document: ${gap}.` };
  }
  if (sk.missingKeyWord) {
    return { verdict: "partial", reason: `Cannot confirm: the closest clause lacks "${sk.missingKeyWord}", which the document mentions only elsewhere. Neither supports nor contradicts the claim.` };
  }
  if (hardFails.length) {
    return { verdict: "contradicted", reason: `The cited clause says something different: ${hardFails.join("; ")}.` };
  }
  if (found.score >= THRESHOLDS.supported && warnings.length === 0) {
    return { verdict: "supported", reason: `Word coverage ${pct}%, and the number, negation, direction, exception and strong-word checks did not flag it. This is not proof the claim is true.` };
  }
  const why = warnings.length ? warnings.join("; ") : `only ${pct}% word coverage (not found: ${found.missing.slice(0, 3).map((m) => m.word).join(", ")})`;
  return { verdict: "partial", reason: `Partly backed: ${why}.` };
}

// ------------------------------------------------------------------ public API

// Everything the pipeline knew about one claim. checkAnswer() reports it as a verdict;
// debate() (src/agents.js) replays the same facts as a conversation, so the two cannot disagree.
export function analyseClaim(text, index, total, ref) {
  const norm = normalise(text);
  const content = contentWords(norm);
  const trace = [{ role: "Splitter", note: `claim ${index + 1} of ${total}` }];

  if (content.size === 0 || ref.units.length === 0) {
    const j = { verdict: "unsupported", reason: "No checkable content words, so no evidence could be found." };
    return { text, index, norm, trivial: true, first: null, found: null, swap: null, missingKeyWord: null, sk: null, j, trace };
  }

  const claimQs = quantities(norm);
  const first = find(content, claimQs, ref);
  let found = first;
  trace.push({ role: "Finder", note: `closest clause #${found.index + 1}, ${Math.round(found.score * 100)}% weighted word match` });

  let missingKeyWord = null;
  let keyConflict = null;
  let swap = null;
  if (found.shared > 0 && found.score >= THRESHOLDS.partial) {
    const { top, anchor } = anchorClause(found, content, claimQs, ref);
    if (anchor) {
      swap = { word: top.word, to: anchor };
      found = anchor;
      trace.push({ role: "Finder", note: `"${top.word}" is a key word the first clause lacks; clause #${found.index + 1} has it, so that clause is used instead` });
    } else if (top) {
      // No clause backs the claim, but a clause that shares its rarest word may give a different number in the
      // same unit ("security incidents ... within 24 hours" vs the only "security" clause: "within 2 hours").
      const conflict = keyWordConflict(top, content, claimQs, ref);
      if (conflict) {
        keyConflict = top.word;
        found = conflict;
        trace.push({ role: "Finder", note: `"${top.word}" appears only in clause #${found.index + 1}, which gives a different number in the same unit, so that clause is checked` });
      } else missingKeyWord = top.word;
    }
  }

  const sk = skeptic(norm, claimQs, found.unit, missingKeyWord);
  sk.keyConflict = keyConflict;
  for (const c of sk.checks) trace.push({ role: "Skeptic", note: `${c.check} [${c.status}]: ${c.note}` });
  const j = judge(found, sk);
  trace.push({ role: "Judge", note: `${j.verdict}: ${j.reason}` });
  return { text, index, norm, trivial: false, first, found, swap, missingKeyWord, sk, j, trace };
}

function claimRecord(a) {
  const v = a.j.verdict;
  if (a.trivial) return { claim: a.text, verdict: v, evidence: null, closest: null, reason: a.j.reason, trace: a.trace };
  const cites = v === "supported" || v === "contradicted" || v === "partial";
  return {
    claim: a.text,
    verdict: v,
    // "evidence" is only filled when a clause actually backs or rebuts the claim.
    // For weak matches the nearest clause is reported separately, so it is never mistaken for proof.
    evidence: cites && !a.missingKeyWord ? a.found.unit.text : null,
    closest: !cites || a.missingKeyWord ? (v === "off_topic" ? null : a.found.unit.text) : null,
    reason: a.j.reason,
    trace: a.trace,
  };
}

// Full analysis: the reference, one analysis per claim, and the public result.
// Stretch: reference limits/conditions no claim touched. Informational and noisy, so only reported when the
// answer is on topic at all (an unrelated answer "omits" everything). A clause counts as touched when a claim
// that is supported, contradicted or partly backed cites it. `evidenceOf(i)` lets a later layer (the NLI model)
// say which clause it settled on.
export function omittedFacts(ref, analyses, claims, evidenceOf = (a) => a.found.index) {
  const usedEvidence = new Set(
    analyses
      .filter((a, i) => !a.trivial && ["supported", "contradicted", "partial"].includes(claims[i].verdict))
      .map((a, _i) => evidenceOf(a, claims[a.index])),
  );
  const keyPattern = /\b(?:must|required|only|unless|not|never)\b/;
  const answerIsOnTopic = claims.some((c) => ["supported", "partial", "contradicted"].includes(c.verdict));
  return (answerIsOnTopic ? ref.units : [])
    .map((u, i) => ({ u, i }))
    .filter(({ u, i }) => !usedEvidence.has(i) && u.content.size >= 2 && (u.quantities.length > 0 || keyPattern.test(u.norm)))
    .map(({ u }) => ({
      fact: u.text,
      reason: "Document states a limit or condition that no claim in the answer relies on. Informational: leaving a detail out is not always an error.",
    }));
}

export function analyse(reference, answer) {
  const ref = buildReference(reference);
  const claimTexts = splitUnits(answer);
  const analyses = claimTexts.map((t, i) => analyseClaim(t, i, claimTexts.length, ref));
  const claims = analyses.map(claimRecord);

  const warnings = [];
  if (!ref.units.some((u) => u.content.size > 0)) {
    warnings.push("The reference has no checkable text, so every claim will show as unsupported. Check that the right document was loaded.");
  }

  const omitted = omittedFacts(ref, analyses, claims);

  return { ref, analyses, result: { ...summarise(claims), claims, omitted, warnings } };
}

// Counts and the overall label for a list of claim records (also used after the NLI layer
// changes some verdicts).
export function summarise(claims) {
  const counts = Object.fromEntries(VERDICTS.map((v) => [v, 0]));
  for (const c of claims) counts[c.verdict]++;
  let overall;
  if (claims.length === 0) overall = "empty";
  else if (counts.contradicted > 0) overall = "contradicted";
  else if (counts.supported === claims.length) overall = "supported";
  else if (counts.supported + counts.partial === 0) overall = "unsupported";
  else overall = "mixed";
  return { overall, counts };
}

// The deterministic guards (numbers, yes/no, direction, who acts, exceptions, strong words)
// run against ONE chosen clause. The NLI layer uses this to check a clause it picked itself,
// so a model can never wave through a changed number or a dropped condition.
export function guardAgainst(ref, claimText, unitIndex) {
  const norm = normalise(claimText);
  return skeptic(norm, quantities(norm), ref.units[unitIndex], null);
}

export function checkAnswer(reference, answer) {
  return analyse(reference, answer).result;
}
