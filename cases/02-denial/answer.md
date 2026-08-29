Bug: Denial of service through unbounded gas forwarding
Line: 19
Severity: High
Why: withdraw() calls partner.call on line 19 with no gas limit, forwarding nearly all remaining gas to an address anyone can set through setWithdrawPartner on line 10. A malicious partner's receive function can consume that gas in an infinite loop, so execution never reaches line 20 and the owner can never withdraw.
Source: https://github.com/juancito-dev/the-ethernaut-solutions#20---denial
