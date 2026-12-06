import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { fixFindings, runShip, unifiedDiff, type Project } from '../src/core/ship/index.js';
import { vibeApp } from '../src/samples/vibeapp.js';

function tryApply(p: Project) {
  const dir = mkdtempSync(join(tmpdir(), 'rmapply-'));
  for (const f of p.files) {
    mkdirSync(dirname(join(dir, f.path)), { recursive: true });
    writeFileSync(join(dir, f.path), f.text);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const res = fixFindings(p, runShip(p).findings);
  writeFileSync(join(dir, 'fix.patch'), unifiedDiff(res.changes));
  execFileSync('git', ['apply', '--whitespace=nowarn', 'fix.patch'], { cwd: dir });
  for (const c of res.changes) expect(readFileSync(join(dir, c.path), 'utf8').replace(/\r\n/g, '\n')).toBe(c.after);
  return res;
}

it('git apply takes the example patch', () => {
  expect(tryApply(vibeApp()).changes.length).toBeGreaterThan(1);
});
it('git apply takes a no-newline .gitignore', () => {
  tryApply({ name: 't', files: [{ path: '.env', text: 'OPENAI_API_KEY=abc\n' }, { path: '.gitignore', text: 'node_modules' }], gitKnown: false, source: 'folder' });
});
