---
'ugas': patch
---

[Fixed] Pre-chunked spec sections no longer end with the heading of the following Part. Seven files under `sections/` (for example `03-architectural-overview.md`) closed with a stray `# Part II: Core Components` line, which also reached the RAG chunks built from them. A section now stops at the next Part heading, and `check_artifacts.py` fails on a Part heading inside a section file.
