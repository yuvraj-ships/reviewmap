import { execFileSync } from 'node:child_process';

/**
 * Is the folder checked out at this pull request? (Either its head, or GitHub's merge commit for it.)
 * `HEAD^2` can't be used: actions/checkout only fetches the newest commit, so git doesn't have its parents.
 * Their ids are still written in the commit itself.
 */
export function checkedOut(dir: string, headSha: string): boolean {
  const git = (...args: string[]) => {
    try {
      return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return '';
    }
  };
  if (!headSha) return false;
  if (git('rev-parse', 'HEAD') === headSha) return true;
  const header = git('cat-file', '-p', 'HEAD').split(/\r?\n\r?\n/)[0]!;
  const parents = [...header.matchAll(/^parent ([0-9a-f]+)$/gm)].map((m) => m[1]);
  return parents.length > 1 && parents[1] === headSha;
}
