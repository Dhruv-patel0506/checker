# Paraphrase work: what was tried, what helped, what did not

Problem: a correct answer worded differently from the policy ("dead on arrival", "sent back", "postage", "money
back") shares few words with it, so the checker could not trust it. The owner's sample 1 scored 0 of 4 trusted.

## Method (to avoid fitting the samples)

1. Before changing any code, I wrote a **fresh held-out set** on a new policy (`eval/policy-warranty.txt`, 23
   answers, ids `w01` to `w23`), labelled by hand, and recorded a baseline.
2. About half of its paraphrases deliberately use words the new synonym list does **not** cover, to measure how
   far a list generalises.
3. Every changed claim was listed as better or worse. Two of my first changes were worse and were removed.

## What was built

| Change | Why |
| --- | --- |
| A short list of near-exact equivalents, applied to the document and the answer (dead on arrival = defective upon arrival, sent back = returned, postage = shipping, money back = refund, "card or account" = payment method, warehouse checks it = warehouse inspection, unopened = unused in original packaging) | Lets a reworded claim meet the policy on one word |
| Years are written as months ("a year" = 12 months, "2-year" = 24 months) | "up to a year" vs "12 months" and "3-year" vs "2-year" |
| An exact number-and-unit match counts as evidence; a changed number counts for nothing, never against | "Orders over $50 ship for free" matches on its numbers. A changed number must still reach the Skeptic and be caught as `contradicted`, not be filtered out as "no evidence" |
| Filler words ("otherwise", "though", "once", "expect", "you're") no longer count as missing content | They were listed as "not found in document" |
| Stemming joins a doubled consonant ("shipping" and "ship", "stopped" and "stop") | It was a plain bug: "shipping" became "shipp" |

Deliberately **not** mapped, because the words differ in meaning: store credit vs refund, return label vs
replacement label, damaged vs defective. Tests pin these as traps.

## Two entries I removed after measuring

| Entry | What went wrong |
| --- | --- |
| "covered for" = "qualifies for" | "Laptops are covered for two years" then matched the **battery** clause and was wrongly called `contradicted` (24 vs 6 months). "Covered" is too ambiguous |
| Weeks converted to days | "about two weeks" contradicted "10 business days", which are the same length. A numeric conversion cannot tell business from calendar days |

## Results (same 91 claims, before and after)

| Set | Exact matches | Correct claims trusted | Wrong claims trusted |
| --- | --- | --- | --- |
| Earlier 55 answers | 35/58 to 36/58 | 15/26 to 16/26 | 1 to 0 (see below) |
| Owner samples u1 to u3 | 2/9 to 3/9 | 0/6 to 1/6 | 0 to 0 |
| Fresh warranty set | 14/24 to 16/24 | 7/13 to 8/13 | 0 to 0 |
| All | 51/91 to 55/91 | 22/45 to 25/45 | 1 to 0 |

A modest gain, and **it did not generalise as hoped**: the claims it fixed were the ones the list or the number rule
covered (sample 1's "money back" sentence, "Orders over $50", "3-year warranty") plus the stemming bug. Of the fresh
paraphrases the list does not cover, 3 of 7 were right before and 3 of 7 after.

**The "wrong claims trusted: 1 to 0" is luck, not a fix.** The role swap "after you ship the item" stopped being
`supported` only because "ship" now matches "shipping" and trips the key-word rule. "After you mail the item"
and "after you drop off the item" are still `supported`. They are now in the labelled set (`r21`, `r22`), so the
evaluation reported **2 dangerous mistakes**, not 0. (Fixed afterwards by a separate "who acts" check; see
`docs/role-swap.md`.)

## Why the rest still fails

Of the 8 remaining fresh-set misses:
- 3 are the "cannot confirm" rule firing on a word that appears elsewhere in the policy ("warranty", "standard").
- 3 are one extra word in a short claim ("company", "drop", "arrives") pulling it just under the 75% bar.
- 1 is "about two weeks" vs "10 business days".
- 1 is a contradiction ("we pay shipping both ways") found on only 39% word match, below the 40% gate.

A scratch test removed the "cannot confirm" rule entirely: +1 exact on the earlier set and +1 on the fresh set,
no new dangerous mistake. I did not apply it, because that rule is what catches wrong-clause matches such as
"Return shipping is free", and there is no labelled case yet that proves it safe to drop.

## Honest conclusion

A synonym list helps exactly where it has an entry and nowhere else. Every new policy brings new wording, so the
list can never be finished. The remaining options are (a) grow the list from real support logs, counting the misses
first, or (b) the entailment model named in the README, which handles meaning, not words, and was ruled out by the
brief (no API, one command). The fresh set is no longer fully unseen: it guided the removal of two entries and the
stemming fix.
