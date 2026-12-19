# Role swaps: who does the action

The hole: "Refunds are issued ... within 5 to 7 business days after **you** mail the item" reuses every word of the
policy ("... after **we** receive the item") except who acts, and word overlap ignores pronouns. It scored 100% and
came back `supported`. Cases r20 to r22 pinned it as the checker's only dangerous mistakes.

## Fix

A seventh Skeptic question, "who acts". Each side is reduced to the party it names: **customer** (you, customers,
buyer, user) or **company** (we, I, the company, the store, the seller). Possessives and objects (your, our, us, me)
are ignored. If both the answer and the cited clause name a side and share none, the Skeptic warns and the Judge
returns `partial` with "who does the action may be swapped". It is a warning, never `contradicted`.

Why so narrow: a broader rule ("any `you` the clause lacks") would flag "You will get your refund ... after we
receive the item", which is correct. Measured on the labelled set, the narrow rule added **no false alarms**
(trusted-good stayed 25/45 on the old claims).

## Results

| | Before | After |
| --- | --- | --- |
| Dangerous mistakes (wrong claim marked supported) | 2 (r21, r22) | **0** |
| Claims that should be flagged and were | 45 of 47 | 47 of 47 |
| Correct claims trusted | 25 of 45 | 25 of 45 (no change) |
| Exact matches on the old 93 claims | 55 | 55 (swaps are `partial`, not the labelled `contradicted`) |

Four new cases (`w24` to `w27`, warranty policy) were written **after** the fix, so they check it rather than tune
it: "We pay shipping to send a device in" (wrong, the clause says customers do) and "from the date you receive the
device" (wrong) are flagged; the two correct versions are still trusted. Flagged-but-not-`contradicted` counts as an
exact miss, so `w24` and `w26` are listed in `known_misses`. Overall on all 97 claims: 57 exact (59%), 0 dangerous.

## What is still open

- A clause with **no** side named ("received", passive voice) has nothing to compare against, so "after **you**
  receive the item" against "after the item is received" is `supported`. Pinned by a test.
- A clause that names **both** sides ("customers pay to send it in; we pay to send it back") is only checked when the
  sentence splitter has separated them (it does at the semicolon). Within one clause with both sides, an answer
  naming either one passes.
- Sides are matched by word, not meaning: "the merchant's team", "our warehouse" and "support" are not recognised.
- When the key-word rule already stops a claim (e.g. "you ship"), its reason is shown instead of the swap reason.
  The verdict is `partial` either way.
