import type { DiffLine, FileDiff, Hunk } from './types.js';

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

function unquote(p: string): string {
  // git quotes paths with special characters: "a/caf\303\251.txt"
  if (p.startsWith('"') && p.endsWith('"')) {
    const inner = p.slice(1, -1).replace(/\\(\d{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)));
    try {
      return decodeURIComponent(escape(inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\')));
    } catch {
      return inner;
    }
  }
  return p;
}

const stripPrefix = (p: string) => (p === '/dev/null' ? p : unquote(p.trim()).replace(/^[ab]\//, ''));

function newFile(oldPath = '', newPath = ''): FileDiff {
  return { oldPath, newPath, path: newPath || oldPath, status: 'modified', binary: false, hunks: [], additions: 0, deletions: 0 };
}

/**
 * Parse a unified diff: `git diff`, `git show`, a GitHub `.diff` download or a plain `diff -u`.
 * Unknown lines are ignored, so pasting a whole `git show` with the commit message works.
 */
export function parseDiff(text: string): FileDiff[] {
  const files: FileDiff[] = [];
  let file: FileDiff | undefined;
  let hunk: Hunk | undefined;
  let oldNo = 0;
  let newNo = 0;
  let oldLeft = 0;
  let newLeft = 0;

  const finish = () => {
    if (!file) return;
    file.path = file.status === 'deleted' ? file.oldPath : file.newPath || file.oldPath;
    if (file.oldPath === '/dev/null') file.status = 'added';
    if (file.newPath === '/dev/null') {
      file.status = 'deleted';
      file.path = file.oldPath;
    }
    if (file.status === 'modified' && file.oldPath && file.newPath && file.oldPath !== file.newPath) file.status = 'renamed';
    files.push(file);
    file = undefined;
    hunk = undefined;
  };

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    // Inside a hunk, lines are consumed by count so content that looks like a header is safe.
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const c = line[0];
      if (c === '+' && newLeft > 0) {
        hunk.lines.push({ type: 'add', text: line.slice(1), newNo: newNo++ });
        newLeft--;
        file!.additions++;
        continue;
      }
      if (c === '-' && oldLeft > 0) {
        hunk.lines.push({ type: 'del', text: line.slice(1), oldNo: oldNo++ });
        oldLeft--;
        file!.deletions++;
        continue;
      }
      if ((c === ' ' || line === '') && oldLeft > 0 && newLeft > 0) {
        hunk.lines.push({ type: 'ctx', text: line.slice(1), oldNo: oldNo++, newNo: newNo++ });
        oldLeft--;
        newLeft--;
        continue;
      }
      if (c === '\\') continue; // "\ No newline at end of file"
      // Malformed counts: fall through and treat as a header.
      oldLeft = newLeft = 0;
    }
    if (line.startsWith('\\')) continue;

    if (line.startsWith('diff --git ')) {
      finish();
      const m = /^diff --git (".*?"|\S+) (".*?"|\S+)$/.exec(line);
      file = newFile(m ? stripPrefix(m[1]!) : '', m ? stripPrefix(m[2]!) : '');
      continue;
    }
    if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      const oldP = stripPrefix(line.slice(4).split('\t')[0]!);
      const newP = stripPrefix(lines[i + 1]!.slice(4).split('\t')[0]!);
      if (!file || file.hunks.length) {
        finish();
        file = newFile(oldP, newP);
      } else {
        file.oldPath = oldP;
        file.newPath = newP;
      }
      i++;
      continue;
    }
    if (!file) continue;
    if (line.startsWith('new file mode')) file.status = 'added';
    else if (line.startsWith('deleted file mode')) file.status = 'deleted';
    else if (line.startsWith('rename from ')) {
      file.oldPath = line.slice(12);
      file.status = 'renamed';
    } else if (line.startsWith('rename to ')) file.newPath = line.slice(10);
    else if (line.startsWith('old mode ')) file.modeChange = { from: line.slice(9), to: file.modeChange?.to ?? '' };
    else if (line.startsWith('new mode ')) file.modeChange = { from: file.modeChange?.from ?? '', to: line.slice(9) };
    else if (line.startsWith('Binary files') || line.startsWith('GIT binary patch')) file.binary = true;
    else {
      const m = HUNK.exec(line);
      if (m) {
        oldNo = Number(m[1]);
        newNo = Number(m[3]);
        oldLeft = m[2] === undefined ? 1 : Number(m[2]);
        newLeft = m[4] === undefined ? 1 : Number(m[4]);
        hunk = { header: line, section: m[5]?.trim() ?? '', oldStart: oldNo, newStart: newNo, lines: [] as DiffLine[] };
        file.hunks.push(hunk);
      }
    }
  }
  finish();
  return files.filter((f) => f.path);
}
