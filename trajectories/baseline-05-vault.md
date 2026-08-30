# baseline — 05-vault

- model: `openai/gpt-oss-120b`
- temperature: 0
- max output tokens: 4096
- source: api
- status: ok
- elapsed: 9.55 s
- prompt tokens: 203
- output tokens: 477
- findings: 3

## Prompt sent

````text
Review this Solidity contract for security vulnerabilities. For each one, give the vulnerability name, the line number, and the severity. Reply as a JSON array of objects with keys: bug, line, severity. If there are no vulnerabilities, reply with an empty array.

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

contract Vault {
    bool public locked;
    bytes32 private password;

    constructor(bytes32 _password) {
        locked = true;
        password = _password;
    }

    function unlock(bytes32 _password) public {
        if (password == _password) {
            locked = false;
        }
    }
}

````

## Reply received

````text
[
  {
    "bug": "Password stored on-chain (private does not hide data)",
    "line": 6,
    "severity": "High"
  },
  {
    "bug": "Password passed as clear‑text function argument (exposed in transaction calldata, vulnerable to front‑running)",
    "line": 13,
    "severity": "Medium"
  },
  {
    "bug": "Missing access control on unlock function (anyone can call it)",
    "line": 13,
    "severity": "Medium"
  }
]
````
