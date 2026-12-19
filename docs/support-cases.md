# The three support-policy cases (A, B, C): real output

Reference: `examples/support-policy.txt`. **I wrote this policy** from the clause ids and wording in the sample
output you supplied (s1 Tier-1 limits, s2 the P1 outage rule, s3 plans, s4 feature requests, s5 credential exposure),
because the cases came without one. Answers: `examples/07-case-a.txt`, `08-case-b.txt`, `09-case-c.txt`.
Real outputs (rules plus the NLI model, one JSON file per case): `examples/output/case_a.json`, `case_b.json`, `case_c.json`.
Regenerate: `node src/cli.js examples/support-policy.txt examples/07-case-a.txt --review=case_a`.

## What the checker really says

The JSON you pasted shows the shape wanted and the answers a stronger system would give. This checker does not
reach all of them, and I did not copy them.

| Case | You expected | The checker says (rules + NLI) |
| --- | --- | --- |
| A | 3 of 3 supported | **1 supported, 2 partial.** a1 is supported by the NLI model (100% entailment, guards clean). a2 (two plans in one claim) is `partial`: "standard" appears in another clause, so the cited clause may be about something else. a3 is `partial`: "any" is a strong word the clause does not use |
| B | 4 of 4 contradicted | **2 contradicted, 1 unsupported, 1 partial.** $1,000 vs $250 is caught. "feature requests are scheduled for the next quarterly release" is caught (the policy says no guaranteed date). The "guarantees a full root-cause fix" claim finds no evidence (37% word match), and the Slack/24-hours security claim is `partial` |
| C | 1 supported, 1 unsupported | **2 supported, 1 unsupported**, because this checker splits the first claim at ", and" into two facts (your sample kept it as one). The invented failover claim is `unsupported`, correctly |

So against your expected verdicts: 5 of the 9 claims match exactly (A 1 of 3, B 2 of 4, C 2 of 2). Every one of the rest is flagged for review
rather than trusted wrongly, but "partial" is not "contradicted". They are in `eval/labelled.json` as `x01` to `x03`
with your expected labels.

## Differences from the sample JSON

| Sample field | Here |
| --- | --- |
| `confidence: 0.94` | A number with `confidence_basis` saying what it is (NLI probability or rule word coverage). Not calibrated |
| `route: fast_path / debate_loop` | Yes, with `route_reason`: debate_loop when the Rival found a better clause, the Skeptic objected, rules and NLI disagreed, an arbiter was asked, or the verdict is partial |
| `speaker: guard_agent / nli_agent / prosecutor_agent / arbiter_agent` | The agents that exist here: `advocate_agent`, `rival_agent`, `skeptic_agent` (the guards), `judge_agent`, `auditor_agent`, `nli_agent`, `arbiter_agent` (only when configured). There is no Prosecutor or Defender: the Advocate and Rival play those roles |
| `evidence_spans: ["s2"]` | Same idea. `policy_spans` lists every clause with its id. Clause ids count every sentence of the policy |
| `omitted_required_facts` | `omitted_required_facts`: noisy, informational (policy facts no claim relied on) |
| `overall_verdict: PARTIALLY_GROUNDED` | Same words for a mix of supported and unsupported/partial claims |

## Fixes these cases forced (all measured on the labelled set)

- The splitter cut "is paged automatically **and** aims to acknowledge..." into a stub with no subject. It now splits at a
  plain "and" only when the right side starts like a new subject. Cost: `t20` ("Free trials last 14 days and never
  require a credit card") is no longer split in two, so it is a new known miss (a claim-count mismatch).
- "there's" was read as "there" plus "s"; "P1 Engineering" was read as the number 1.
- No change to the verdict rules. The labelled-set numbers are in the README.
