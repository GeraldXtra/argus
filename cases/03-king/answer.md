Bug: Denial of service through a reverting recipient
Line: 17
Severity: High
Why: receive() pays the previous king on line 17 using transfer, which reverts if the recipient rejects the ether. An attacker claims the throne from a contract with no receive or fallback function, so every later attempt to become king reverts at line 17 and the throne is locked permanently.
Source: https://github.com/juancito-dev/the-ethernaut-solutions#09---king
