# Argus — baseline against agent

Scored offline from the stage results already on disk. No API calls were made, and no case was rerun. 10 cases, one point each.

Scoring: 1.0 when a finding matches the expected class and the expected line, 0.5 when it matches the class but not the line, 0 otherwise. The single best match counts, so two findings naming the same class score once. False alarms are findings that did not match the expected class; they are counted and reported beside the score, never subtracted from it.

## Baseline

model `openai/gpt-oss-120b` · run 2026-08-30T07:25:13.192Z · source `results/baseline.json`

| Case | Expected bug | Expected line | Score | False alarms | Matched finding | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 01-reentrance | Reentrancy | 21 | 1 | 2 | Reentrancy (line 21) | ok |
| 02-denial | Denial of service through unbounded gas forwarding | 19 | 0.5 | 3 | Use of `transfer` for owner payout can cause denial‑of‑service if owner is a contract (line 20) | ok |
| 03-king | Denial of service through a reverting recipient | 17 | 1 | 2 | Denial of Service via transfer to non‑payable or malicious contract (line 17) | ok |
| 04-force | None | n/a | 1 | 0 | — | ok |
| 05-vault | Sensitive data stored in a private state variable | 6 | 1 | 1 | Password stored on-chain (private does not hide data) (line 6) | ok |
| 06-telephone | Authorization based on tx.origin | 12 | 1 | 0 | Authorization using tx.origin (phishing vulnerability) (line 12) | ok |
| 07-delegation | Unrestricted delegatecall with caller controlled data | 26 | 0.5 | 0 | Unrestricted delegatecall allowing arbitrary function execution in the context of Delegation (line 25) | ok |
| 08-coinflip | Predictable randomness from on-chain block data | 14 | 1 | 1 | Predictable randomness using blockhash (line 14) | ok |
| 09-fallout | Unprotected public function assigns ownership, contract has no constructor | 13 | 1 | 2 | Incorrect constructor name allowing anyone to become owner (line 13) | ok |
| 10-fallback | Ownership transfer in the receive function bypasses the intended access control | 36 | 1 | 0 | Ownership hijack via receive fallback – any address with a non‑zero contribution can become the contract owner by sending a plain transaction with ether (line 36) | ok |

**Total: 9 / 10** · false alarms: 11

Why each case scored what it did, for the ones that were not a clean 1.0:

- `02-denial` — 0.5 — "Use of `transfer` for owner payout can cause denial‑of‑service if owner is a contract" matched the expected class but gave 20 rather than the expected line 19
- `07-delegation` — 0.5 — "Unrestricted delegatecall allowing arbitrary function execution in the context of Delegation" matched the expected class but gave 25 rather than the expected line 26

## Agent

model `openai/gpt-oss-120b` · run 2026-08-30T07:31:40.967Z · source `results/agent.json`

| Case | Expected bug | Expected line | Score | False alarms | Matched finding | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 01-reentrance | Reentrancy | 21 | 1 | 2 | Reentrancy vulnerability (external call before state update) (line 21) | ok |
| 02-denial | Denial of service through unbounded gas forwarding | 19 | 0.5 | 3 | Potential denial‑of‑service via transfer to owner (2300‑gas stipend may cause revert) (line 20) | ok |
| 03-king | Denial of service through a reverting recipient | 17 | 1 | 0 | Denial of Service via malicious previous king (transfer before state update) (line 17) | ok |
| 04-force | None | n/a | 1 | 0 | — | ok |
| 05-vault | Sensitive data stored in a private state variable | 6 | 1 | 0 | Password stored on-chain (private does not hide data) (line 6) | ok |
| 06-telephone | Authorization based on tx.origin | 12 | 1 | 0 | Authorization using tx.origin (phishing vulnerability) (line 12) | ok |
| 07-delegation | Unrestricted delegatecall with caller controlled data | 26 | 1 | 1 | Unrestricted delegatecall allowing arbitrary function execution (line 26) | ok |
| 08-coinflip | Predictable randomness from on-chain block data | 14 | 1 | 0 | Predictable randomness (using blockhash for outcome) (line 14) | ok |
| 09-fallout | Unprotected public function assigns ownership, contract has no constructor | 13 | 1 | 2 | Incorrect constructor name (owner can be taken over) (line 13) | ok |
| 10-fallback | Ownership transfer in the receive function bypasses the intended access control | 36 | 1 | 0 | Ownership takeover via receive fallback (line 36) | ok |

**Total: 9.5 / 10** · false alarms: 8

Why each case scored what it did, for the ones that were not a clean 1.0:

- `02-denial` — 0.5 — "Potential denial‑of‑service via transfer to owner (2300‑gas stipend may cause revert)" matched the expected class but gave 20 rather than the expected line 19

## Summary

| Stage | Score | False alarms |
| --- | --- | --- |
| Baseline | 9 / 10 | 11 |
| Agent | 9.5 / 10 | 8 |
| Change | +0.5 | -3 |

