// Agent discussion: the checker's pipeline replayed as a conversation between six agents that
// question each other, then a final answer with reasons and a full log.
//
// HONESTY NOTE: the agents are rule-based roles, not AI models. No API, no network, deterministic.
// Every question in the log is a real check that the checker runs, every answer is the computed result
// of that check, and the Judge's verdict is derived from those answers (see analyse() in checker.js).
// The conversation is not decoration: remove a question and the verdict can change.

import { analyse } from "./checker.js";

export const AGENTS = [
  { name: "Splitter", job: "Cuts the answer into single claims.", why: "A verdict only makes sense for one claim at a time." },
  { name: "Advocate", job: "Proposes the document clause that best backs each claim and argues for it.", why: "A verdict needs a quoted clause, not a feeling." },
  { name: "Rival", job: "Asks whether a different clause fits the claim better.", why: "The best word overlap can be the wrong clause (the claim's rarest word may live elsewhere)." },
  { name: "Skeptic", job: "Cross-examines the Advocate with seven yes/no questions.", why: "Confident-wrong answers reuse the document's words and change one detail." },
  { name: "Judge", job: "Gives the verdict from the answers it was given.", why: "One place decides, and it must give a reason." },
  { name: "Auditor", job: "Cross-examines the Judge: is it cited, is the wording honest, what would change it.", why: "Stops the checker from sounding more certain than its evidence allows." },
];

const QUESTIONS = {
  numbers: "Do all numbers in the claim match your clause, with the same unit?",
  negation: "Does your clause agree with the claim on yes or no (not, no, cannot)?",
  direction: "Are the claim's direction words consistent with your clause (over/under, full/partial, before/after)?",
  exceptions: "Does the claim keep every condition your clause states (except, unless, only)?",
  "strong words": "Does the claim avoid strong words (always, free, every, any) that your clause does not use?",
  "who acts": "Does the claim say the same side (we or you) does the action as your clause does?",
  "key word": "Does your clause contain the claim's rarest word that the document uses?",
};

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const pct = (x) => `${Math.round(x * 100)}%`;
const SEVERITY = { ok: 0, warn: 1, fail: 2 };

// Merge the Skeptic's check results that share one question (the number check can fire once per number).
function groupChecks(checks) {
  const groups = new Map();
  for (const c of checks) {
    const g = groups.get(c.check) ?? { check: c.check, status: "ok", notes: [] };
    if (SEVERITY[c.status] > SEVERITY[g.status]) g.status = c.status;
    g.notes.push(c.note);
    groups.set(c.check, g);
  }
  return [...groups.values()];
}

// Real checks on the Judge's own wording. This is what the Auditor asks about.
export function wordingProblems(verdict, reason) {
  const problems = [];
  // "not proof the claim is true" is the careful wording we want, so it is not an overclaim.
  const withoutHedges = reason.replace(/\bnot proof(?: that)?(?: the claim)? (?:is|are) (?:true|false|correct|wrong)\b/gi, "");
  if (/\b(?:is|are)\s+(?:false|wrong|incorrect|true|correct)\b/i.test(withoutHedges)) problems.push("it states the claim is true or false");
  if ((verdict === "unsupported" || verdict === "off_topic") && !/no evidence found/i.test(reason)) problems.push('it does not say "no evidence found"');
  if (verdict === "supported" && !/not proof/i.test(reason)) problems.push('it does not say "not proof"');
  return problems;
}

function whatWouldChange(a) {
  const { j, found, sk } = a;
  switch (j.verdict) {
    case "supported":
      return "A clause that gives a different number, the opposite yes/no, an opposite direction word or an extra condition for this claim would move it to contradicted or partial.";
    case "contradicted":
      return "If the cited clause turns out to be about a different subject than the claim, or another clause says the claim is allowed, it would move to partial or supported.";
    case "partial": {
      const open = sk.checks.filter((c) => c.status !== "ok").map((c) => c.note);
      return open.length
        ? `Clauses that settle these open points: ${open.join("; ")}.`
        : `More of the claim's words appearing in one clause (now ${pct(found.score)}).`;
    }
    case "unsupported": {
      const gap = found.missing.slice(0, 4).map((m) => m.word).join(", ");
      return `A clause that mentions ${gap || "the claim's subject"} and says the same thing would move it to partial or supported.`;
    }
    default:
      return "Any clause that mentions the claim's subject would move it to unsupported or better.";
  }
}

