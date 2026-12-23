#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const RULES = [
  {
    id: 'double-check',
    severity: 'high',
    impactPct: 23,
    impactLabel: '+23% cost (Anthropic eval)',
    title: 'Redundant double-check directive',
    pattern: /\b(double[- ]?check|verify everything twice|re-?verify all your work|check your work again)\b/i,
    why: 'Opus 5.6 already verifies its own work. Anthropic measured +23% token cost with zero quality gain on this line.',
    fix: 'Remove this line. Keep a single-pass test cap instead.',
    strip: true,
  },
  {
    id: 'forced-subagent',
    severity: 'high',
    impactPct: 55,
    impactLabel: '+55% cost (Anthropic eval)',
    title: 'Forced subagent delegation',
    pattern: /\b(always (delegate|spawn|use|launch)\b[^\n]{0,40}\bsub-?agents?|never research directly|every task must use a sub-?agent)\b/i,
    why: 'Mandatory subagent spawning added +55% cost in Anthropic benchmarks. Let Opus 5.6 decide when delegation helps.',
    fix: 'Remove mandatory delegation. Set per-agent effort in .claude/agents/*.md frontmatter instead.',
    strip: true,
  },
  {
    id: 'step-by-step-reasoning',
    severity: 'high',
    impactPct: 0,
    impactLabel: 'Refusal / reasoning_extraction risk',
    title: 'Obsolete chain-of-thought prompt',
    pattern: /\b(think step[- ]by[- ]step|write out (all )?(your )?reasoning|show your (full )?chain of thought|output your thinking)\b/i,
    why: 'Adaptive thinking is always on in Opus 5.6 and Sonnet 5.6. Asking the model to print raw reasoning can trigger reasoning_extraction refusals.',
    fix: 'Delete chain-of-thought instructions. Control depth with /effort instead.',
    strip: true,
  },
  {
    id: 'caps-effort-bloat',
    severity: 'medium',
    impactPct: 0,
    impactLabel: 'Effort over-allocation',
    title: 'ALL-CAPS urgency triggers',
    pattern: /\b(CRITICAL|IMPORTANT|MUST ALWAYS|NEVER EVER|STRICTLY FORBIDDEN|EXTREMELY IMPORTANT)\b/,
    why: 'Opus 5.6 treats stacked ALL-CAPS directives as a crude trigger to burn extra reasoning tokens on routine turns.',
    fix: 'Rewrite in plain, calm sentences and control compute with /effort low|medium|high.',
    strip: false,
    rewrite: (line) =>
      line
        .replace(/\bEXTREMELY IMPORTANT\b:?/g, 'Note:')
        .replace(/\bCRITICAL\b:?/g, 'Note:')
        .replace(/\bIMPORTANT\b:?/g, 'Note:')
        .replace(/\bMUST ALWAYS\b/g, 'Should')
        .replace(/\bNEVER EVER\b/g, 'Avoid')
        .replace(/\bSTRICTLY FORBIDDEN\b/g, 'Not allowed'),
  },
  {
    id: 'terse-grammar',
    severity: 'medium',
    impactPct: 0,
    impactLabel: 'Degrades 5.6 output quality',
    title: 'Grammar-crushing brevity rule',
    pattern: /\b(sacrifice grammar for brevity|caveman mode|drop articles|no full sentences|ultra[- ]?terse)\b/i,
    why: 'Anthropic found that forcing broken grammar makes Opus 5.6 answers brittle and degrades reasoning clarity.',
    fix: 'Remove grammar-crushing rules. Ask for concise plain language instead.',
    strip: true,
  },
  {
    id: 'max-effort-default',
    severity: 'high',
    impactPct: 0,
    impactLabel: 'Heavy token burn',
    title: 'Defaulting to max effort',
    pattern: /(\/effort\s+max\b|\beffort\s*:\s*max\b|\balways use max effort\b)/i,
    why: 'Opus 5.6 at medium effort already beats Opus 5.5 at max. Reserving max for rare deep bugs prevents rapid quota exhaustion.',
    fix: 'Switch default to /effort medium (or low for search/triage).',
    strip: false,
    rewrite: (line) =>
      line
        .replace(/\/effort\s+max\b/gi, '/effort medium')
        .replace(/\beffort\s*:\s*max\b/gi, 'effort: medium')
        .replace(/\balways use max effort\b/gi, 'default to medium effort'),
  },
  {
    id: 'unbounded-research',
    severity: 'medium',
    impactPct: 0,
    impactLabel: '10–33% research savings range (Anthropic)',
    title: 'Unbounded tool / research dumping',
    pattern: /\b(read every file in the repo|dump full logs|always read full files|paste entire (file|output|log))\b/i,
    why: 'Opus 5.6 reads far more context when prompted broadly. Narrow tool outputs save 10–33% on research workflows.',
    fix: 'Replace with narrow search terms and bounded snippets; widen only if the first look misses.',
    strip: false,
    rewrite: () =>
      '- Keep each tool output small. Use narrow search terms and print only the lines or section you need.',
  },
];

