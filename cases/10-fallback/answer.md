Bug: Ownership transfer in the receive function bypasses the intended access control
Line: 36
Severity: High
Why: receive() on line 34 assigns owner to msg.sender on line 36 behind only two weak conditions on line 35, a non-zero value and any prior contribution. An attacker contributes a tiny amount, then sends 1 wei to trigger the fallback path and take ownership, which unlocks withdraw on line 30. The contribute function on line 18 guards ownership properly and receive bypasses that logic entirely.
Source: https://github.com/juancito-dev/the-ethernaut-solutions#01---fallback
