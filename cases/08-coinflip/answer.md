Bug: Predictable randomness from on-chain block data
Line: 14
Severity: High
Why: the coin flip is derived on line 14 from blockhash of the previous block, which is public and identical for every transaction in the current block. An attacker computes the same value using the same FACTOR division from line 21, determines the result before calling, and only submits a guess it already knows is correct.
Source: https://github.com/juancito-dev/the-ethernaut-solutions#03---coinflip
