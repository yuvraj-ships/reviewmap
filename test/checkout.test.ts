import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkedOut } from '../src/node/checkout.js';

describe('is the pull request checked out?', () => {
  let root: string;
  let repo: string;
  let base: string;
  let head: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const commit = (file: string) => {
    writeFileSync(join(repo, file), file);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', file);
    return git(repo, 'rev-parse', 'HEAD');
  };
  /** The way actions/checkout does it: only the newest commit. */
  const shallow = (ref: string) => {
    const dir = mkdtempSync(join(root, 'ws-'));
    git(dir, 'init', '-q');
    git(dir, 'fetch', '-q', '--depth=1', pathToFileURL(repo).href, ref);
    git(dir, 'checkout', '-q', 'FETCH_HEAD');
    return dir;
  };

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'reviewmap-'));
    repo = mkdtempSync(join(root, 'repo-'));
    git(repo, 'init', '-q', '-b', 'main');
    commit('a');
    git(repo, 'checkout', '-q', '-b', 'change');
    head = commit('b');
    git(repo, 'checkout', '-q', 'main');
    base = commit('c');
    git(repo, 'checkout', '-q', '-b', 'merge');
    git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge', 'change');
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('knows GitHub’s merge commit, even when only that commit was fetched', () => {
    const ws = shallow('merge');
    expect(() => git(ws, 'rev-parse', '--verify', 'HEAD^2')).toThrow();
    expect(checkedOut(ws, head)).toBe(true);
    expect(checkedOut(repo, head)).toBe(true);
  });
  it('knows the pull request’s own commit', () => expect(checkedOut(shallow('change'), head)).toBe(true));
  it('says no for the base branch, another commit or no repository', () => {
    expect(checkedOut(shallow('main'), head)).toBe(false);
    expect(checkedOut(shallow('merge'), base)).toBe(false);
    expect(checkedOut(root, head)).toBe(false);
  });
});
