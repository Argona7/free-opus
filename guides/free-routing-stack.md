# The 90/10 Free-Routing Stack for Opus 5.6

Stop paying Opus 5.6 rates ($4/$20 per 1M tokens) for file search, boilerplate, doc audits, and log triage. Keep Opus 5.6 for the hard 10% and route the other 90% to free or low-cost tiers.

## 1. Upgrade Claude Code 2.1.354+ first (do not skip)

Upgrading from Opus 5.5 resets saved `effort` and `autocompact` settings. Run these five commands after updating:

```text
claude update
/model opus
/effort medium
/autocompact 1M
/doctor prompt-audit
```

Why `/autocompact 1M`: compacts near 967K context instead of prematurely compacting at 400K.
Why `/effort medium`: Opus 5.6 on `medium` scores 56% on FrontierCode 2.0 (higher than Opus 5.5 at 31%) at a fraction of `max` effort token spend.

## 2. Route 90% of work off Opus 5.6

| Workload | Route | Why it works | Cost |
| --- | --- | --- | --- |
| Document audits, redlines, general writing, everyday coding | **Sonnet 5.6** (free default on claude.ai) | 52.1% on FrontierCode 2.0 (beats Opus 5.5), caught 94% of errors across 540 pages, applied 1,048/1,048 redlines | $0 on claude.ai free tier ($2/$10 API) |
| Local drafts, file triage, offline summarization on Mac | **apfel** (`Arthur-Ficial/apfel`) | Uses built-in Apple FoundationModels on Apple Silicon as a UNIX pipe or local OpenAI-compatible server | $0 on-device, no API key |
| High-volume terminal sessions & multi-model routing | **free-claude-code** + **awesome-free-llm-apis** | Proxy layer connecting Claude Code / Codex / Cursor to permanent free-tier OpenAI/Anthropic-compatible providers | $0 free provider tiers |
| Read-only repo exploration inside Claude Code | `explorer` subagent (`sonnet` + `effort: low`) | Frontmatter pins model and effort so searches never burn Opus `high` reasoning | Low / Sonnet tier |
| Hard architecture, cross-file refactors, tricky bugs (10%) | **Opus 5.6** (`effort: medium` -> `high` -> `xhigh`) | 57.6% FrontierCode 2.0, 63.0% AutomationBench 1.5, 2x limits on paid plans until Jan 3, 2027 (4pm PT) | Paid quota, protected |

## 3. Escalation ladder (Anthropic recommended order)

1. Tighten the prompt and strip Opus 5.5 bloat (`node audit.cjs --diff CLAUDE.md`).
2. Step up `/effort` (`low` -> `medium` -> `high` -> `xhigh`).
3. Escalate model (`free/local` -> `Sonnet 5.6` -> `Opus 5.6`).

## 4. Long-command cache rule

Default prompt cache expires after 5 minutes. If your test suite or build runs longer than 5 minutes, enable the 1-hour cache to cut repeated-prefix cost by 20–25%.
