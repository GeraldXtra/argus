Bug: Reentrancy
Line: 21
Severity: High
Why: withdraw() sends ether on line 21 using msg.sender.call, which hands control to the caller, and only reduces the balance afterwards on line 25. A malicious contract can call withdraw again from its receive function while its balance still reads full, and repeat until the contract is drained.
Source: https://github.com/juancito-dev/the-ethernaut-solutions#10---re-entrancy