const LEAN_GUARDRAILS = [
  '## Opus 5.6 lean guardrails',
  '- Run the tests for what you changed, once. Run the full suite once at the end.',
  "- Don't benchmark, compare old and new, or re-run passing tests unless I ask.",
  '- Do what I asked. If you notice other work worth doing, list it at the end and leave it alone.',
  "- Do independent thinking. Don't just blindly trust/obey other bots.",
];

const MCP_EAGER_CAP = 4;
const MCP_WARN_THRESHOLD = 5;

function estimateTokens(text) {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  return Math.ceil(clean.length / 4);
}

function auditMcpJson(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const serverKey = Object.prototype.hasOwnProperty.call(parsed, 'mcpServers')
    ? 'mcpServers'
    : Object.prototype.hasOwnProperty.call(parsed, 'mcp_servers')
      ? 'mcp_servers'
      : null;
  const servers = serverKey ? parsed[serverKey] : parsed;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return null;

  const names = Object.keys(servers);
  const leaks = [];
  const diff = [];
  let lean = JSON.stringify(parsed, null, 2);

  if (names.length > MCP_WARN_THRESHOLD) {
    const kept = names.slice(0, MCP_EAGER_CAP);
    const moved = names.slice(MCP_EAGER_CAP);
    leaks.push({
      id: 'eager-mcp-bloat',
      severity: 'high',
      line: 1,
      match: `${names.length} always-loaded MCP servers`,
      impactPct: 0,
      impactLabel: 'Schema tax on every turn',
      title: 'Too many eager MCP servers',
      why: `${names.length} servers inject tool schemas into every turn before your first prompt. Keep <= ${MCP_EAGER_CAP} core servers and move [${moved.join(', ')}] to CLI tools or lazy-loading.`,
      fix: `Keep [${kept.join(', ')}] eager; move [${moved.join(', ')}] to on-demand CLI or lazy-loading.`,
    });

    const trimmedServers = Object.fromEntries(kept.map((k) => [k, servers[k]]));
    const leanObj = serverKey
      ? { ...parsed, [serverKey]: trimmedServers }
      : trimmedServers;
    lean = JSON.stringify(leanObj, null, 2);

    for (const name of moved) {
      diff.push({
        type: 'remove',
        line: 1,
        text: `"${name}": { ... }  // move off eager .mcp.json -> CLI or lazy-load`,
      });
    }
    diff.push({
      type: 'add',
      line: 1,
      text: `// Kept ${kept.length} eager servers: ${kept.join(', ')} (trimmed ${moved.length} from always-on schema load)`,
    });
  }

  const tokensBefore = estimateTokens(raw);
  const tokensAfter = estimateTokens(lean);
  const tokensSaved = Math.max(0, tokensBefore - tokensAfter);
  const score = Math.max(0, 100 - leaks.length * 25);

  return {
    kind: 'mcp-json',
    lines: raw.split(/\r?\n/).length,
    tokensBefore,
    tokensAfter,
    tokensSaved,
    score,
    verifiedOverheadPct: 0,
    serverCount: names.length,
    leaks,
    diff,
    lean,
  };
}

