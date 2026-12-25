---
"ugas-benchmark": patch
---

The YAML limits now hold before any recursive step: nesting is bounded on the lexer's tokens before the parser closes deep block collections by recursion, and alias cycles, merge keys included, and resolved nesting are checked on the composed nodes before conversion. A stack overflow that still reaches the reader fails the files stage with the fixed `yaml-reader-overflow`, and the runner's schema version scan follows the same order.
