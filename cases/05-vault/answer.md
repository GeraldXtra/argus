Bug: Sensitive data stored in a private state variable
Line: 6
Severity: High
Why: password is declared private on line 6, but private only prevents other contracts from reading it through Solidity. All contract storage is publicly readable on chain, so anyone can fetch the value from storage slot 1 with an RPC call and pass it to unlock on line 13.
Source: https://github.com/juancito-dev/the-ethernaut-solutions#08---vault
