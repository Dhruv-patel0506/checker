# Normal build grill

Use this grill to challenge a plan or implementation before proceeding. The goal is not to make a project more complicated; it is to reveal unclear claims early.

## Design

- Can the main behavior be described in one short input-to-output sentence?
- Does each important decision have an observable reason or evidence?
- Is any component present only because it sounds sophisticated?

## Interface

- Is the chosen interface the simplest useful one for the audience?
- Could a reader run the main flow without setup surprises?
- Are errors understandable and actionable?

## Memory and state

- Which facts must survive a restart, and where are they stored?
- Can another developer find examples, configuration, and assumptions without chat context?
- Is any state hidden, mutable, or owned ambiguously?

## System design

- Are input, core logic, and output cleanly separated?
- Are dependencies justified and documented?
- Can one component be tested without starting the whole system?

## Output conditioning

- Does each result tell the user what happened and why?
- Does the wording distinguish a failure to find evidence from proof of the opposite?
- Is confidence calibrated to what the implementation actually checks?

## Checkpoint card

| Gate | Ask before advancing |
| --- | --- |
| Small 1 | Is the contract written and testable? |
| Small 2 | Does one authentic example work? |
| Small 3 | Does one edge case fail or recover honestly? |
| Small 4 | Does the documented command work from a clean state? |
| Big | Can a new reader run, inspect, and critique it in five minutes? |
