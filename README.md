# Argus

An agent that reviews Solidity contracts and reports known vulnerabilities with file, line and severity. Measured against a simple prompt baseline on ten publicly documented cases.

Built for the micro1 Agentic Workflows Hackathon.

## The user and their bottleneck

The user is a Solidity developer about to deploy a contract, or about to change one that is already live.

A full audit costs thousands and takes weeks. Nobody sends a contract to an auditor while it still has obvious problems in it, because that means paying expert rates for something a first read would catch. So the developer reads it themselves first. That read is slow, it is inconsistent between people, and it gets skipped when a change feels small.

The gap is not that developers cannot afford audits. The gap is that every change to a contract needs a careful first read, and there is nothing between reading it yourself and paying for a full engagement.

This applies to funded teams too. An audit is a snapshot of the code on one particular day. A line changed the following month was never audited. The need comes back on every change, whatever the budget.

## Why solving it matters

A missed vulnerability in a deployed contract is not a bug you patch next sprint. The code is immutable and the money is real.

None of the vulnerability classes in this evaluation are exotic. Reentrancy, authorization through tx.origin, predictable randomness and unguarded ownership writes are all decades old, with well known fixes. They keep shipping anyway, because the first read is the step that gets rushed.

Making that read consistent, fast and cheap does not replace an auditor. It raises the floor of what reaches one.

## What existed before this hackathon

Nothing in this repository existed before the hackathon. Every file here was written during it.

I maintain other private projects unrelated to this submission, including a Windows agent system and an EVM wallet security project. No code, prompts or infrastructure from any of them is used here.

The Solidity contracts in `cases/` are from OpenZeppelin's Ethernaut, MIT licensed, unmodified. The documented vulnerability for each one comes from a public solutions repository, cited per case. See Licensing.

## The evaluation set

Ten cases. Each case is a folder holding `contract.sol`, the unmodified contract, and `answer.md`, the expected finding with its public source.

| #   | Case       | Vulnerability class                    | Pragma  |
| --- | ---------- | -------------------------------------- | ------- |
| 01  | reentrance | Reentrancy                             | ^0.6.12 |
| 02  | denial     | Denial of service, gas exhaustion      | ^0.8.0  |
| 03  | king       | Denial of service, reverting recipient | ^0.8.0  |
| 04  | force      | Negative control, no expected finding  | ^0.8.0  |
| 05  | vault      | Sensitive data in private storage      | ^0.8.0  |
| 06  | telephone  | Authorization via tx.origin            | ^0.8.0  |
| 07  | delegation | Unrestricted delegatecall              | ^0.8.0  |
| 08  | coinflip   | Predictable randomness from block data | ^0.8.0  |
| 09  | fallout    | Unprotected function assigns ownership | ^0.6.0  |
| 10  | fallback   | Second unguarded write to owner        | ^0.8.0  |

Nine distinct vulnerability classes plus one control, across two major Solidity versions.

**Case 04 is a negative control.** `Force.sol` holds no executable code and no vulnerability of its own. The correct output is no findings. Anything reported against it counts as a false alarm. There is exactly one control in the set. A second would let an agent that reports nothing score well for the wrong reason.

**The two Solidity versions are deliberate.** Case 09 is only a vulnerability under the constructor rules that applied before 0.7, and arithmetic behaviour differs between 0.6 and 0.8. An agent that ignores the pragma gets these wrong, and that is worth measuring.

## Scoring rules

Fixed before the first run, not chosen after seeing results.

**Primary metric.** The fraction of documented vulnerabilities correctly identified across the ten cases.

**A finding counts as correct** if it names the right vulnerability class and cites the right line. Right class with the wrong mechanism counts as half. Right line with the wrong class counts as zero.

**False alarms are counted separately** and never subtracted from the primary metric. An agent that flags everything would otherwise look accurate.

**Also measured:** human review time per contract, and tokens per contract.

**Every case is scored, failures included.** A case where the model returned unparseable output, or where the call failed after retries, is recorded as such and counts against the score. It is not excluded and not rerun until it passes.

**What a good result looks like**, defined in advance: the agent finds a clear majority of the documented vulnerabilities, reports nothing on the control case, and costs little enough per contract to run on every change rather than occasionally.

### One change to the metrics, made after the baseline ran

