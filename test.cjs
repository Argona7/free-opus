'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { auditText, formatDiff } = require('./audit.cjs');

const root = __dirname;
const sample = fs.readFileSync(path.join(root, 'example.md'), 'utf8');
const leanTemplate = fs.readFileSync(path.join(root, 'templates', 'CLAUDE.lean.md'), 'utf8');

test('detects all verified Opus 5.5 token leaks in example.md', () => {
  const report = auditText(sample);
  const ids = new Set(report.leaks.map((l) => l.id));

  assert.equal(report.kind, 'markdown');
  assert.ok(ids.has('step-by-step-reasoning'));
  assert.ok(ids.has('forced-subagent'));
  assert.ok(ids.has('double-check'));
  assert.ok(ids.has('max-effort-default'));
  assert.ok(ids.has('terse-grammar'));
  assert.ok(ids.has('unbounded-research'));
  assert.ok(ids.has('caps-effort-bloat'));
  assert.ok(ids.has('missing-test-cap'));

  // +23% double-check + +55% forced-subagent + 15% research waste = 93%
  assert.equal(report.verifiedOverheadPct, 93);
  assert.ok(report.score < 30, `expected low score on bloated sample, got ${report.score}`);
  assert.match(report.lean, /effort: medium/i);
  assert.match(report.lean, /Run the tests for what you changed, once/);
  assert.doesNotMatch(report.lean, /double-check your work/i);
  assert.doesNotMatch(report.lean, /Always delegate research to a subagent/i);
});

test('bundled lean CLAUDE.md template scores 100 with zero leaks', () => {
  const report = auditText(leanTemplate);
  assert.equal(report.leaks.length, 0);
  assert.equal(report.score, 100);
  assert.equal(report.verifiedOverheadPct, 0);
});

test('flags eager MCP bloat when more than 5 servers are loaded', () => {
  const bloatedMcp = JSON.stringify({
    mcpServers: {
      github: {}, slack: {}, linear: {}, notion: {}, postgres: {}, sentry: {}, figma: {}, stripe: {},
    },
  });
  const report = auditText(bloatedMcp);
  assert.equal(report.kind, 'mcp-json');
  assert.equal(report.serverCount, 8);
  assert.equal(report.leaks.length, 1);
  assert.equal(report.leaks[0].id, 'eager-mcp-bloat');
});

test('accepts lean MCP config with <= 5 servers', () => {
  const leanMcp = fs.readFileSync(path.join(root, 'templates', 'mcp-lazy.json'), 'utf8');
  const report = auditText(leanMcp);
  assert.equal(report.kind, 'mcp-json');
  assert.equal(report.leaks.length, 0);
  assert.equal(report.score, 100);
});

test('ignores matches inside fenced code blocks', () => {
  const doc = [
    '# Docs',
    '```md',
    'Always double-check your work.',
    '```',
    '- Run the tests for what you changed, once.',
  ].join('\n');
  const report = auditText(doc);
  assert.equal(report.leaks.length, 0);
  assert.equal(report.score, 100);
});

test('handles empty input cleanly', () => {
  const report = auditText('   \n  ');
  assert.equal(report.score, 100);
  assert.equal(report.leaks.length, 0);
  assert.equal(report.lean, '');
});

test('CLI supports --json, --diff, --fix and fails on missing file', () => {
  const jsonOut = execFileSync(process.execPath, ['audit.cjs', '--json', 'example.md'], {
    cwd: root,
    encoding: 'utf8',
  });
  const parsed = JSON.parse(jsonOut);
  assert.equal(parsed.verifiedOverheadPct, 93);

  const diffOut = execFileSync(process.execPath, ['audit.cjs', '--diff', 'example.md'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.match(diffOut, /^- .*double-check/m);
  assert.match(diffOut, /^\+ ## Opus 5\.6 lean guardrails/m);
  assert.equal(diffOut.trim(), formatDiff(parsed).trim());

  const fixOut = execFileSync(process.execPath, ['audit.cjs', '--fix', 'example.md'], {
    cwd: root,
    encoding: 'utf8',
  });
  const recheck = auditText(fixOut);
  assert.equal(recheck.leaks.length, 0);
  assert.equal(recheck.score, 100);

  assert.throws(() => {
    execFileSync(process.execPath, ['audit.cjs', 'does-not-exist.md'], {
      cwd: root,
      stdio: 'pipe',
    });
  });
});
