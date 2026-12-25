---
"ugas-benchmark": patch
---

The run proxy counts requests in a bounded tally while the agent runs, so many requests cannot grow the runner's memory. The address check also refuses the rest of the IPv6 special-purpose ranges (AMT, AS112, anycast, drone remote ID, dummy prefix and the whole `2001::/23` block), and the recorded contact list never exceeds its cap when both verdicts overflow.
