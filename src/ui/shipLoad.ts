/**
 * Getting a project into the page without uploading it: a picked folder, a dropped folder, or a
 * public GitHub repo downloaded straight from GitHub into this tab. node_modules and friends are
 * skipped before anything is read.
 */
import { MAX_FILES, MAX_READ_BYTES, wanted, type Project, type ProjectFile } from '../core/ship/index.js';

export type Progress = (text: string) => void;

async function readFile(path: string, file: File): Promise<ProjectFile | undefined> {
  const want = wanted(path);
  if (want === 'skip') return undefined;
  if (want === 'name') return { path, text: '' };
  if (file.size > MAX_READ_BYTES) return undefined;
  const text = await file.text();
  return text.includes('\u0000') ? undefined : { path, text };
}

function finish(name: string, files: ProjectFile[], source: Project['source']): Project {
  if (!files.length) throw new Error('No code files found in that folder. Pick the folder that has your package.json (or your app’s code) in it.');
  return { name, files, gitKnown: false, source };
}

/** From <input type="file" webkitdirectory>. */
export async function fromFileList(list: FileList, progress: Progress): Promise<Project> {
  const all = [...list];
  const root = all[0]?.webkitRelativePath.split('/')[0] ?? 'project';
  const candidates = all
    .map((f) => ({ f, path: f.webkitRelativePath.split('/').slice(1).join('/') || f.name }))
    .filter(({ path }) => wanted(path) !== 'skip')
    .slice(0, MAX_FILES);
  const files: ProjectFile[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const { f, path } = candidates[i]!;
    if (i % 25 === 0) progress(`Reading ${i + 1} of ${candidates.length} files…`);
    const pf = await readFile(path, f);
    if (pf) files.push(pf);
  }
  return finish(root, files, 'folder');
}

const entryFile = (e: FileSystemFileEntry) => new Promise<File>((res, rej) => e.file(res, rej));
async function entries(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = dir.createReader();
  const out: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) return out;
    out.push(...batch);
  }
}

/** From a drag and drop. Call it with the entries grabbed synchronously inside the drop event. */
export async function fromEntries(roots: FileSystemEntry[], progress: Progress): Promise<Project> {
  const files: ProjectFile[] = [];
  let seen = 0;
  const single = roots.length === 1 && roots[0]!.isDirectory;
  const name = single ? roots[0]!.name : 'project';
  const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
    if (files.length >= MAX_FILES) return;
    if (entry.isDirectory) {
      if (path && wanted(path + '/x.ts') === 'skip') return;
      for (const child of await entries(entry as FileSystemDirectoryEntry)) await walk(child, path ? `${path}/${child.name}` : child.name);
      return;
    }
    if (wanted(path) === 'skip') return;
    if (++seen % 25 === 0) progress(`Reading files… ${seen}`);
    const pf = await readFile(path, await entryFile(entry as FileSystemFileEntry));
    if (pf) files.push(pf);
  };
  for (const r of roots) await walk(r, single ? '' : r.name);
  return finish(name, files, 'folder');
}

const REPO = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^?#]+))?\/?(?:[?#].*)?$/;

export function parseRepo(url: string): { owner: string; repo: string; ref?: string } | undefined {
  const m = REPO.exec(url.trim());
  return m ? { owner: m[1]!, repo: m[2]!, ref: m[3] } : undefined;
}

/** Order files so the ones that matter most are read first if we hit the limit. */
function priority(path: string): number {
  if (/(^|\/)(\.env[\w.-]*|package\.json|firestore\.rules|storage\.rules|database\.rules\.json|\.gitignore)$/.test(path)) return 0;
  // What a phone app is made of: its manifests, packages and settings.
  if (/(^|\/)(pubspec\.yaml|Info\.plist|PrivacyInfo\.xcprivacy|app\.json|app\.config\.[jt]s)$|(^|\/)src\/main\/AndroidManifest\.xml$|(^|\/)app\/build\.gradle(\.kts)?$/.test(path)) return 0;
  if (/\.sql$|(^|\/)(api|server|supabase|functions|routes)\//.test(path)) return 1;
  if (/\.(m?[jt]sx?|py|vue|svelte|dart|kt|swift)$/.test(path)) return 2;
  return 3;
}

/** A public GitHub repo: one call for the file list, then raw files straight from GitHub. */
export async function fromGitHub(url: string, progress: Progress): Promise<Project> {
  const r = parseRepo(url);
  if (!r) throw new Error('Use a link like https://github.com/owner/repo');
  progress('Asking GitHub for the file list…');
  const api = `https://api.github.com/repos/${r.owner}/${r.repo}`;
  const meta = await fetch(api);
  if (meta.status === 404) throw new Error('Repository not found. Only public repos work here; for a private one, drop the folder instead.');
  if (meta.status === 403 || meta.status === 429) throw new Error('GitHub’s rate limit was hit (60 requests an hour without signing in). Drop the folder instead, or try later.');
  if (!meta.ok) throw new Error(`GitHub answered ${meta.status}.`);
  const info = (await meta.json()) as { default_branch: string; full_name: string };
  const ref = r.ref ?? info.default_branch;
  const tree = await fetch(`${api}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  if (!tree.ok) throw new Error(`Couldn’t list the files (GitHub answered ${tree.status}).`);
  const data = (await tree.json()) as { tree: { path: string; type: string; size?: number }[]; truncated: boolean };

  const blobs = data.tree.filter((t) => t.type === 'blob' && wanted(t.path) !== 'skip' && (t.size ?? 0) <= MAX_READ_BYTES).sort((a, b) => priority(a.path) - priority(b.path));
  const pick = blobs.slice(0, 600);
  const files: ProjectFile[] = [];
  let done = 0;
  const queue = [...pick];
  const worker = async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      if (wanted(t.path) === 'name') {
        files.push({ path: t.path, text: '' });
      } else {
        const res = await fetch(`https://raw.githubusercontent.com/${r.owner}/${r.repo}/${encodeURIComponent(ref)}/${t.path.split('/').map(encodeURIComponent).join('/')}`);
        if (res.ok) {
          const text = await res.text();
          if (!text.includes('\u0000')) files.push({ path: t.path, text });
        }
      }
      if (++done % 10 === 0) progress(`Downloading ${done} of ${pick.length} files from GitHub…`);
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
  files.sort((a, b) => a.path.localeCompare(b.path));
  const project = finish(info.full_name, files, 'github');
  if (blobs.length > pick.length || data.truncated) project.partial = { read: pick.length, total: blobs.length };
  return project;
}
