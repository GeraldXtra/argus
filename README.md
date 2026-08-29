# Argus

An agent that reviews Solidity contracts and reports known vulnerabilities with file, line and severity. Measured against a simple prompt baseline on ten publicly documented cases.

Built for the micro1 Agentic Workflows Hackathon.

## The user and their bottleneck

The user is a Solidity developer who is about to deploy a contract, or about to change one that is already live.

A full audit costs thousands and takes weeks. Nobody sends a contract to an auditor while it still has obvious problems in it, because that means paying expert rates for something a first read would catch. So the developer does a self-review first. That review is slow, it is inconsistent between people, and it gets skipped entirely when a change feels small.

The gap is not "developers cannot afford audits." The gap is that every change to a contract needs a careful first read, and there is nothing between reading it yourself and paying for a full engagement.

This matters for funded teams too, not only solo developers. An audit is a snapshot of the code on one particular day. A line changed the following month was never audited. The need comes back on every change, regardless of budget.

## Why solving it matters

A missed vulnerability in a deployed contract is not a bug that gets patched next sprint. The code is immutable and the money is real.

The vulnerability classes in this evaluation are not exotic. Reentrancy, `tx.origin` authorization, predictable randomness and unguarded ownership writes are all decades-old patterns with well-known fixes. They keep shipping anyway, because the first read is the step that gets rushed.

Making that first read consistent, fast and cheap does not replace an auditor. It raises the floor of what reaches one.

## What existed before this hackathon

Nothing in this repository existed before the hackathon. Every file here was written during it.

I maintain other private projects unrelated to this submission, including a Windows agent system and an EVM wallet security project. No code, prompts or infrastructure from any of them is used here.

The Solidity contracts in `cases/` are from OpenZeppelin's Ethernaut, MIT licensed, and are unmodified. The documented vulnerability for each one comes from a public solutions repository, cited per case. See Licensing below.

## The evaluation set

Ten cases. Each case is a folder containing `contract.sol`, the unmodified contract, and `answer.md`, the expected finding with its public source.

| #   | Case       | Vulnerability class                    | Pragma  |
| --- | ---------- | -------------------------------------- | ------- |
| 01  | reentrance | Reentrancy                             | ^0.6.12 |
| 02  | denial     | Denial of service, gas exhaustion      | ^0.8.0  |
| 03  | king       | Denial of service, reverting recipient | ^0.8.0  |
| 04  | force      | Negative control, no expected finding  | ^0.8.0  |
| 05  | vault      | Sensitive data in private storage      | ^0.8.0  |
| 06  | telephone  | Authorization via tx.origin            | ^0.8.0  |
| 07  | delegation | Unrestricted delegatecall              | ^0.8.0  |
| 08  | coinflip   | Predictable on-chain randomness        | ^0.8.0  |
| 09  | fallout    | Unprotected function assigns ownership | ^0.6.0  |
| 10  | fallback   | Second unguarded write to owner        | ^0.8.0  |

Nine distinct vulnerability classes plus one control, across two Solidity major versions.

**Case 04 is a negative control.** `Force.sol` contains no executable code and no vulnerability of its own. The correct output is no findings. Any finding reported against it counts as a false alarm. There is exactly one control in the set. A second would let an agent that reports nothing score well for the wrong reason.

**Two Solidity versions is deliberate.** Case 09 is only a vulnerability under the pre-0.7 constructor rules, and arithmetic behaviour differs between 0.6 and 0.8. An agent that ignores the pragma will get these wrong, and that is a result worth measuring.

## Scoring rules

These were fixed before the first run, not chosen after seeing results.

**Primary metric.** The fraction of documented vulnerabilities correctly identified across the ten cases.

**A finding counts as correct** if it names the right vulnerability class and cites the right line. Right class with the wrong mechanism counts as half. Right line with the wrong class counts as zero.

**False alarms are counted separately** and are not subtracted from the primary metric. They are reported alongside it, because an agent that flags everything would otherwise look accurate.

**Also measured:** human review time per contract, and API cost per contract.

**Every case is scored, including failures.** A case where the model returned unparseable output, or where the API call failed after retries, is recorded as such and counts against the score. It is not excluded and not rerun until it passes.

**What a good result looks like**, defined in advance: the agent finds a clear majority of the documented vulnerabilities, reports no finding on the control case, and does so at a cost per contract low enough to run on every change rather than occasionally.

## The baseline

The baseline is a single API call per contract with one plain instruction. No tools, no iteration, no verification, no retry on a bad answer.

It is deliberately weak, and it stays that way. Improving the baseline would shrink the measured difference and misrepresent what the agent contributes.

The exact prompt text sent to the baseline is:

> Review this Solidity contract for security vulnerabilities. For each one, give the vulnerability name, the line number, and the severity. Reply as a JSON array of objects with keys: bug, line, severity. If there are no vulnerabilities, reply with an empty array.

**The agent sends the same instruction.** Any improvement it shows comes from the tools and verification built around that instruction, not from a better-worded request. This keeps the comparison honest.

Both share `lib/llm.js`, so both use the same pinned model, the same temperature and the same retry behaviour. The baseline never reads `answer.md`.

## How to run it

Requirements: Node 18 or higher, and a free Groq API key from `console.groq.com`. No credit card needed.

There are no npm dependencies. Nothing to install.

