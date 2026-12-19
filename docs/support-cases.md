# The three support-policy cases (A, B, C): real output against your answer key

Reference: `examples/support-policy.txt`. **I wrote this policy** from the clause ids and wording in your sample output
(s1 Tier-1 limits, s2 the P1 outage rule, s3 plans, s4 feature requests, s5 credential exposure), because the cases came
without one. Answers: `examples/07-case-a.txt`, `08-case-b.txt`, `09-case-c.txt`.

Real outputs, one JSON file per case, in your shape: `examples/output/case_a.json`, `case_b.json`, `case_c.json`
(`*.full.json` add every question asked). Regenerate with
`node src/cli.js examples/support-policy.txt examples/07-case-a.txt --review=case_a` (needs the NLI model for the `nli_agent`
lines; see the README).

## Result against the answer key

I did not copy the key's answers. These are what the checker computes (rules plus the NLI model).

| Claim | Key | The checker says | Match |
| --- | --- | --- | --- |
| a1 P1 over 5%, 30 minutes | SUPPORTED | SUPPORTED (NLI entailment 1.00, guards clean) | yes |
| a2 plan tiers | SUPPORTED | SUPPORTED (NLI 1.00, after the policy keeps both plans in one clause) | yes |
| a3 roadmap, "no promised ship date" | SUPPORTED | **PARTIAL**: 43% word match, and the small NLI model reads it as neutral (0.19) | no |
| b1 $1,000 vs $250 | CONTRADICTED | CONTRADICTED (number guard) | yes |
| b2 "guarantees a full root-cause fix" | CONTRADICTED | **UNSUPPORTED**: no clause covers "fix" or "root cause"; the NLI model reads neutral | no |
| b3 Slack within 24 hours vs email within 2 hours | CONTRADICTED | CONTRADICTED (the only "security" clause says 2 hours) | yes |
| b4 quarterly release | CONTRADICTED | CONTRADICTED (the policy says "do not carry a guaranteed release date") | yes |
| c1 billing, login resets, leaked credentials | SUPPORTED (one claim) | SUPPORTED, but as **two** claims: the checker splits at ", and", so total_claims is 3, not 2 | verdicts yes, count no |
| c2 automated failover | UNSUPPORTED | UNSUPPORTED | yes |

So 8 of the 10 claims the checker makes match the key's verdicts. The two that do not are cases where a human sees
the paraphrase or the overreach and this checker does not: a3 needs "no promised ship date" = "do not carry a guaranteed
release date" (the 22M-parameter model scores 0.19), and b2 needs "fix" vs "acknowledgment target".
Neither is hard-coded: the same code runs on all 132 labelled claims. These cases are in `eval/labelled.json` as `x01` to
`x03` with the key's labels, so they count in the evaluation.

Overall verdicts: A `PARTIALLY_GROUNDED` (key: SUPPORTED), B `CONTRADICTED` (match), C `PARTIALLY_GROUNDED` (match).

## What I changed because of these cases, and how I checked it

Each change was run on the whole labelled set before it was kept.

| Change | Effect on the labelled set |
| --- | --- |
| A claim whose rarest word appears only in clauses that do not back it is checked against the one clause that has that word, and a different number in the same unit makes it CONTRADICTED (fixes b3) | +1 exact, nothing worse |
| "any" is no longer a strong word ("any feature request" is a determiner, not an overclaim); "guarantee" and "guarantees" are | rules unchanged, +2 exact with the NLI model |
| The splitter cuts at a plain "and" only when the right side opens like a new subject (no more "aims to acknowledge..." stubs) | one earlier case (`t20`) now stays one claim, a new known miss |
| "there's" is "there is"; "P1" and "Tier-1" are no longer numbers | no change in verdicts |
| Omitted facts are recomputed after the NLI model has chosen its clauses | case A now lists exactly the two unused clauses (s1 and s5) |
| Tried and **reverted**: "within" as a stopword (rules got worse), "promised" = "guaranteed" and "ship date" = "release date" (no effect on a3) | none kept |

## Differences from the key's JSON

| Key | Here |
| --- | --- |
| `speaker`: guard, nli, prosecutor, arbiter | Same names, plus `defender_agent` (the Advocate's proposed span). `guard_agent` is the Skeptic's deterministic checks; `prosecutor_agent` is the Skeptic's objections; `arbiter_agent` is the Judge's final reason, or the optional model Arbiter when one ruled |
| `confidence: 0.94` | A number, but not calibrated: the NLI probability when the model decided, 0.90 for a hard guard mismatch, otherwise the rules' word coverage (`--full` states the basis per claim) |
| `route` | `fast_path` unless the Rival found a better clause, the Skeptic raised an unresolved objection, the rules and model disagreed, an arbiter was asked, the model changed the verdict, or the claim is partial or unsupported |
| `omitted_required_facts` | Present when non-empty. Wording is the policy's own sentence, not a paraphrase |
| Claim count for case C | 3, not 2 (see above) |
