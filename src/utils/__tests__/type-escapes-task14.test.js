import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Guard: the strict JSDoc surface (src/utils + src/components + App/main)
 * must contain NO type escapes — no explicit `any`, no @ts-ignore /
 * @ts-expect-error / ts-nocheck. `npm test` fails if one appears (CI runs
 * the same command). Patterns target type syntax specifically so ordinary
 * English prose containing the word "any" in comments/strings is untouched.
 */
const ESCAPE_PATTERNS = [
  { name: '@ts-ignore', re: /@ts-ignore\b/ },
  { name: '@ts-expect-error', re: /@ts-expect-error\b/ },
  { name: 'ts-nocheck', re: /ts-nocheck\b/ },
  { name: 'JSDoc {any}', re: /\{\s*any\s*\}/ },
  { name: 'JSDoc {any[]}', re: /\{\s*any\s*\[\s*\]\s*\}/ },
  { name: 'generic <any>', re: /<\s*any\s*>/ },
  { name: 'as any', re: /\bas\s+any\b/ },
  { name: ': any[]', re: /:\s*any\s*\[\s*\]/ },
  { name: ': any', re: /:\s*any(?=\s*[,;\]=]|$)/ },
  { name: '(any)', re: /\(\s*any\s*\)/ },
  { name: 'Array<any>', re: /Array<\s*any\s*>/ },
  { name: '[any, ...] tuple', re: /\[\s*any\s*,/ },
  { name: 'any[] bare', re: /\bany\s*\[\s*\]/ }
];

function collectCheckedFiles(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') {
        continue;
      }
      out.push(...collectCheckedFiles(full));
    } else if (/\.(js|jsx|ts|d\.ts)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('type-escape guard (strict JSDoc surface)', () => {
  it('tsconfig keeps strict checking over utils + components + App', () => {
    const tsconfig = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tsconfig.json'), 'utf8'));
    expect(tsconfig.compilerOptions.checkJs).toBe(true);
    expect(tsconfig.compilerOptions.strict).toBe(true);
    expect(tsconfig.compilerOptions.jsx).toBe('react-jsx');
    expect(tsconfig.include).toContain('src/**/*.js');
    expect(tsconfig.include).toContain('src/**/*.jsx');
  });

  it('no checked file contains an any/@ts-ignore style escape', () => {
    const files = collectCheckedFiles(path.join(process.cwd(), 'src'));
    expect(files.length).toBeGreaterThan(10);
    /** @type {string[]} */
    const offenders = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split('\n');
      lines.forEach((line, idx) => {
        for (const { name, re } of ESCAPE_PATTERNS) {
          if (re.test(line)) {
            offenders.push(`${path.relative(process.cwd(), file)}:${idx + 1} [${name}] ${line.trim()}`);
          }
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
