import { execFileSync } from 'node:child_process';

const DIFF_FLAGS = ['--no-color', '--no-ext-diff', '-M'];

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function tryGit(args: string[], cwd: string): string | undefined {
  try {
    return git(args, cwd).trim();
  } catch {
    return undefined;
  }
}

/** The branch this work will merge into: origin's default branch, else main or master. */
export function defaultBase(cwd: string): string | undefined {
  const head = tryGit(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], cwd);
  if (head) return head;
  for (const ref of ['origin/main', 'origin/master', 'main', 'master']) {
    if (tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd)) return ref;
  }
  return undefined;
}

export interface ChangesOptions {
  cwd: string;
  /** Compare with this branch, tag or commit. Default: the repo's default branch. */
  base?: string;
  /** Only what's staged for the next commit. */
  staged?: boolean;
}

export interface Changes {
  diff: string;
  /** Human description of what was compared. */
  label: string;
}

/** New files git doesn't track yet, as "new file" diffs. Agents create lots of these. */
function untracked(cwd: string): string {
  const files = (tryGit(['ls-files', '--others', '--exclude-standard', '-z'], cwd) ?? '').split('\u0000').filter(Boolean).slice(0, 300);
  let out = '';
  for (const file of files) {
    try {
      // Exits with 1 when there are differences, which for a new file is always.
      out += git(['diff', '--no-index', ...DIFF_FLAGS, '--', '/dev/null', file], cwd);
    } catch (err) {
      const stdout = (err as { stdout?: string }).stdout;
      if (typeof stdout === 'string' && stdout.length < 2_000_000) out += stdout;
    }
  }
  return out;
}

/**
 * Everything this branch changes: commits since it left the base branch, uncommitted edits and
 * new files not yet added to git.
 */
export function changes(o: ChangesOptions): Changes {
  if (!tryGit(['rev-parse', '--is-inside-work-tree'], o.cwd)) throw new Error(`Not inside a git repository: ${o.cwd}`);
  if (o.staged) return { diff: git(['diff', '--cached', ...DIFF_FLAGS], o.cwd), label: 'staged changes' };

  const base = o.base ?? defaultBase(o.cwd);
  if (!base) return { diff: git(['diff', 'HEAD', ...DIFF_FLAGS], o.cwd) + untracked(o.cwd), label: 'uncommitted changes' };
  if (!tryGit(['rev-parse', '--verify', '--quiet', `${base}^{commit}`], o.cwd)) throw new Error(`Can't find "${base}". Use a branch, tag or commit that exists here.`);
  const mergeBase = tryGit(['merge-base', 'HEAD', base], o.cwd) ?? base;
  return { diff: git(['diff', mergeBase, ...DIFF_FLAGS], o.cwd) + untracked(o.cwd), label: `changes since ${base}` };
}

const PR_URL = /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/;

/** Download a pull request's diff from GitHub. Uses GITHUB_TOKEN when set (needed for private repos). */
export async function fetchPullRequest(url: string, token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN): Promise<Changes> {
  const m = PR_URL.exec(url.trim());
  if (!m) throw new Error('Use a link like https://github.com/owner/repo/pull/123');
  const [, owner, repo, num] = m;
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/pulls/${num}`, {
    headers: { Accept: 'application/vnd.github.v3.diff', 'User-Agent': 'reviewmap', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (res.status === 404) throw new Error(`Pull request not found. ${token ? 'Check the link and that your token can read this repo.' : 'For a private repo, set GITHUB_TOKEN.'}`);
  if (res.status === 406) throw new Error('This pull request is too big for GitHub to send as one diff. Check out the branch and run reviewmap there instead.');
  if (res.status === 403 || res.status === 429) throw new Error('GitHub rate limit hit. Set GITHUB_TOKEN to get a higher limit.');
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  return { diff: await res.text(), label: `${owner}/${repo}#${num}` };
}
