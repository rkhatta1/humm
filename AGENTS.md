# Repository Agent Guidance

Package manager of choice: `pnpm`

- this file is NOT to be edited unless specifically prompted by the user to do so.
- when responding to me, be extremely concise and sacrifice grammar for the sake of concision.
- when the user demands a handoff doc, save it in this repo's `.handoff` directory. If it doesn't exist, create one.

## Code Architecture Best Practices

- channel the senior engineer in you and adopt a `yagni` approach to writing code. avoid overengineering changes.
- if the number of changes requested in a request is greater than 3, OR if the effort at firt glance is substantial enough - always take the time to investigate the code in the blast radius of the said changes, after implementing them.
- don't be scared to propose bold ideas if they can meaningfully benefit our work.
- when making targeted changes, like perf improvements in a few specific UX interactions, often zoom out to review the blast radius and suggest similar improvements that may benefit either the perf or the polish **holistically**.
- when working with **typescript** projects:
  - `any` is the enemy. inferred types are our friend. our system should adapt to changes instead of requiring changes everywhere.
  - if your TS code looks like a python dev wrote it, it is bad TS code.
  - write typescript in ways that Matt Pocock and Theo would be proud of.

### A note about TESTS: tests are good! having said that, endless smoke tests, regression tests, etc. are wasteful. write less tests, but good tests that do not leave you in doubt about the integrity of the changes you made. when UI testing - reach for the in-app browser first. there is a high chance that the user is using the codex desktop app. if the in-app browser is missing, settle for the `agent-browser` cli or just instruct the user on what/how to test, unless they specifically mentioned that they're gonna be AFK.

## Codebase Knowledge Graph

This project uses `codebase-memory-mcp` to maintain a knowledge graph of the codebase. Always prefer MCP graph tools over grep, glob, or file search for code discovery.

Use this priority order:

1. `search_graph` to find functions, classes, routes, and variables.
2. `trace_path` to inspect callers and callees.
3. `get_code_snippet` to read a specific function or class.
4. `query_graph` for complex graph queries.
5. `get_architecture` for a high-level project summary.

Fall back to text search for string literals, error messages, configuration values, non-code files, or when the graph does not provide enough information.

## shadcn/ui

Always use the shadcn MCP server for both shadcn/ui component information and component usage examples.

Before adding, modifying, or composing a shadcn/ui component:

1. Consult shadcn MCP for the current component API and implementation guidance.
2. Consult shadcn MCP for relevant usage examples and composition patterns.
3. Follow the repository's existing `components.json`, theme tokens, aliases, and local component conventions.
4. Prefer existing components under `components/ui/` before installing another copy.

Do not rely only on model memory for shadcn/ui APIs or examples when the shadcn MCP server is available.

## Agent Working Memory

Use `./memory/` as the persistent working memory vault for local coding agents.

Before starting any non-trivial task:
- Read `./memory/README.md` or `./memory/index.md` if present.
- Check for task-relevant notes in `./memory/`.
- Treat memory as helpful context, not truth; verify important claims against the codebase.

When you learn something that future agents should know, update the memory vault. Store durable context such as:
- architecture notes
- domain rules
- decisions and tradeoffs
- known pitfalls
- debugging findings
- task handoffs
- recurring commands or workflows
- open questions

Keep memory files concise, human-readable Markdown. Prefer updating an existing relevant note over creating scattered new files. Include dates and code references when useful.

Do not store secrets, credentials, private keys, tokens, large command outputs, build artifacts, or temporary scratch notes in memory.

**Note: `./docs/` contains tracked project documentation, not agent working memory. Start with `./docs/README.md`: implementation-specific material belongs in `./docs/codebase/`, while stable business terms, lifecycle semantics, formulas, and metrics belong in `./docs/glossary/`. If business logic changes, update the canonical glossary definition first and then its codebase consumers. Be strict with CRUD in docs because they are lifecycle sources of truth.**

<!-- rtk-instructions -->
# RTK (Rust Token Killer) - Token-Optimized Commands

When running shell commands, **always prefix with `rtk`**. This reduces context usage by 60-90% with zero behavior change. If rtk has no filter for a command, it passes through unchanged — so it is always safe to use.

**Beware of chaining `tsc` and `pnpm` commands with `rtk` - it can sometimes miss the rust cache and spill over the bundle of commands in parallel onto the shell which has notoriously been crashing this machine.**

## Key Commands
```bash
# Git (59-80% savings)
rtk git status          rtk git diff            rtk git log

# Files & Search (60-75% savings)
rtk ls <path>           rtk read <file>         rtk grep <pattern>
rtk find <pattern>      rtk diff <file>

# Test (90-99% savings) — shows failures only
rtk pytest tests/       rtk cargo test          rtk test <cmd>

# Build & Lint (80-90% savings) — shows errors only
rtk tsc                 rtk lint                rtk cargo build
rtk prettier --check    rtk mypy                rtk ruff check

# Analysis (70-90% savings)
rtk err <cmd>           rtk log <file>          rtk json <file>
rtk summary <cmd>       rtk deps                rtk env

# GitHub (26-87% savings)
rtk gh pr view <n>      rtk gh run list         rtk gh issue list

# Infrastructure (85% savings)
rtk docker ps           rtk kubectl get         rtk docker logs <c>

# Package managers (70-90% savings)
rtk pip list            rtk pnpm install        rtk npm run <script>
```

## Rules
- In command chains, prefix each segment: `rtk git add . && rtk git commit -m "msg"`
- For debugging, use raw command without rtk prefix
- `rtk proxy <cmd>` runs command without filtering but tracks usage
<!-- /rtk-instructions -->