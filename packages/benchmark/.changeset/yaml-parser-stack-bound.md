---
"ugas-benchmark": patch
---

The first YAML nesting bound is now the `yaml` parser's own stack height, checked after every token, instead of a count on the lexer's tokens that values like `---` and empty keys (`a: : :`) could get past. It keeps the parser's recursion within a fixed depth and never refuses a file within 64 levels.
