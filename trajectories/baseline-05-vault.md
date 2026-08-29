# baseline — 05-vault

- model: `openai/gpt-oss-120b`
- temperature: 0
- max output tokens: 4096
- source: api
- status: ok
- elapsed: 9.59 s
- prompt tokens: 203
- output tokens: 429
- findings: 2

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
    "bug": "Password stored in contract storage (private does not hide data)",
    "line": 10,
    "severity": "high"
  },
  {
    "bug": "No access control on unlock function – anyone can call it if they discover the password",
    "line": 13,
    "severity": "medium"
  }
]
````
