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

The first baseline run scored 8.5 out of 10 on the primary metric. One plain prompt nearly saturated it, leaving 1.5 points of headroom.

The same run produced 10 false alarms across 10 cases: 22 findings in total for 9 real vulnerabilities. Close to half the output was noise, and a reviewer reading that list cannot tell which entries matter without checking every one by hand.

So after seeing the baseline, and before writing any agent code, I promoted false alarms from a reported figure to a co primary measure. Recall was nearly saturated by a single prompt. Precision was not, and precision is what decides whether the output is usable.

The scoring rules themselves were not touched, and the same scorer runs unchanged against both stages. What changed is which number I am trying to move. I would rather state that here than have a judge infer it from the results.

## The baseline

One API call per contract with one plain instruction. No tools, no iteration, no verification, no retry on a bad answer.

It is deliberately weak and it stays that way. Improving the baseline would shrink the measured difference and misrepresent what the agent contributes.

Nobody types anything at run time. The instruction is fixed in `prompts/01-find.md` and the script sends it automatically, once per contract, with the contract source appended. It reads:

> Review this Solidity contract for security vulnerabilities. For each one, give the vulnerability name, the line number, and the severity. Reply as a JSON array of objects with keys: bug, line, severity. If there are no vulnerabilities, reply with an empty array.

I wrote that wording before the first run and have not changed it since, because changing it after seeing results would make every number before and after it incomparable.

The baseline reads `contract.sol` only. It never reads `answer.md`.

## The agent

The agent sends that same instruction, from the same file, and then verifies what comes back.

**Pass one** is identical to the baseline. Same prompt, same model, same settings, producing candidate findings.

**Pass two** takes each candidate on its own and checks it against the source. The verifier sees the claim, the contract with line numbers, and the lines around the cited one. It returns one of three verdicts: confirmed, wrong line with a correction, or rejected. A rejected finding is dropped. The verifier can correct a line and can reject a claim, but it can never add one.

The pass one instruction is read from `prompts/01-find.md` at runtime rather than duplicated in the code, so the baseline and the agent cannot drift apart. Any improvement the agent shows has to come from verification, not from a better worded question.

This design follows from the baseline result. Recall was already high. What the output lacked was any reason to trust an individual line of it.

### Why verification and not the other five

The brief lists six capabilities a solution might use: better context, better tools, memory, verification, skills, and orchestration across several agents. I used one of them. Here is why the other five are absent, since a missing component should be a decision rather than an oversight.

**Memory** has nothing to carry. Each contract is scored on its own and nothing learned on case three should influence case seven. Carrying state between cases would contaminate the evaluation rather than improve it.

**Orchestration across several agents** would have added moving parts without adding judgement. The bottleneck here was never throughput or task decomposition. It was that I could not tell which of twenty two findings to trust.

**Better tools** is the one I genuinely wanted, and it is the one I most regret leaving out. Giving the agent a Solidity compiler or a static analyser to run would almost certainly beat what I built. I left it out because the baseline gets one model call and nothing else, and handing the agent a compiler would mean I was measuring a compiler rather than a design choice. That difference is too large to explain away in a fairness note. With more than a day I would build a second baseline that also has the tools, and compare within that pair.

**Verification** was the right one for what the baseline actually got wrong. Recall was already 8.5 out of 10. The failure was precision, and precision is exactly what a second look at each claim is for.

One instruction in the verification prompt is worth pointing out before you read the results, because it shaped them. The prompt tells the verifier that if it genuinely cannot decide, it should answer confirmed, on the reasoning that a claim wrongly kept costs less than a real vulnerability wrongly deleted. That is a deliberate bias toward keeping findings, and it pulls against the thing I was trying to measure. I left it in because a verifier that silently deletes real bugs is worse than one that leaves noise in, but it is a choice and it belongs in the open rather than buried in a prompt file.

### Resource difference between the two stages

The agent gets more than the baseline does, and I would rather state the size of that than have someone work it out from the logs.

The baseline makes 10 API calls for ten contracts. The agent makes one per contract plus one per candidate finding, which came to 35 calls on the run reported below, and 33 to 35 across every run. It uses around four times the tokens and takes three times as long, 339 seconds against 105.

