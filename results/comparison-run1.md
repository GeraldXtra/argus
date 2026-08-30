# Argus — baseline against agent

Scored offline from the stage results already on disk. No API calls were made, and no case was rerun. 10 cases, one point each.

Scoring: 1.0 when a finding matches the expected class and the expected line, 0.5 when it matches the class but not the line, 0 otherwise. The single best match counts, so two findings naming the same class score once. False alarms are findings that did not match the expected class; they are counted and reported beside the score, never subtracted from it.

## Baseline

model `openai/gpt-oss-120b` · run 2026-08-29T18:46:38.500Z · source `results/baseline.json`

| Case | Expected bug | Expected line | Score | False alarms | Matched finding | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 01-reentrance | Reentrancy | 21 | 0.5 | 2 | Reentrancy (state update after external call) (line 20) | ok |
| 02-denial | Denial of service through unbounded gas forwarding | 19 | 0.5 | 3 | Use of `transfer` (2300 gas stipend) can cause denial‑of‑service if `owner` is a contract (line 20) | ok |
| 03-king | Denial of service through a reverting recipient | 17 | 1 | 1 | Denial of Service via .transfer to previous king (king may be a contract that reverts or consumes >2300 gas) (line 17) | ok |
| 04-force | None | n/a | 1 | 0 | — | ok |
| 05-vault | Sensitive data stored in a private state variable | 6 | 0.5 | 1 | Password stored in contract storage (private does not hide data) (line 10) | ok |
| 06-telephone | Authorization based on tx.origin | 12 | 1 | 0 | Authorization via tx.origin (phishing attack) (line 12) | ok |
| 07-delegation | Unrestricted delegatecall with caller controlled data | 26 | 1 | 0 | Unrestricted delegatecall in fallback allowing arbitrary function execution (line 26) | ok |
| 08-coinflip | Predictable randomness from on-chain block data | 14 | 1 | 1 | Predictable randomness using blockhash (line 14) | ok |
| 09-fallout | Unprotected public function assigns ownership, contract has no constructor | 13 | 1 | 2 | Incorrect constructor name (uninitialized owner) (line 13) | ok |
| 10-fallback | Ownership transfer in the receive function bypasses the intended access control | 36 | 1 | 0 | Ownership takeover via receive fallback (line 36) | ok |

**Total: 8.5 / 10** · false alarms: 10

Why each case scored what it did, for the ones that were not a clean 1.0:

- `01-reentrance` — 0.5 — "Reentrancy (state update after external call)" matched the expected class but gave 20 rather than the expected line 21
- `02-denial` — 0.5 — "Use of `transfer` (2300 gas stipend) can cause denial‑of‑service if `owner` is a contract" matched the expected class but gave 20 rather than the expected line 19
- `05-vault` — 0.5 — "Password stored in contract storage (private does not hide data)" matched the expected class but gave 10 rather than the expected line 6

## Agent

model `openai/gpt-oss-120b` · run 2026-08-30T04:19:49.358Z · source `results/agent.json`

| Case | Expected bug | Expected line | Score | False alarms | Matched finding | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 01-reentrance | Reentrancy | 21 | 1 | 3 | Reentrancy (line 21) | ok |
| 02-denial | Denial of service through unbounded gas forwarding | 19 | 0.5 | 3 | Use of `transfer` (fixed 2300 gas stipend) can cause denial of service if owner is a contract (line 20) | ok |
| 03-king | Denial of service through a reverting recipient | 17 | 1 | 1 | Denial of Service via transfer to non‑payable or malicious contract (line 17) | ok |
| 04-force | None | n/a | 1 | 0 | — | ok |
| 05-vault | Sensitive data stored in a private state variable | 6 | 1 | 1 | Password stored on-chain (private does not hide data) (line 6) | ok |
| 06-telephone | Authorization based on tx.origin | 12 | 1 | 0 | Authorization using tx.origin (phishing vulnerability) (line 12) | ok |
| 07-delegation | Unrestricted delegatecall with caller controlled data | 26 | 1 | 0 | Delegatecall storage collision (owner variable at same slot) enables owner takeover (line 26) | ok |
| 08-coinflip | Predictable randomness from on-chain block data | 14 | 1 | 0 | Predictable randomness (using blockhash for outcome) (line 14) | ok |
| 09-fallout | Unprotected public function assigns ownership, contract has no constructor | 13 | 1 | 1 | Incorrect constructor name allowing anyone to become owner (line 13) | ok |
| 10-fallback | Ownership transfer in the receive function bypasses the intended access control | 36 | 1 | 1 | Ownership takeover via receive fallback (line 36) | ok |

**Total: 9.5 / 10** · false alarms: 10

Why each case scored what it did, for the ones that were not a clean 1.0:

- `02-denial` — 0.5 — "Use of `transfer` (fixed 2300 gas stipend) can cause denial of service if owner is a contract" matched the expected class but gave 20 rather than the expected line 19

## Summary

| Stage | Score | False alarms |
| --- | --- | --- |
| Baseline | 8.5 / 10 | 10 |
| Agent | 9.5 / 10 | 10 |
| Change | +1 | 0 |