export function debate(reference, answer) {
  const { ref, analyses, result } = analyse(reference, answer);
  const log = [];
  const ledger = [];
  let nextId = 1;

  const say = (claim, round, from, to, kind, text, status) => {
    const m = { id: nextId++, claim, round, from, to, kind, text, ...(status ? { status } : {}) };
    log.push(m);
    return m;
  };
  const ask = (claim, round, from, to, question, answerText, status) => {
    const q = say(claim, round, from, to, "question", question);
    const a = say(claim, round, to, from, "answer", answerText, status);
    ledger.push({ n: ledger.length + 1, claim, round, asker: from, answerer: to, question, answer: answerText, status, questionId: q.id, answerId: a.id });
  };

  analyses.forEach((a, i) => {
    const claim = i + 1;
    const rec = result.claims[i];
    const R1 = "1. Proposal", R2 = "2. Rival search", R3 = "3. Cross-examination", R4 = "4. Verdict and audit";

    say(claim, R1, "Splitter", "All agents", "statement", `Claim ${claim} of ${analyses.length}: "${a.text}"`);

    if (a.trivial) {
      say(claim, R4, "Judge", "All agents", "decision", `Verdict: ${a.j.verdict.toUpperCase()}. ${a.j.reason}`, a.j.verdict);
      return;
    }

    // Round 1
    const first = a.first;
    if (first.shared === 0) {
      say(claim, R1, "Advocate", "Judge", "statement", "I found no clause that shares a content word with this claim, so I have nothing to argue from.");
    } else {
      say(claim, R1, "Advocate", "Judge", "statement", `I propose clause #${first.index + 1}: "${first.unit.text}". It covers ${pct(first.score)} of the claim's words (rarer words count more). I argue the claim is backed by it.`);
    }

    // Round 2
    const matchable = a.found.shared > 0 && a.found.score >= 0.4;
    if (!matchable) {
      say(claim, R2, "Rival", "Advocate", "statement", `Skipped: the closest clause covers only ${pct(a.found.score)} of the claim, so no other clause is worth comparing.`);
    } else if (a.swap) {
      ask(claim, R2, "Rival", "Advocate",
        `Your clause lacks "${a.swap.word}", the claim's rarest word that the document uses. Does another clause fit the claim better?`,
        `Yes. Clause #${a.swap.to.index + 1} ("${a.swap.to.unit.text}") has "${a.swap.word}" and covers ${pct(a.swap.to.score)} of the claim. I withdraw clause #${first.index + 1} and argue from clause #${a.swap.to.index + 1}.`,
        "changed");
    } else if (a.missingKeyWord) {
      ask(claim, R2, "Rival", "Advocate",
        `Your clause lacks "${a.missingKeyWord}", the claim's rarest word that the document uses. Does another clause fit the claim better?`,
        `No. The clauses that contain "${a.missingKeyWord}" do not cover enough of the claim. My clause lacks that word, so I cannot fully defend it.`,
        "warn");
    } else {
      ask(claim, R2, "Rival", "Advocate",
        "Does your clause lack any claim word that the document uses in a different clause?",
        "No. Every claim word that appears in the document is in my clause.",
        "ok");
    }

    // Round 3
    if (!matchable) {
      say(claim, R3, "Skeptic", "Advocate", "statement", `Skipped: clause #${a.found.index + 1} covers only ${pct(a.found.score)} of the claim, so it cannot back it whatever else is true.`);
    } else {
      for (const g of groupChecks(a.sk.checks)) {
        const prefix = g.status === "ok" ? "Yes." : g.status === "warn" ? "Not fully." : "No.";
        ask(claim, R3, "Skeptic", "Advocate", QUESTIONS[g.check], `${prefix} ${cap(g.notes.join("; "))}.`, g.status);
      }
    }

    // Round 4
    say(claim, R4, "Judge", "All agents", "decision", `Verdict: ${a.j.verdict.toUpperCase()}. ${a.j.reason}`, a.j.verdict);

    const cites = ["supported", "contradicted", "partial"].includes(a.j.verdict) && !a.missingKeyWord;
    ask(claim, R4, "Auditor", "Judge",
      "Does your verdict point to a quoted clause when it vouches for or rebuts the claim?",
      cites
        ? `Yes. Quoted clause: "${a.found.unit.text}".`
        : "No clause is cited as proof, and that is correct here: the nearest clause is shown only as context.",
      "ok");

    const problems = wordingProblems(a.j.verdict, a.j.reason);
    ask(claim, R4, "Auditor", "Judge",
      "Does your wording avoid calling the claim true or false, and say what was actually checked?",
      problems.length ? `No. Problem: ${problems.join("; ")}.` : "Yes. It reports what was found in the document and does not say the claim is true or false.",
      problems.length ? "fail" : "ok");

    ask(claim, R4, "Auditor", "Judge",
      "What evidence would change your verdict?",
      whatWouldChange(a),
      "info");
  });

  // Final answer
  const n = result.counts;
  const total = result.claims.length;
  const summary =
    total === 0
      ? "There are no claims to check."
      : `${n.supported} of ${total} claims are backed by the document (${n.partial} partly, ${n.unsupported + n.off_topic} with no evidence found, ${n.contradicted} contradicted). Overall: ${result.overall}.`;
  const final = {
    overall: result.overall,
    counts: n,
    summary,
    claims: result.claims.map((c, i) => ({ n: i + 1, claim: c.claim, verdict: c.verdict, reason: c.reason, evidence: c.evidence, closest: c.closest })),
    omitted: result.omitted,
    warnings: result.warnings,
    questionsAsked: ledger.length,
    note: "Agents are rule-based roles, not AI models. 'Unsupported' means no evidence found in the document, not that the claim is false. 'Supported' means the words match and no check raised a flag, not that the claim is true.",
  };

  const claims = result.claims.map((c, i) => ({
    n: i + 1,
    claim: c.claim,
    verdict: c.verdict,
    reason: c.reason,
    rounds: [...new Set(log.filter((m) => m.claim === i + 1).map((m) => m.round))].map((title) => ({
      title,
      messages: log.filter((m) => m.claim === i + 1 && m.round === title),
    })),
  }));

  return { agents: AGENTS, final, claims, ledger, log, result };
}