Both stages use the same model, the same temperature, the same pacing and the same output token ceiling, and both read the same instruction from the same file. The difference is call count, not model quality. Whether an extra 25 calls is worth half a point is a fair question to put to this design, and I do not think the answer is obviously yes.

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

| Metric                           | Baseline    | Agent   | Change    |
| -------------------------------- | ----------- | ------- | --------- |
| Documented vulnerabilities found | 9.5 / 10    | 10 / 10 | +0.5      |
| False alarms                     | 9           | 11      | +2        |
| Total findings returned          | 23          | 22      | −1        |
| API calls for ten cases          | 10          | 35      | +25       |
| Wall clock                       | 105s        | 339s    | +234s     |
| Tokens per contract              | 1,061       | 4,582   | +3,521    |
| Seconds per contract             | 10          | 34      | +24       |
| Human review time per contract   | 1 min 7 sec | 34 sec  | see below |

These are the numbers in `results/` as committed, and the ones in the video. Both stages used `openai/gpt-oss-120b` at temperature 0, on the same ten cases, scored by the same script. Every case in both stages returned parseable output and none failed.

The agent got every case right. The baseline missed half a point on `10-fallback`, citing the function header instead of the assignment inside it, and the agent got that one back.

False alarms went the wrong way, up by two, and I want to be precise about why. **Verification rejected three candidates and added none.** The increase came from the finding pass, which returned 25 candidates that run against the baseline's 23. The two extra false alarms are on `01-reentrance` and `09-fallout`, where the finder simply reported more things than the baseline had. The verifier is not what put them there.

**Do not read the human time row as a time saving.** I timed myself on `06-telephone`, a sixteen line contract I had not studied. It took 1 minute 7 seconds and I found the bug correctly. On a contract that size I am about as fast as the tool and I do not produce eleven false alarms.

That number is a floor, not a benchmark. It is one sample. I assembled the answer key for this set, so I know these contracts better than any stranger would, and they are small teaching examples rather than production code. An expert reading a tiny familiar contract is close to the fastest this task ever gets.

The case for something like Argus does not rest on beating that. It rests on contracts that run to hundreds of lines, on reviewers who did not write the code, and on the seventh review of the day rather than the first. None of that is what I measured here, so I am not going to claim it.

### I ran this three times, and you should see all three

Nothing changed between the runs. Same prompts, same model, same temperature, same ten cases.

|                            | Run one      | Run two      | Run three, recorded |
| -------------------------- | ------------ | ------------ | ------------------- |
| Baseline score             | 8.5 / 10     | 9.0 / 10     | 9.5 / 10            |
| **Agent score**            | **9.5 / 10** | **9.5 / 10** | **10 / 10**         |
| Baseline false alarms      | 10           | 11           | 9                   |
| Agent false alarms         | 10           | 8            | 11                  |
| Candidates from the finder | 25           | 23           | 25                  |
| Rejected by the verifier   | 3            | 4            | 3                   |
| Lines corrected            | 2            | 6            | 4                   |

Two things hold across all three, and one does not.

**The agent beat the baseline every time**, by a point, then half a point, then half a point. Three runs, same direction, never once behind. That is the claim I am willing to make.

**The agent never scored below 9.5** while the baseline ranged from 8.5 to 9.5. The verified stage is the steadier one.

**The false alarm effect does not hold.** Flat, then down three, then up two. Verification rejected three or four candidates every run and never added one, so the number moving in both directions is the finding pass varying underneath it, not the filter failing. On this much evidence I cannot claim verification reduces false alarms, and I am not going to.

Ten cases is small enough that a couple of coin flips move the headline by half a point. Treat any single number here with that in mind.

### Where the difference came from, run by run

**Run one.** Three cases moved and only one because of the design. `01-reentrance` and `05-vault` improved before verification ran at all, and verification confirmed both without changing anything. `10-fallback` went the other way: the finder did worse than the baseline, pointing at the function header instead of the assignment, and verification caught it and put it back. The finder alone would have scored 9.0. Verification took it to 9.5.

