#!/usr/bin/env node
/**
 * Local pre-PR gate runner: validate -> lint -> typecheck -> unit tests ->
 * parity harness -> build -> bundle-size -> e2e, fail-fast, timed per step.
 *
 *   node scripts/pre-pr.mjs           full gate incl. e2e (npm run check:full)
 *   node scripts/pre-pr.mjs --quick   stops after bundle-size (npm run check,
 *                                     what .githooks/pre-push runs)
 *
 * Writes PR_CHECK_REPORT.md (gitignored) with per-step timing/status on
 * both success and failure. Step output streams to the terminal live.
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = join(root, 'PR_CHECK_REPORT.md');

const quick = process.argv.includes('--quick');
const full = process.argv.includes('--full');
if (quick && full) {
  console.error('Usage: node scripts/pre-pr.mjs [--quick | --full]');
  process.exit(1);
}
for (const arg of process.argv.slice(2)) {
  if (arg !== '--quick' && arg !== '--full') {
    console.error(`Unknown argument: ${arg}\nUsage: node scripts/pre-pr.mjs [--quick | --full]`);
    process.exit(1);
  }
}

/** @type {Array<{name: string, label: string, args: string[], quick: boolean}>} */
const STEPS = [
  { name: 'validate:data', label: 'Dataset validation', args: ['run', 'validate:data'], quick: true },
  { name: 'lint', label: 'Lint (oxlint)', args: ['run', 'lint'], quick: true },
  { name: 'typecheck', label: 'Typecheck (strict checkJs)', args: ['run', 'typecheck'], quick: true },
  { name: 'test', label: 'Unit tests', args: ['test'], quick: true },
  { name: 'test:parity', label: 'All-pairs parity harness', args: ['run', 'test:parity'], quick: true },
  { name: 'build', label: 'Production build', args: ['run', 'build'], quick: true },
  { name: 'check-bundle-size', label: 'Bundle-size gate', args: ['run', 'check-bundle-size'], quick: true },
  { name: 'test:e2e', label: 'E2E tests (Playwright, vite preview)', args: ['run', 'test:e2e'], quick: false }
];

/**
 * @typedef {Object} StepResult
 * @property {string} name
 * @property {string} label
 * @property {string[]} args
 * @property {boolean} quick
 * @property {string} status
 * @property {string} seconds
 */

function writeReport(/** @type {StepResult[]} */ results, /** @type {boolean} */ passed) {
  const lines = [
    '# PR check report',
    '',
    `- Mode: ${quick ? '--quick (through bundle-size)' : '--full (incl. e2e)'}`,
    `- Result: ${passed ? 'PASS' : 'FAIL'}`,
    `- Generated: ${new Date().toISOString()}`,
    '',
    '| Step | Command | Status | Seconds |',
    '| --- | --- | --- | --- |'
  ];
  for (const r of results) {
    lines.push(`| ${r.label} | \`npm ${r.args.join(' ')}\` | ${r.status} | ${r.seconds} |`);
  }
  lines.push('', 'Full step output is in the terminal log; this file records timing/status only.');
  writeFileSync(reportPath, `${lines.join('\n')}\n`);
}

const selected = STEPS.filter((step) => !quick || step.quick);
/** @type {StepResult[]} */
const results = [];
// Never let a developer shell's UPDATE_PARITY turn the parity gate into
// silent golden regeneration: strip it from every child step.
const childEnv = { ...process.env };
delete childEnv.UPDATE_PARITY;

for (const step of selected) {
  console.log(`\n=== ${step.label}: npm ${step.args.join(' ')} ===`);
  const startedAt = performance.now();
  // npm is npm.cmd on Windows, which Node refuses to spawn shell-less
  // (EINVAL), so go through the shell with a single command string.
  // Step args come only from the hard-coded STEPS table above (never CLI
  // input), and passing no args array avoids DEP0190.
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(`${npmBin} ${step.args.join(' ')}`, { cwd: root, shell: true, stdio: 'inherit', env: childEnv });
  const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
  const ok = result.status === 0;
  results.push({ ...step, status: ok ? 'PASS' : 'FAIL', seconds });
  console.log(`--- ${step.name}: ${ok ? 'PASS' : 'FAIL'} (${seconds}s)`);
  if (!ok) {
    writeReport(results, false);
    console.error(`\nGate FAILED at "${step.name}". Report: PR_CHECK_REPORT.md`);
    process.exit(result.status ?? 1);
  }
}

writeReport(results, true);
console.log(`\nAll ${results.length} steps passed. Report: PR_CHECK_REPORT.md`);
