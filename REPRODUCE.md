# Reproduction guide

Written for someone starting on a clean machine with nothing installed but Node.

## Requirements

Node 18 or higher. Check with `node --version`.

A Groq API key. Free, no credit card.

An internet connection. Nothing else.

There are no npm dependencies, nothing to install and no build step.

Developed and tested on Windows 11 with PowerShell. The commands below work unchanged on macOS and Linux apart from the environment variable syntax, noted where it differs.

## Setup

```
git clone https://github.com/GeraldXtra/argus.git
cd argus
```

That is the whole setup.

## Get an API key

Go to `console.groq.com`, sign in with an email or Google account, and create a key.

Then export it in the terminal you are going to run from.

**PowerShell**

```
$env:LLM_API_KEY = "your-key-here"
```

**bash or zsh**

```
export LLM_API_KEY="your-key-here"
```

The variable lasts for that terminal session only. A new terminal needs it set again.

Nothing in this repository reads a `.env` file. `.env.example` is there to document the variable name, not to be loaded. That is deliberate, so the key never touches disk.

If the variable is not set, the run stops straight away with an error naming `LLM_API_KEY` and exits non zero.

## Run everything

```
npm run all
```

That runs the baseline, then the agent, then the evaluation, and writes the comparison. There are no manual steps in between and nothing to paste between stages.

## Run the stages separately

```
npm run baseline
npm run agent
npm run eval
```

The baseline and the agent are independent. The evaluation reads the output of both, so run it last.

Both stages import the same `lib/llm.js`, so both use the same model, the same temperature and the same pacing. Changing the model changes it for both, which is what keeps the comparison fair. There is no way to run them against different models by accident.

## What data is required

All of it is in the repository. Nothing is downloaded and no account beyond the API key is needed.

`cases/` holds ten folders. Each has `contract.sol`, an unmodified Ethernaut contract, and `answer.md`, the expected finding with the public source it came from.

The baseline and the agent read `contract.sol` only. Neither reads `answer.md`. Only the evaluation stage reads the answers.

## Expected output

`results/baseline.json` and `results/agent.json`, each holding the model, temperature, max tokens, run timestamp, totals, and per case the findings, the raw reply, elapsed seconds, token counts and a status of ok, parse_failed or api_failed.

`results/comparison.md`, the scored table of baseline against agent.

`results/scores.json`, the same scoring data in machine form.

`trajectories/`, one readable markdown file per case per stage, showing the full prompt sent and the full reply received. For the agent this includes each verification call and whether the finding was kept, corrected or dropped.

A successful run exits 0 even if individual cases failed, because a failed case is a result rather than a crash. It exits non zero only if the key was missing or nothing could be written.

This is what the end of a successful evaluation looks like:

```
Baseline  9.5 / 10   false alarms: 9
Agent     10 / 10    false alarms: 11
Change    +0.5 score false alarms: +2
```

**Your numbers will not match exactly, and neither did mine.** I ran the whole thing three times with nothing changed between runs.

|          | Run one              | Run two              | Run three           |
| -------- | -------------------- | -------------------- | ------------------- |
| Baseline | 8.5, 10 false alarms | 9.0, 11 false alarms | 9.5, 9 false alarms |
| Agent    | 9.5, 10 false alarms | 9.5, 8 false alarms  | 10, 11 false alarms |

The agent beat the baseline every time and never scored below 9.5. The baseline ranged from 8.5 to 9.5. Temperature 0 gets close to deterministic, not deterministic, and the provider may serve a different build of the same model ID over time. Expect the headline to move by up to a point. This is discussed in the README under Reliability.

## Versions

|                           |                                                   |
| ------------------------- | ------------------------------------------------- |
| Node                      | v25.9.0                                           |
| npm                       | 11.0.0                                            |
| Provider                  | Groq, OpenAI compatible chat completions endpoint |
| Model                     | `openai/gpt-oss-120b`                             |
| Model verified working on | 30 August 2026                                    |
| Temperature               | 0                                                 |
| Max output tokens         | 4096                                              |
| Dependencies              | none                                              |

## Runtime and cost

Measured on the run reported in the README, 30 August 2026.

|                         | Baseline         | Agent            |
| ----------------------- | ---------------- | ---------------- |
| API calls for ten cases | 10               | 35               |
| Wall clock              | 105s             | 339s             |
| Prompt tokens           | 2,716            | 27,684           |
| Output tokens           | 7,891            | 18,136           |
| Money cost              | $0.00, free tier | $0.00, free tier |

Earlier runs came out at 33 to 35 agent calls and 374 to 389 seconds. The agent's call count varies because it makes one call per candidate finding, and the number of candidates is not fixed.

`npm run all` runs both stages plus the evaluation, so budget around nine minutes end to end on a first run. A second run costs nothing and finishes in about a second, because everything comes from `.cache/`.

Runs are paced to stay inside the free tier, so most of the wall clock is deliberate waiting rather than inference. The gap between calls is set by `REQUEST_DELAY_MS` in `lib/llm.js` and can be lowered on a paid tier.

The agent makes more calls than the baseline because it verifies each candidate finding separately. That difference is stated in the README rather than left for a reader to work out.

Money cost is zero on the free tier. Token counts are reported so the figure converts to cost on a paid tier.

## Troubleshooting

**404 on every case.** The model ID has been retired. This is the most likely failure and it will eventually happen to you: model IDs go stale on the order of months, and published lists go stale faster than the models do.

Do not look it up. Ask your own key what it can reach.

**PowerShell**

```
(Invoke-RestMethod -Uri https://api.groq.com/openai/v1/models -Headers @{Authorization="Bearer $env:LLM_API_KEY"}).data.id
```

**bash**

```
curl -s -H "Authorization: Bearer $LLM_API_KEY" https://api.groq.com/openai/v1/models | grep '"id"'
```

Pick a general purpose chat model from what comes back and put it in the `MODEL` constant in `lib/llm.js`. Skip anything named whisper or orpheus, which are speech models, anything with guard in the name, which are safety classifiers, and anything named compound, which is an agentic wrapper and would stop the baseline being a plain single call.

Changing `MODEL` invalidates the cache automatically, so no stale replies can be served after a switch.

**429 on every case.** You are over the free tier limit, which caps tokens per minute as well as requests per minute. Raise `REQUEST_DELAY_MS` in `lib/llm.js`.

**400 on every case.** A request field is being rejected, usually a sampling parameter the model does not accept. The error body names it.

**An error naming `LLM_API_KEY`.** The variable is not set in this terminal. See above.

**A run stopped partway.** Run the same command again. Completed cases come from `.cache/` and only the outstanding ones call the API.

## Reproducing the result exactly

Temperature is pinned to 0 and the model is pinned in `lib/llm.js`, so runs should be close to identical. They will not be bit identical: these models are not fully deterministic even at temperature 0, and the provider may serve a different build of the same model ID over time.

That is why the evaluation was run twice, and why both scores are reported in the README rather than only the better one.

To reproduce the headline number, run `npm run all` and compare `results/comparison.md` against the table in the README.