**Run two.** The score moved on `07-delegation`, with nothing rejected on that case, so the correction there was a line rather than a deletion. False alarms fell from 11 to 8, with `03-king`, `05-vault` and `08-coinflip` cleaned outright.

**Run three, the recorded one.** The score moved on `10-fallback` again, the same case verification rescued in run one, and again from a line rather than a deletion. Verification also dropped two candidates on `08-coinflip` and one on `10-fallback`. False alarms rose on `01-reentrance` and `09-fallout`, both because the finder returned more candidates there than the baseline had, not because anything was let through.

**Reliability.** Temperature is pinned to 0 and the model is pinned in `lib/llm.js`, and three runs still produced three different baselines. Temperature 0 gets you close to deterministic, not deterministic, and the provider may serve a different build of the same model ID over time. That is why all three runs are reported here rather than the best one.

The complete per case table, including every case both stages got wrong, is in `results/comparison.md`. Nothing here is reported without that table behind it.

**Hardest case.** `07-delegation`, and it behaved differently in every run, which is why it is the interesting one.

In run one the finder returned three candidates for it and the verifier rejected the first, "Unrestricted delegatecall to user controlled address", on the grounds that the delegate address is fixed in the constructor rather than supplied by the caller. That reasoning is correct on its own terms. But the expected answer in my key is "Unrestricted delegatecall with caller controlled data", nearly the same sentence, and the flaw both were pointing at is the same flaw. The case kept its full point only because a second candidate happened to describe the same bug in different words. On a set with one candidate per case, that point was gone.

In run two the baseline scored 0.5 there and the agent scored 1.0. In run three both scored a full point with nothing rejected. Same case, same code, three different paths through it. That is what a small evaluation set looks like when the thing being measured is not deterministic, and it is why the failure mode below matters more to me than the score.

## Improvement Changelog

`CHANGELOG.md` holds the full table, including what was tried and removed.

## Main failure mode

The verifier judges the wording of a claim, not the flaw the claim is pointing at.

`07-delegation` in the first run is where I saw it plainly. Pass one returned "Unrestricted delegatecall to user controlled address" at line 26. The verifier rejected it, reasoning that the delegate address is set once in the constructor and is not controlled by the caller. That is true. But the bug at line 26 is real, it is the one in my answer key, and my key describes it as "Unrestricted delegatecall with caller controlled data". Caller controlled data, not caller controlled address. One word off, same flaw, deleted.

The case survived on 1.0 only because pass one happened to return a second candidate describing the same bug in different words. Had it returned one candidate, that point was gone, and the trajectory would have shown a verifier confidently explaining why a real vulnerability was not a vulnerability.

This is worse than it sounds, because it fails quietly. A rejection leaves nothing in the output. Nobody reading the final findings would know a correct one had been deleted, or why. I only found it because the trajectory logs record every rejection with its reason.

## Hot take

A verifier reads a sentence, not a contract. That sounds obvious written down, but it is not how I designed it.

My verification prompt told the model to reject a claim whose stated mechanism does not match what the code does. I wrote that rule to kill claims that name a real bug class and attach it to the wrong thing, which is exactly what happened on `02-denial`. It works for that. It also kills claims that are describing a real bug in slightly loose words, because from inside a single verdict those two cases look identical. The prompt has a line telling the model to keep a claim when it genuinely cannot decide, and that did not help here at all. The model was not uncertain. It was confidently applying my rule to a sentence rather than to the code.

The fix is not a better rule, it is a different question. I collapsed two judgements into one verdict: does this flaw exist, and is this claim worded accurately. Those need to be asked separately, because only the first one should be allowed to delete anything. The second should downgrade a finding or rewrite it, never remove it.

So the rule I am taking out of this: never let a verifier delete on a wording judgement. Give it the power to correct, to downgrade, to flag for a human. Deletion should require the flaw itself to be absent from the code, not the sentence describing it to be imprecise. I already gave the verifier the power to correct a line and not to invent findings, and both of those constraints held perfectly across both runs and every call in them. I just drew the line in the wrong place on the one that mattered.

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
