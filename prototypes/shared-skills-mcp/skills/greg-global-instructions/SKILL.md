---
name: greg-global-instructions
description: Greg's shared global working instructions, served once from a local MCP server so every project reads the same copy.
---

This is a sample stand-in for Greg's shared global instructions. The real
file lives outside the repo and is supplied at runtime with
`SHARED_INSTRUCTIONS_FILE`; nothing private is committed here.

- Prefer small, reversible changes behind a flag.
- Read the surrounding code before editing it.
- Never touch credentials or another project's live configuration.
- State what was verified, and how, before calling work done.
- Commit working steps as you go, not one large drop at the end.

When this text changes, both consuming projects see the change on the next
request. There is no per-project copy to drift.
