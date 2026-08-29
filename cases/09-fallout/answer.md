Bug: Unprotected public function assigns ownership, contract has no constructor
Line: 13
Severity: High
Why: the comment on line 12 marks line 13 as the constructor, but Fal1out is spelled with the digit one, and under pragma ^0.6.0 there is no name-matching constructor convention anyway. The contract has no constructor and Fal1out is an ordinary public payable function with no access control. Anyone can call it to set themselves as owner on line 14, which unlocks collectAllocations on line 32.
Source: https://github.com/juancito-dev/the-ethernaut-solutions#02---fallout
