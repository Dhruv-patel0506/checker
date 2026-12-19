# Optional NLI layer: what it is, how it was measured, where it still fails

## What was added

| Tier | File | Default | What it does |
| --- | --- | --- | --- |
| 0 | `src/checker.js` | on | Rules: word match, numbers, yes/no, direction, who acts, exceptions, strong words |
| 1 | `src/nli.js`, `src/nli-setup.js` | on once the model is cached | Local entailment model (`Xenova/nli-deberta-v3-xsmall`, quantised, CPU) as a second opinion |
| 2 | `src/arbiter.js` | off | A model judge, asked only when tiers 0 and 1 disagree: `local_ollama` or `cloud_ollama` |

**First-run behaviour.** A run never waits for the download. The CLI returns the rule-based answer, prints one line to
stderr, and starts a detached job that installs the runtime into `.cache/nli/` and fetches the model. The job writes
`.cache/nli/status.json` (`downloading`, `ready`, `failed`); a failed download is retried after an hour, a dead or stale
job is restarted, and a ready model is loaded with the network switched off.

**Safety order.** Guards win. The model can lift a claim to `supported` only with entailment of 85% or more on some
clause AND every deterministic guard clean against that same clause. Contradiction counts only on the clause the rules
found on topic, because a small model calls unrelated sentences contradictions ("The moon is made of cheese" against a
shipping clause: 100%). Disagreement that nothing settles becomes `partial`. The arbiter's ruling is accepted only
if it quotes words that are really in the clause.

## Results

Thresholds (0.85 and 0.90) were fixed before any measurement. One rule changed after a sanity check on seven
hand-made pairs: contradiction is read on the cited clause only (the moon example above). Nothing was tuned on the
labelled set.

| Claims | Rules only | Rules + NLI |
| --- | --- | --- |
| All 132 | 68 exact (52%) | 92 exact (70%) |
| Correct claims trusted | 31 of 63 | 43 of 63 |
| Wrong claims flagged | 66 of 67 | 66 of 67 |
| Wrong claim marked supported | 1 | 1 |
| **Fresh booking policy (26 claims), written and labelled before the model ever ran** | 9 exact, 4 of 12 trusted | **15 exact, 8 of 12 trusted** |

The fresh set is the number to trust: the model had never seen it and neither had I tuned anything on it. The gain
there (9 to 15) is about the same size as on the older sets, so it is not just a fit to them.

## Where it still fails

- **Paraphrase the model also misses.** "You get your money back on your card within a week after the warehouse
  checks it" scores entailment 0% (neutral 99%). A 22M-parameter model is a first step, not a reader.
  Still wrong on the fresh set: `b02` (two days = 48 hours), `b24` ("calls off the booking" = studio cancels), `b14`,
  `b08` (a correct claim held back by the rules).
- **Unsupported claims about nothing in the policy** (`b07`, `b10`, `b13`, `b18`) stay `unsupported` where a human
  labelled them `contradicted`. The model gives neutral, the rules give no evidence; both are cautious, neither is wrong.
- **One wrong claim still trusted by both tiers**: `b25` "Deposits are refunded only if **you** cancel" against
  "refunded only if the **studio** cancels". The who-acts guard knows "we" and "the company", not "the studio", and
  I did not add the word after seeing the result (that would be fitting the test).
- **The browser page and `--agents` now use the NLI layer too** (see the README); the arbiter is CLI-only.

## Cloud arbiter: what is and is not known

- Implemented against Ollama's chat API (`/api/chat`, bearer key from `OLLAMA_API_KEY`). **Not run against a real
  model**: this session could not reach ollama.com and I do not hold a key. Tests use a local mock server and check the
  request shape, the key header, the quote check, and the fallback when the server is down.
- Whether Ollama's cloud tier is free enough for this is not something I could confirm from here. It is off by
  default, capped at 6 calls per run, and the grading path (default env) never calls it, so grading cannot hit a quota.
- The default cloud model name (`gpt-oss:20b`) and local one (`qwen3:4b`) are guesses; set `CHECKER_ARBITER_MODEL`.

## Environment notes

- A 6 GB GPU is not needed: the model runs on CPU in about 15 ms per claim and clause. GPU use would need the CUDA
  build of onnxruntime and is not set up.
- In this sandbox Node does not use the proxy unless `NODE_USE_ENV_PROXY=1`; the background job sets it. On a normal
  machine it changes nothing.