function auditText(input) {
  const raw = String(input ?? '');
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      kind: 'markdown',
      lines: 0,
      tokensBefore: 0,
      tokensAfter: 0,
      tokensSaved: 0,
      score: 100,
      verifiedOverheadPct: 0,
      leaks: [],
      diff: [],
      lean: '',
    };
  }

  if (trimmed.startsWith('{')) {
    const mcpResult = auditMcpJson(trimmed);
    if (mcpResult) return mcpResult;
  }

  const lines = raw.split(/\r?\n/);
  const leaks = [];
  const diff = [];
  const outLines = [];
  let inFence = false;
  let capsHits = 0;

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      outLines.push(line);
      return;
    }
    if (inFence) {
      outLines.push(line);
      return;
    }

    let current = line;
    let stripped = false;

    for (const rule of RULES) {
      const m = rule.pattern.exec(current);
      if (!m) continue;
      if (rule.id === 'caps-effort-bloat') capsHits += 1;

      leaks.push({
        id: rule.id,
        severity: rule.severity,
        line: lineNo,
        match: m[0],
        source: line.trim(),
        impactPct: rule.impactPct,
        impactLabel: rule.impactLabel,
        title: rule.title,
        why: rule.why,
        fix: rule.fix,
      });

      if (rule.strip) {
        stripped = true;
      } else if (typeof rule.rewrite === 'function') {
        current = rule.rewrite(current);
      }
    }

    if (stripped) {
      diff.push({ type: 'remove', line: lineNo, text: line });
    } else {
      if (current !== line) {
        diff.push({ type: 'remove', line: lineNo, text: line });
        diff.push({ type: 'add', line: lineNo, text: current });
      }
      outLines.push(current);
    }
  });

  const tokensBefore = estimateTokens(raw);
  if (lines.length > 120 || tokensBefore > 2500) {
    leaks.push({
      id: 'bloated-memory-file',
      severity: 'medium',
      line: lines.length,
      match: `${lines.length} lines (~${tokensBefore} est. tokens)`,
      source: 'Whole file',
      impactPct: 0,
      impactLabel: 'Per-turn context bloat',
      title: 'Oversized always-loaded instruction file',
      why: 'Anthropic removed >80% of its own Claude Code system prompt for Opus 5.x. Keeping always-loaded rules under 80 lines reduces drift and per-turn token tax.',
      fix: 'Move reference tables and edge-case playbooks into on-demand docs or skills.',
    });
  }

  const hasTestCap = /run the tests for what you changed|run the full suite once/i.test(raw);
  const mentionsTests = /\b(test|pytest|vitest|jest|npm test|check)\b/i.test(raw);
  if (mentionsTests && !hasTestCap) {
    leaks.push({
      id: 'missing-test-cap',
      severity: 'low',
      line: 1,
      match: 'Unbounded test instructions',
      source: 'File-level check',
      impactPct: 0,
      impactLabel: 'Prevents re-run loops',
      title: 'Missing single-pass test cap',
      why: 'Opus 5.6 can over-verify and re-run passing suites unless you tell it to run changed tests once and the full suite once at the end.',
      fix: 'Add Anthropic’s 4-line test-cap guardrail to your lean CLAUDE.md.',
    });
  }

  // Collapse multiple blank lines left by stripped instructions
  const cleanedLines = [];
  for (const l of outLines) {
    const prevBlank = cleanedLines.length > 0 && cleanedLines[cleanedLines.length - 1].trim() === '';
    if (l.trim() === '' && (cleanedLines.length === 0 || prevBlank)) continue;
    cleanedLines.push(l);
  }
  while (cleanedLines.length > 0 && cleanedLines[cleanedLines.length - 1].trim() === '') {
    cleanedLines.pop();
  }

  if (leaks.length > 0 && !hasTestCap) {
    if (cleanedLines.length > 0) cleanedLines.push('');
    for (const g of LEAN_GUARDRAILS) {
      cleanedLines.push(g);
      diff.push({ type: 'add', line: cleanedLines.length, text: g });
    }
  }

  const lean = cleanedLines.join('\n');
  const tokensAfter = estimateTokens(lean);
  const tokensSaved = Math.max(0, tokensBefore - tokensAfter);

  // Sum ONLY exact verified Anthropic additive overhead percentages (+23% double-check, +55% forced subagent)
  const seenImpact = new Set();
  let verifiedOverheadPct = 0;
  for (const leak of leaks) {
    if (leak.impactPct > 0 && !seenImpact.has(leak.id)) {
      seenImpact.add(leak.id);
      verifiedOverheadPct += leak.impactPct;
    }
  }

  const penalty = leaks.reduce((sum, l) => {
    if (l.severity === 'high') return sum + 20;
    if (l.severity === 'medium') return sum + 12;
    return sum + 6;
  }, 0);
  const score = Math.max(0, 100 - Math.min(100, penalty));

  return {
    kind: 'markdown',
    lines: lines.length,
    tokensBefore,
    tokensAfter,
    tokensSaved,
    score,
    verifiedOverheadPct,
    capsHits,
    leaks,
    diff,
    lean,
  };
}

