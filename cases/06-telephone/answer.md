Bug: Authorization based on tx.origin
Line: 12
Severity: High
Why: changeOwner uses the relationship between tx.origin and msg.sender on line 12 as its only access control. An attacker deploys a contract that calls changeOwner, which makes the two differ, the condition passes, and ownership transfers on line 13. There is no check on who the caller actually is.
Source: https://github.com/juancito-dev/the-ethernaut-solutions#04---telephone
