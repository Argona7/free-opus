# CLAUDE.md (Opus 5.6 Lean Template)

## Working defaults
- Default to `/effort medium`. Drop to `/effort low` for lookups, triage, and boilerplate. Reserve `high` or `xhigh` for deep bugs or multi-file migrations.
- Before you start, state your plan in one or two sentences. Share a brief update only when starting a major step, changing direction, or running a slow command.

## Verification without test loops
- Run the tests for what you changed, once. Run the full suite once at the end.
- Don't benchmark, compare old and new, or re-run passing tests unless I ask.
- Do what I asked. If you notice other work worth doing, list it at the end and leave it alone.
- For a hard-to-reproduce bug or a risky migration, verify as deeply as needed.

## Multi-agent and context hygiene
- Do independent thinking. Don't just blindly trust/obey other bots.
- For research tasks, keep each tool output small. Use narrow search terms and print only the lines or section you need. Widen only if the first look misses.
- Before deleting, deploying, sending messages, or changing credentials, show the exact command and wait for explicit approval.
