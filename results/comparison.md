# Argus — baseline against agent

Scored offline from the stage results already on disk. No API calls were made, and no case was rerun. 10 cases, one point each.

Scoring: 1.0 when a finding matches the expected class and the expected line, 0.5 when it matches the class but not the line, 0 otherwise. The single best match counts, so two findings naming the same class score once. False alarms are findings that did not match the expected class; they are counted and reported beside the score, never subtracted from it.

## Baseline

model `openai/gpt-oss-120b` · run 2026-08-30T19:27:15.562Z · source `results/baseline.json`

| Case | Expected bug | Expected line | Score | False alarms | Matched finding | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 01-reentrance | Reentrancy | 21 | 1 | 1 | Reentrancy – external call is made before the user's balance is updated (line 21) | ok |
| 02-denial | Denial of service through unbounded gas forwarding | 19 | 1 | 3 | Potential denial‑of‑service via partner fallback consuming all gas (line 19) | ok |
| 03-king | Denial of service through a reverting recipient | 17 | 1 | 1 | Denial of Service via .transfer to contracts with expensive fallback (line 17) | ok |
| 04-force | None | n/a | 1 | 0 | — | ok |
| 05-vault | Sensitive data stored in a private state variable | 6 | 1 | 1 | Password stored on-chain (private does not hide data) (line 6) | ok |
| 06-telephone | Authorization based on tx.origin | 12 | 1 | 2 | Authorization bypass using tx.origin (line 12) | ok |
| 07-delegation | Unrestricted delegatecall with caller controlled data | 26 | 1 | 0 | Unrestricted delegatecall allowing arbitrary function execution (line 26) | ok |
| 08-coinflip | Predictable randomness from on-chain block data | 14 | 1 | 0 | Predictable randomness using blockhash (miner can manipulate outcome) (line 14) | ok |
| 09-fallout | Unprotected public function assigns ownership, contract has no constructor | 13 | 1 | 1 | Incorrect constructor name (function Fal1out) – not recognized as constructor, allowing anyone to call it and become owner (line 13) | ok |
| 10-fallback | Ownership transfer in the receive function bypasses the intended access control | 36 | 0.5 | 0 | Ownership takeover via receive fallback (line 35) | ok |

**Total: 9.5 / 10** · false alarms: 9

Why each case scored what it did, for the ones that were not a clean 1.0:

- `10-fallback` — 0.5 — "Ownership takeover via receive fallback" matched the expected class but gave 35 rather than the expected line 36

## Agent

model `openai/gpt-oss-120b` · run 2026-08-30T19:33:52.595Z · source `results/agent.json`

| Case | Expected bug | Expected line | Score | False alarms | Matched finding | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 01-reentrance | Reentrancy | 21 | 1 | 2 | Reentrancy (external call before state update) (line 21) | ok |
| 02-denial | Denial of service through unbounded gas forwarding | 19 | 1 | 3 | Denial‑of‑service via unbounded gas forwarded to partner (call forwards all gas) (line 19) | ok |
| 03-king | Denial of service through a reverting recipient | 17 | 1 | 1 | Denial of Service via .transfer to king that may reject ether (line 17) | ok |
| 04-force | None | n/a | 1 | 0 | — | ok |
| 05-vault | Sensitive data stored in a private state variable | 6 | 1 | 1 | Password stored on-chain (private does not hide data) (line 6) | ok |
| 06-telephone | Authorization based on tx.origin | 12 | 1 | 2 | Authorization bypass using tx.origin (line 12) | ok |
| 07-delegation | Unrestricted delegatecall with caller controlled data | 26 | 1 | 0 | Unrestricted delegatecall allowing arbitrary function execution (line 26) | ok |
| 08-coinflip | Predictable randomness from on-chain block data | 14 | 1 | 0 | Predictable randomness using blockhash (line 14) | ok |
| 09-fallout | Unprotected public function assigns ownership, contract has no constructor | 13 | 1 | 2 | Missing constructor (function Fal1out is not a constructor) (line 13) | ok |
| 10-fallback | Ownership transfer in the receive function bypasses the intended access control | 36 | 1 | 0 | Ownership takeover via receive() – any address that has a non‑zero contribution can become the contract owner by sending a plain ether transfer (line 36) | ok |

**Total: 10 / 10** · false alarms: 11

## Summary

| Stage | Score | False alarms |
| --- | --- | --- |
| Baseline | 9.5 / 10 | 9 |
| Agent | 10 / 10 | 11 |
| Change | +0.5 | +2 |

