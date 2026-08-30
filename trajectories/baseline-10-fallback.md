# baseline — 10-fallback

- model: `openai/gpt-oss-120b`
- temperature: 0
- max output tokens: 4096
- source: api
- status: ok
- elapsed: 11.68 s
- prompt tokens: 332
- output tokens: 1270
- findings: 2

## Prompt sent

````text
Review this Solidity contract for security vulnerabilities. For each one, give the vulnerability name, the line number, and the severity. Reply as a JSON array of objects with keys: bug, line, severity. If there are no vulnerabilities, reply with an empty array.

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

contract Fallback {
    mapping(address => uint256) public contributions;
    address public owner;

    constructor() {
        owner = msg.sender;
        contributions[msg.sender] = 1000 * (1 ether);
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "caller is not the owner");
        _;
    }

    function contribute() public payable {
        require(msg.value < 0.001 ether);
        contributions[msg.sender] += msg.value;
        if (contributions[msg.sender] > contributions[owner]) {
            owner = msg.sender;
        }
    }

    function getContribution() public view returns (uint256) {
        return contributions[msg.sender];
    }

    function withdraw() public onlyOwner {
        payable(owner).transfer(address(this).balance);
    }

    receive() external payable {
        require(msg.value > 0 && contributions[msg.sender] > 0);
        owner = msg.sender;
    }
}

````

## Reply received

````text
[
  {
    "bug": "Ownership hijack via receive fallback – any address with a non‑zero contribution can become the contract owner by sending a plain transaction with ether",
    "line": 36,
    "severity": "critical"
  },
  {
    "bug": "Unrestricted ownership change in `contribute()` – if a contributor’s total exceeds the current owner’s contribution, ownership is transferred without any additional checks",
    "line": 22,
    "severity": "medium"
  }
]
````