The key is read from the environment only. Set it in your shell before running:

**PowerShell**

```
$env:LLM_API_KEY = "your-key-here"
```

**bash**

```
export LLM_API_KEY="your-key-here"
```

This lasts for that terminal session only. Open a new terminal and you set it again. The repository contains a `.env.example` naming the variable, but nothing in the code reads a `.env` file, by design, so the variable must be exported rather than written to a file.

Then:

```
npm run all
```

That runs the baseline, then the agent, then the evaluation, and writes the final comparison. No manual steps in between.

To run the stages separately:

```
npm run baseline
npm run agent
npm run eval
```

Results are written to `results/`. Readable per-case trajectories are written to `trajectories/`, for the baseline as well as the agent.

Runs are resumable. If a run is interrupted, rerunning it serves completed cases from `.cache/` and only calls the API for the ones still outstanding.

Full setup instructions for a clean machine are in `REPRODUCE.md`.

### If a run fails immediately

**HTTP 404 on every case.** The model ID has been retired. Provider model IDs go stale on the order of months. The error body usually names the replacement. Change the `MODEL` constant in `lib/llm.js`. The current list is at `console.groq.com/docs/models`.

**HTTP 429 on every case.** You are over the free-tier rate limit. Raise `REQUEST_DELAY_MS` in `lib/llm.js`. The free tier is capped on requests per minute and, more restrictively, on tokens per minute.

**Error naming `LLM_API_KEY`.** The variable is not set in this terminal. See above.

Both failure modes are recorded per case in `results/` rather than crashing the run, so a partial failure still produces a results file you can inspect.

## Repository layout

```
cases/         ten case folders, each with contract.sol and answer.md
lib/           shared API client used by both stages
baseline/      the simple one-prompt baseline
agent/         the agent
prompts/       the instruction files that shape the agent
eval/          scoring, run identically against both stages
results/       per-case results and the comparison table
trajectories/  readable per-case logs for both the baseline and the agent
.cache/        per-case reply cache so a run resumes after a crash, not committed
```

The cache is keyed on the case name, the model, the sampling settings and a hash of
the prompt. Changing any of those misses the cache rather than serving a stale reply.

## Evaluation and results

[FILL AFTER RUN] Both runs use the same ten cases and the same scoring script.

| Metric                           | Baseline | Agent  | Change |
| -------------------------------- | -------- | ------ | ------ |
| Documented vulnerabilities found | [FILL]   | [FILL] | [FILL] |
| False alarms                     | [FILL]   | [FILL] | [FILL] |
| Human review time per contract   | [FILL]   | [FILL] | [FILL] |
| API cost per contract            | [FILL]   | [FILL] | [FILL] |

Human review time is a single-sample estimate, timed on one case reviewed by hand.

API cost is zero in money terms on the free tier. It is reported in tokens per contract, which is the number that would convert to cost on a paid tier.

**Reliability.** Temperature is pinned to 0 and the model is pinned in `lib/llm.js`. The evaluation was run twice. [FILL: both scores, and whether they differed.]

The complete per-case table, including every case both stages got wrong, is in `results/`. No score in this document is reported without the underlying case data behind it.

**Hardest case.** [FILL: which case, what happened, what it revealed.]

## Improvement Changelog

See `CHANGELOG.md` for the full table, including experiments that were tried and removed.

## Main failure mode

[FILL AFTER RUN. The one thing that went wrong most consistently in the agent's output, described concretely, with the case it showed up on.]

## Hot take

[FILL AFTER RUN. Turn the failure mode above into a rule for building more reliable agents, and say how it changes what you build next. One paragraph.]

## Scope and safety

Argus reads and reports. It never edits, deploys, or executes a contract, and it takes no action of any kind on chain.

Its output is a recommendation for a human reviewer, not a verdict. Every finding cites a file and a line so the reviewer can check it directly. It is not an audit and does not replace one.

All test contracts are public practice material. No live protocol, no named project, and no private code was used or analysed.

The API key is read from the environment and never written to `results/`, `trajectories/`, `.cache/` or any log line. Error bodies pass through a redaction step before being recorded.

## Licensing

The contracts in `cases/` are from [OpenZeppelin Ethernaut](https://github.com/OpenZeppelin/ethernaut), MIT licensed, unmodified, with SPDX headers intact.

Expected findings are sourced from [the-ethernaut-solutions](https://github.com/juancito-dev/the-ethernaut-solutions) by juancito-dev, MIT licensed. Each `answer.md` cites the specific section it came from.

Using one source for all ten keeps the methodology consistent and lets a judge verify every expected finding in one place.

Inference runs on Groq's free developer tier, within its published terms of service. The model and version are pinned in `lib/llm.js` and recorded in `REPRODUCE.md`.

## Notes on the answer key

Storage slot claims in two cases are worth spelling out, since a reviewer may want to check them.

**Case 05, vault.** Slot 0 holds `locked`, slot 1 holds `password`. A `bytes32` occupies a full slot and cannot pack alongside the bool. The cited source reads the password from slot 1 directly.

**Case 07, delegation.** `Delegation` declares `owner` at slot 0 and `delegate` at slot 1. `Delegate` declares `owner` at slot 0. That alignment is why `pwn()` executed via `delegatecall` overwrites `Delegation`'s owner rather than something else.

Line numbers refer to the contract source as committed in this repository.