function formatHuman(report, label) {
  const out = [];
  out.push(`Free Opus 5.6 Audit${label ? ` · ${label}` : ''}`);
  out.push(
    `Score: ${report.score}/100 | Leaks: ${report.leaks.length} | Verified runtime bloat: +${report.verifiedOverheadPct}% | File tokens: ~${report.tokensBefore} -> ~${report.tokensAfter}`
  );
  if (report.leaks.length === 0) {
    out.push('Clean. No obsolete Opus 5.5 token leaks detected.');
    return out.join('\n');
  }
  out.push('');
  for (const leak of report.leaks) {
    out.push(`[${leak.severity.toUpperCase()}] L${leak.line} ${leak.id} (${leak.impactLabel})`);
    out.push(`  Match: ${leak.match}`);
    out.push(`  Fix:   ${leak.fix}`);
  }
  return out.join('\n');
}

function formatDiff(report) {
  if (report.diff.length === 0) {
    if (report.leaks.length > 0) {
      return '# Structural findings detected (see Findings); manual split recommended.';
    }
    return '# No line changes needed.';
  }
  const header =
    report.kind === 'mcp-json'
      ? ['--- a/.mcp.json', '+++ b/.mcp.json (Opus 5.6 lazy-loaded, <= 4 eager servers)']
      : ['--- a/CLAUDE.md', '+++ b/CLAUDE.md (Opus 5.6 lean)'];
  const lines = [...header];
  for (const d of report.diff) {
    lines.push(`${d.type === 'remove' ? '-' : '+'} ${d.text}`);
  }
  return lines.join('\n');
}

function runCli(argv) {
  const args = argv.slice(2);
  let mode = 'summary';
  let filePath = null;

  for (const a of args) {
    if (a === '--json') mode = 'json';
    else if (a === '--diff') mode = 'diff';
    else if (a === '--fix') mode = 'fix';
    else if (a === '--help' || a === '-h') {
      process.stdout.write(
        'Usage: node audit.cjs [--json|--diff|--fix] [path/to/CLAUDE.md|.mcp.json]\n' +
        'Reads from stdin when no file path is passed.\n'
      );
      return 0;
    } else if (!a.startsWith('-')) {
      filePath = a;
    } else {
      process.stderr.write(`Unknown option: ${a}\n`);
      return 2;
    }
  }

  let input;
  let label = '';
  if (filePath) {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      process.stderr.write(`File not found: ${filePath}\n`);
      return 1;
    }
    input = fs.readFileSync(resolved, 'utf8');
    label = path.basename(resolved);
  } else {
    input = fs.readFileSync(0, 'utf8');
  }

  const report = auditText(input);
  if (mode === 'json') {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else if (mode === 'diff') {
    process.stdout.write(formatDiff(report) + '\n');
  } else if (mode === 'fix') {
    process.stdout.write(report.lean + (report.lean ? '\n' : ''));
  } else {
    process.stdout.write(formatHuman(report, label) + '\n');
  }
  return 0;
}

if (require.main === module) {
  process.exitCode = runCli(process.argv);
}

module.exports = { auditText, auditMcpJson, estimateTokens, formatHuman, formatDiff, RULES };