const TAG = { ok: "OK", warn: "WARN", fail: "FAIL", changed: "CHANGED", info: "INFO" };

// Plain-text version of the whole discussion, for the download button and the CLI.
export function formatLog(d) {
  const L = [];
  L.push("CLAIM CHECK: AGENT DISCUSSION LOG", "");
  L.push("FINAL ANSWER", d.final.summary);
  for (const c of d.final.claims) L.push(`  ${c.n}. ${c.verdict.toUpperCase()}: "${c.claim}"`, `     Reason: ${c.reason}`);
  for (const w of d.final.warnings) L.push(`  WARNING: ${w}`);
  L.push(`  ${d.final.note}`, "");
  for (const c of d.claims) {
    L.push(`=== Claim ${c.n}: "${c.claim}" -> ${c.verdict.toUpperCase()} ===`);
    for (const r of c.rounds) {
      L.push(`[${r.title}]`);
      for (const m of r.messages) {
        const who = `${m.from} to ${m.to}`;
        const tag = m.kind === "question" ? "ASKS" : m.kind === "answer" ? "ANSWERS" : m.kind === "decision" ? "DECIDES" : "SAYS";
        const st = m.kind === "answer" && m.status ? ` [${TAG[m.status] ?? m.status}]` : "";
        L.push(`  ${m.from} ${tag}${m.kind === "statement" || m.kind === "decision" ? "" : ` (${who})`}${st}: ${m.text}`);
      }
    }
    L.push("");
  }
  L.push(`QUESTIONS ASKED AND REASONS GIVEN (${d.ledger.length})`);
  for (const q of d.ledger) {
    L.push(`  ${q.n}. Claim ${q.claim}, ${q.round}: ${q.asker} asked ${q.answerer}`, `     Q: ${q.question}`, `     A [${TAG[q.status] ?? q.status}]: ${q.answer}`);
  }
  return L.join("\n");
}
