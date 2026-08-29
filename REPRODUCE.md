# Reproduction guide

Written for someone starting on a clean machine with nothing installed but Node.

## Requirements

- Node 18 or higher. Verify with `node --version`.
- A Groq API key. Free, no credit card.
- An internet connection. Nothing else.

There are no npm dependencies. There is nothing to install and no build step.

Developed and tested on Windows 11 with PowerShell. The commands below work unchanged on macOS and Linux apart from the environment variable syntax, which is noted where it differs.

## Setup

```
git clone https://github.com/GeraldXtra/argus.git
cd argus
```

That is the whole setup.

## Get an API key

1. Go to `console.groq.com` and sign in with an email or Google account.
2. Create an API key.
3. Export it in the terminal you are going to run from.

**PowerShell**

```
$env:LLM_API_KEY = "your-key-here"
```

**bash or zsh**

```
export LLM_API_KEY="your-key-here"
```

The variable lasts for that terminal session only. A new terminal needs it set again.

Nothing in this repository reads a `.env` file. `.env.example` exists to document the variable name, not to be loaded. This is deliberate: the key never touches disk.

If the variable is not set, the run stops immediately with an error naming `LLM_API_KEY` and exits non-zero.

## Run everything

```
npm run all
```

This runs the baseline, then the agent, then the evaluation, in that order, and writes the final comparison. There are no manual steps in between and nothing to paste between stages.

## Run the stages separately

```
npm run baseline
npm run agent
npm run eval
```

The baseline and the agent are independent. The evaluation reads the output of both, so run it last.

Both stages import the same `lib/llm.js`, so both use the same model, the same temperature and the same pacing. Changing the model changes it for both, which is what keeps the comparison fair. There is no way to run them against different models by accident.

Each stage prints one line per case as it goes: the case name, whether it hit the cache or the API, elapsed time, and the number of findings returned.

## What data is required

All of it is in the repository. Nothing is downloaded and no account beyond the API key is needed.

`cases/` holds ten folders. Each contains `contract.sol`, an unmodified Ethernaut contract, and `answer.md`, the expected finding with the public source it came from.

The baseline and the agent read `contract.sol` only. Neither reads `answer.md`. Only the evaluation stage reads the answers.

## Expected output

`results/baseline.json` and `results/agent.json`, each holding the model, temperature, max tokens, run timestamp, totals, and per case: the findings, the raw reply, elapsed seconds, token counts, and a status of `ok`, `parse_failed` or `api_failed`.

`results/comparison.md`, the scored table of baseline against agent.

`trajectories/`, one readable markdown file per case per stage, showing the full prompt sent and the full reply received.

A successful run exits 0 even if individual cases failed, because a failed case is a result rather than a crash. The run exits non-zero only if the key was missing or nothing could be written.

[FILL AFTER RUN: paste the final summary lines from a real run here, so a reader knows what success looks like on screen.]

## Versions

|                           |                                                      |
| ------------------------- | ---------------------------------------------------- |
| Node                      | [FILL: output of `node --version`]                   |
| npm                       | [FILL: output of `npm --version`]                    |
| Provider                  | Groq, OpenAI-compatible chat completions endpoint    |
| Model                     | [FILL: the exact `MODEL` constant from `lib/llm.js`] |
| Model verified working on | [FILL: date you ran it]                              |
| Temperature               | 0                                                    |
| Max output tokens         | [FILL]                                               |
| Dependencies              | none                                                 |

## Runtime and cost

[FILL AFTER RUN]

|                         | Baseline          | Agent             |
| ----------------------- | ----------------- | ----------------- |
| Wall clock for 10 cases | [FILL]            | [FILL]            |
| Total tokens            | [FILL]            | [FILL]            |
| Money cost              | $0.00 (free tier) | $0.00 (free tier) |

Runs are paced to stay inside the free tier, so most of the wall clock is deliberate waiting rather than inference. The per-case delay is set by `REQUEST_DELAY_MS` in `lib/llm.js` and can be lowered on a paid tier.

Money cost is zero on the free tier. Token counts are reported so the figure can be converted to cost on a paid tier.

## Troubleshooting

**HTTP 404 on every case.** The model ID has been retired. This is the most likely failure and it will eventually happen to you: provider model IDs go stale on the order of months, and published lists go stale faster than the models do.

Do not look it up. Ask your own key what it can reach:

**PowerShell**

```
(Invoke-RestMethod -Uri https://api.groq.com/openai/v1/models -Headers @{Authorization="Bearer $env:LLM_API_KEY"}).data.id
```

**bash**

```
curl -s -H "Authorization: Bearer $LLM_API_KEY" https://api.groq.com/openai/v1/models | grep '"id"'
```

Pick a general-purpose chat model from what comes back and put it in the `MODEL` constant in `lib/llm.js`. Ignore anything named `whisper` or `orpheus`, which are speech models, anything with `guard` or `safeguard`, which are safety classifiers, and anything named `compound`, which is an agentic wrapper and would stop the baseline from being a plain single call.

Changing `MODEL` invalidates the cache automatically, so no stale replies can be served after a switch.

**HTTP 429 on every case.** You are over the free-tier rate limit. The free tier caps requests per minute and, more restrictively, tokens per minute. Raise `REQUEST_DELAY_MS` in `lib/llm.js`.

**HTTP 400 on every case.** A request field is being rejected, usually because the model does not accept one of the sampling parameters. The error body names the field.

**An error naming `LLM_API_KEY`.** The variable is not set in this terminal. See "Get an API key" above.

**A run stopped partway.** Rerun the same command. Completed cases are served from `.cache/` and only the outstanding ones call the API.

## Reproducing the result exactly

Temperature is pinned to 0 and the model is pinned in `lib/llm.js`, so runs should be close to identical. They will not be bit-identical: these models are not fully deterministic even at temperature 0, and the provider may serve a different build of the same model ID over time.

The evaluation was run twice for this reason, and both scores are reported in the README rather than only the better one.

To reproduce the headline number, run `npm run all` and compare `results/comparison.md` against the table in the README.
