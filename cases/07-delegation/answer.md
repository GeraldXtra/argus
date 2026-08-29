Bug: Unrestricted delegatecall with caller controlled data
Line: 26
Severity: High
Why: the fallback on line 25 forwards msg.data straight into a delegatecall on line 26, which executes the Delegate code against Delegation's own storage. Anyone can send the function selector for pwn and trigger line 12, writing msg.sender into storage slot 0, which is Delegation's owner. There is no selector allowlist and no access control.
Source: https://github.com/juancito-dev/the-ethernaut-solutions#06---delegation