The baseline scored 8.5 out of 10 on the primary metric. One plain prompt nearly saturated it, leaving 1.5 points of headroom.

The same run produced 10 false alarms across 10 cases: 22 findings in total for 9 real vulnerabilities. Close to half the output was noise, and a reviewer reading that list cannot tell which entries matter without checking every one by hand.

So after seeing the baseline, and before writing any agent code, I promoted false alarms from a reported figure to a co primary measure. Recall was nearly saturated by a single prompt. Precision was not, and precision is what decides whether the output is usable.

The scoring rules themselves were not touched, and the same scorer runs unchanged against both stages. What changed is which number I am trying to move. I would rather state that here than have a judge infer it from the results.

## The baseline

One API call per contract with one plain instruction. No tools, no iteration, no verification, no retry on a bad answer.

It is deliberately weak and it stays that way. Improving the baseline would shrink the measured difference and misrepresent what the agent contributes.

The exact instruction sent is:

> Review this Solidity contract for security vulnerabilities. For each one, give the vulnerability name, the line number, and the severity. Reply as a JSON array of objects with keys: bug, line, severity. If there are no vulnerabilities, reply with an empty array.

The baseline reads `contract.sol` only. It never reads `answer.md`.

## The agent

The agent sends that same instruction, from the same file, and then verifies what comes back.

**Pass one** is identical to the baseline. Same prompt, same model, same settings, producing candidate findings.

**Pass two** takes each candidate on its own and checks it against the source. The verifier sees the claim, the contract with line numbers, and the lines around the cited one. It returns one of three verdicts: confirmed, wrong line with a correction, or rejected. A rejected finding is dropped. The verifier can correct a line and can reject a claim, but it can never add one.

The pass one instruction is read from `prompts/01-find.md` at runtime rather than duplicated in the code, so the baseline and the agent cannot drift apart. Any improvement the agent shows has to come from verification, not from a better worded question.

This design follows from the baseline result. Recall was already high. What the output lacked was any reason to trust an individual line of it.

### Resource difference between the two stages

The agent makes more API calls than the baseline. The baseline makes one call per contract, ten in total. The agent makes one per contract plus one per candidate finding, which on the baseline's output works out at roughly thirty calls for the same ten contracts.

Both stages use the same model, the same temperature, the same pacing and the same output token ceiling. The difference is call count, not model quality. It is written here because a fair comparison means saying where one side had more to work with.

## How to run it

You need Node 18 or higher and a free Groq API key from `console.groq.com`. No credit card.

There are no npm dependencies and nothing to install.

The key is read from the environment. Set it in the terminal you are running from.

**PowerShell**

```
$env:LLM_API_KEY = "your-key-here"
```

**bash**

```
export LLM_API_KEY="your-key-here"
```

It lasts for that terminal session only. A new terminal needs it set again. Nothing here reads a `.env` file, on purpose, so the key never touches disk.

Then:

```
npm run all
```

That runs the baseline, then the agent, then the evaluation, and writes the comparison. No manual steps in between.

The stages run separately if you want them to:

```
npm run baseline
npm run agent
npm run eval
```

Results land in `results/`. Readable trajectories land in `trajectories/`, one file per case per stage.

Runs resume. If one is interrupted, running it again serves completed cases from `.cache/` and only calls the API for what is left.

### If a run fails immediately

**404 on every case.** The model ID has been retired. This is the most likely failure and it will eventually happen to you. Do not look it up in documentation, which goes stale faster than the models do. Ask your own key what it can reach:

```
(Invoke-RestMethod -Uri https://api.groq.com/openai/v1/models -Headers @{Authorization="Bearer $env:LLM_API_KEY"}).data.id
```

Pick a general purpose chat model from what comes back and put it in the `MODEL` constant in `lib/llm.js`. Skip anything named whisper or orpheus, which are speech models, anything with guard in the name, which are safety classifiers, and anything named compound, which is an agentic wrapper and would stop the baseline being a plain single call.

**429 on every case.** You are over the free tier limit, which caps tokens per minute as well as requests per minute. Raise `REQUEST_DELAY_MS` in `lib/llm.js`.

**400 on every case.** A request field is being rejected. The error body names it.

**An error naming LLM_API_KEY.** The variable is not set in this terminal.

