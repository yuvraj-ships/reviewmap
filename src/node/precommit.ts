/**
 * `reviewmap precommit`: a fast check of the files staged for the next commit. It stops a commit
 * that would put a secret key, a filled-in .env file or a private key into git, before it ever
 * reaches GitHub. Runs offline and reads only the staged files.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_READ_BYTES, runShip, wanted, type Project, type ProjectFile, type ShipFinding } from '../core/ship/index.js';
import type { LoadedConfig } from '../core/config.js';
import { paint, wrap } from './ship.js';

/** The checks that matter at commit time: things that can't be taken back once they're pushed. */
export const PRECOMMIT_CHECKS = new Set(['secrets', 'public-env', 'env-files', 'data-files']);
const MAX_STAGED = 1000;
export const HOOK_MARK = '# reviewmap pre-commit';
export const HOOK_LINE = 'npx -y reviewmap precommit || exit 1';

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

/** The staged version of every added or changed file (not the copy on disk, which may differ). */
export function stagedProject(cwd: string): Project {
  const root = git(cwd, ['rev-parse', '--show-toplevel']).trim();
  const paths = git(root, ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).split('\u0000').filter(Boolean).slice(0, MAX_STAGED);
  const files: ProjectFile[] = [];
  for (const path of paths) {
    const want = wanted(path);
    if (want === 'skip') continue;
    let text = '';
    if (want === 'read') {
      try {
        const size = Number(git(root, ['cat-file', '-s', `:${path}`]).trim());
        if (size > MAX_READ_BYTES) continue;
        text = git(root, ['show', `:${path}`]);
        if (text.includes('\u0000')) continue;
      } catch {
        continue;
      }
    }
    files.push({ path, text, tracked: true, ignored: false });
  }
  return { name: 'staged changes', files, gitKnown: true, source: 'cli' };
}

/** Problems that should stop the commit. */
export function precommitFindings(project: Project, config?: LoadedConfig): ShipFinding[] {
  const r = config ? runShip(project, config) : runShip(project);
  return r.findings.filter((f) => PRECOMMIT_CHECKS.has(f.check) && (f.severity === 'critical' || f.severity === 'high'));
}

/** Nothing has been committed yet, so the advice is different from the launch check's. */
function precommitTitle(f: ShipFinding): string {
  return f.title.replace(/`/g, '').replace(/ is committed to git$/, ' is about to be committed').replace(/ isn’t ignored by git$/, ' is about to be committed');
}

function precommitFix(f: ShipFinding): string {
  const p = f.path ?? '<file>';
  if (f.check === 'env-files') return `Unstage it (git restore --staged ${p}) and add .env* and !.env.example to .gitignore. Nothing has left your machine yet.`;
  if (f.check === 'data-files') return `Unstage it (git restore --staged ${p}) and add it to .gitignore.`;
  if (f.check === 'secrets' || f.check === 'public-env') return 'Move the value into an environment variable (in .env, which git ignores) and read it from there. If this key was ever pushed before, rotate it too.';
  return f.fix[0] ?? f.what;
}

export function formatPrecommit(found: ShipFinding[], o: { color: boolean }): string {
  const bold = paint(o.color, '1');
  const dim = paint(o.color, '2');
  const red = paint(o.color, '1;31');
  if (!found.length) return '';
  const out = [red(`reviewmap: commit stopped. ${found.length} thing${found.length === 1 ? '' : 's'} in it shouldn’t go into git.`)];
  for (const [i, f] of found.entries()) {
    out.push('', `${dim(`${i + 1}.`)} ${bold(precommitTitle(f))}`);
    if (f.path) out.push(dim(`   ${f.path}${f.line ? `:${f.line}` : ''}`));
    if (f.excerpt) out.push(dim(`   │ ${f.excerpt}`));
    out.push(wrap(precommitFix(f), 88, '   '));
  }
  out.push(
    '',
    'Unstage it with git restore --staged <file>, fix it, then commit again.',
    dim('Sure it’s fine? Add // reviewmap-ignore: <reason> on the line, or commit with --no-verify.'),
  );
  return out.join('\n') + '\n';
}

export type InstallResult = { file: string; status: 'installed' | 'already' | 'added' };

/** Add the hook to .git/hooks/pre-commit. Keeps an existing hook and adds one line to it. */
export function installPrecommit(cwd: string): InstallResult {
  const root = git(cwd, ['rev-parse', '--show-toplevel']).trim();
  // Husky and friends set core.hooksPath; write there so the hook actually runs.
  let dir: string;
  try {
    dir = join(root, git(root, ['config', '--get', 'core.hooksPath']).trim());
  } catch {
    dir = join(root, git(root, ['rev-parse', '--git-path', 'hooks']).trim());
  }
  const file = join(dir, 'pre-commit');
  mkdirSync(dir, { recursive: true });
  if (existsSync(file)) {
    const now = readFileSync(file, 'utf8');
    if (now.includes(HOOK_MARK) || now.includes('reviewmap precommit')) return { file, status: 'already' };
    writeFileSync(file, `${now.replace(/\s*$/, '')}\n\n${HOOK_MARK}: stops commits with secret keys, .env files or private keys\n${HOOK_LINE}\n`);
    return { file, status: 'added' };
  }
  writeFileSync(file, `#!/bin/sh\n${HOOK_MARK}: stops commits with secret keys, .env files or private keys\n${HOOK_LINE}\n`);
  try {
    chmodSync(file, 0o755);
  } catch {
    /* Windows: git runs it anyway */
  }
  return { file, status: 'installed' };
}

/** Take the hook out again, leaving the rest of the file alone. */
export function uninstallPrecommit(cwd: string): string | undefined {
  const root = git(cwd, ['rev-parse', '--show-toplevel']).trim();
  let dir: string;
  try {
    dir = join(root, git(root, ['config', '--get', 'core.hooksPath']).trim());
  } catch {
    dir = join(root, git(root, ['rev-parse', '--git-path', 'hooks']).trim());
  }
  const file = join(dir, 'pre-commit');
  if (!existsSync(file)) return undefined;
  const now = readFileSync(file, 'utf8');
  if (!now.includes('reviewmap precommit')) return undefined;
  const kept = now
    .split(/\r?\n/)
    .filter((l) => !l.startsWith(HOOK_MARK) && !l.includes('reviewmap precommit'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s*$/, '\n');
  writeFileSync(file, kept);
  return file;
}