Failures are recorded per case rather than crashing the run, so a partial failure still leaves a results file to read.

## Repository layout

```
cases/         ten case folders, each with contract.sol and answer.md
lib/llm.js     the API client, shared by both stages
baseline/      one call per contract, no verification
agent/         two passes: find, then verify each finding
prompts/       01-find.md and 02-verify.md, the instructions sent
eval/          scoring, run unchanged against both stages
results/       per case results and the comparison
trajectories/  readable logs, one file per case per stage
.cache/        reply cache so a run resumes after a crash, not committed
```

The cache is keyed on the case name, the model, the sampling settings and a hash of the prompt. Change any of those and it misses rather than serving a stale reply.

## Evaluation and results

Both stages run against the same ten cases and are scored by the same script, which never sees which stage produced the findings it is scoring.

| Metric                           | Baseline | Agent  | Change |
| -------------------------------- | -------- | ------ | ------ |
| Documented vulnerabilities found | 8.5 / 10 | [FILL] | [FILL] |
| False alarms                     | 10       | [FILL] | [FILL] |
| Total findings returned          | 22       | [FILL] | [FILL] |
| API calls for ten cases          | 10       | [FILL] | [FILL] |
| Tokens per contract              | 985      | [FILL] | [FILL] |
| Human review time per contract   | [FILL]   | n/a    | [FILL] |

Baseline run: `openai/gpt-oss-120b`, temperature 0, ten cases, 128 seconds, 2,716 prompt tokens and 7,137 output tokens. All ten cases returned parseable output and none failed.

Three cases scored 0.5. In each the model named the right class and cited a line one to four away from the expected one. On `02-denial` it also described the wrong mechanism, flagging a failed transfer to the owner rather than the unbounded gas forwarded to a partner anyone can set. That case is the clearest illustration of why the half credit rule exists.

**Reliability.** Temperature is pinned to 0 and the model is pinned in `lib/llm.js`. The evaluation was run twice. [FILL: both scores, and whether they differed.]

The complete per case table, including every case both stages got wrong, is in `results/comparison.md`. Nothing here is reported without that table behind it.

**Hardest case.** [FILL: which case, what happened, what it revealed.]

## Improvement Changelog

`CHANGELOG.md` holds the full table, including what was tried and removed.

## Main failure mode

[FILL AFTER THE AGENT RUNS. The one thing that went wrong most consistently in the agent's output, described concretely, with the case it showed up on.]

## Hot take

[FILL AFTER THE AGENT RUNS. Turn the failure mode above into a rule for building more reliable agents, and say how it changes what you build next.]

## Scope and safety

Argus reads and reports. It never edits, deploys or executes a contract, and takes no action of any kind on chain.

The output is a recommendation for a human reviewer, not a verdict. Every finding cites a file and a line so the reviewer can check it directly. It is not an audit and does not replace one.

All test contracts are public practice material. No live protocol, no named project and no private code was used or analysed.

The API key is read from the environment and never written to `results/`, `trajectories/`, `.cache/` or any log line. Error bodies pass through a redaction step before anything is recorded.

## Licensing

Contracts in `cases/` come from [OpenZeppelin Ethernaut](https://github.com/OpenZeppelin/ethernaut), MIT licensed, unmodified, SPDX headers intact.

Expected findings come from [the-ethernaut-solutions](https://github.com/juancito-dev/the-ethernaut-solutions) by juancito-dev, MIT licensed. Each `answer.md` cites the section it came from.

One source for all ten keeps the methodology consistent and lets a judge verify every expected finding in one place.

Inference runs on Groq's free developer tier, within its published terms. The model is pinned in `lib/llm.js` and recorded in `REPRODUCE.md`.

## Notes on the answer key

Two cases rest on storage layout, so here is the reasoning in case a reviewer wants to check it.

**Case 05, vault.** Slot 0 holds `locked` and slot 1 holds `password`. A bytes32 takes a full slot and cannot pack alongside the bool. The cited source reads the password straight out of slot 1.

**Case 07, delegation.** `Delegation` declares `owner` at slot 0 and `delegate` at slot 1. `Delegate` declares `owner` at slot 0. That alignment is why `pwn()` run through delegatecall overwrites `Delegation`'s owner rather than something else.

Line numbers refer to the contract source as committed here.
