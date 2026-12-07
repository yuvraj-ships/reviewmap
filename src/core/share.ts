/**
 * Share a launch check result as a link. The summary is compressed into the URL's #fragment, which browsers never
 * send to a server, so nothing is uploaded anywhere. It holds the score and each problem's title, never code.
 * File paths and routes are left out unless the person asks for them.
 */
import { SEVERITY_ORDER, type ShipFinding, type ShipReport, type ShipSeverity } from './ship/index.js';

export interface SharedShip {
  v: 1;
  /** Project name, only when details are included. */
  project?: string;
  score: number;
  verdict: string;
  stack: string[];
  scanned: number;
  /** YYYY-MM-DD the check ran. */
  date: string;
  findings: { s: ShipSeverity; t: string; p?: string; l?: number }[];
  checks: { n: string; st: 'pass' | 'fail' | 'skip'; c: number }[];
}

export const SHARE_PREFIX = '#/s/ship/';
const MAX_FINDINGS = 60;
const MAX_TEXT = 200;

/** Anything that looks like a key or token, in case one ever ends up in a title. */
const TOKENISH = /\b(?:sk|pk|rk|whsec|ghp|gho|github_pat|xox[abpr]|AKIA|AIza|eyJ)[\w-]{8,}|\b[A-Za-z0-9_-]{32,}\b/g;
const scrub = (s: string) => s.replace(TOKENISH, '…').slice(0, MAX_TEXT);

/** A finding's title, without names that say where things are (unless asked for). */
export function shareTitle(f: Pick<ShipFinding, 'title' | 'path'>, details: boolean): string {
  let t = f.title;
  if (!details) {
    if (f.path) t = t.split(f.path).join('a file');
    t = t
      .replace(/:\s*\/[^\s,]*/g, '') // ": /api/admin" route suffixes
      .replace(/`[^`]*\/[^`]*`/g, 'a file'); // `src/x.ts`
    t = t.charAt(0).toUpperCase() + t.slice(1);
  }
  return scrub(t);
}

export function toShared(r: ShipReport, details: boolean, now = new Date()): SharedShip {
  return {
    v: 1,
    project: details ? scrub(r.project) : undefined,
    score: r.score,
    verdict: scrub(r.verdict),
    stack: r.stack.slice(0, 8).map(scrub),
    scanned: r.scanned,
    date: now.toISOString().slice(0, 10),
    findings: r.findings.slice(0, MAX_FINDINGS).map((f) => ({ s: f.severity, t: shareTitle(f, details), p: details && f.path ? scrub(f.path) : undefined, l: details ? f.line : undefined })),
    checks: r.checks.map((c) => ({ n: scrub(c.name), st: c.status, c: c.count })),
  };
}

const b64url = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes.slice().buffer as ArrayBuffer]).stream().pipeThrough(stream));
  const reader = out.body!.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) throw new Error('too big');
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return all;
}

/** The text after #/s/ship/ in a share link. */
export async function encodeShared(s: SharedShip): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(s));
  return b64url(await pipe(json, new CompressionStream('deflate-raw')));
}

const isSev = (x: unknown): x is ShipSeverity => SEVERITY_ORDER.includes(x as ShipSeverity);
const str = (x: unknown, max = MAX_TEXT) => (typeof x === 'string' ? x.slice(0, max) : '');
const num = (x: unknown, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : lo);

/** Read a share link. Anyone can make one, so everything is checked and trimmed. Undefined when it isn't valid. */
export async function decodeShared(data: string): Promise<SharedShip | undefined> {
  try {
    if (data.length > 20000 || !/^[\w-]+$/.test(data)) return undefined;
    const raw = JSON.parse(new TextDecoder().decode(await pipe(fromB64url(data), new DecompressionStream('deflate-raw'), 200_000))) as Record<string, unknown>;
    if (raw.v !== 1) return undefined;
    const findings = (Array.isArray(raw.findings) ? raw.findings : []).slice(0, MAX_FINDINGS).flatMap((f: Record<string, unknown>) =>
      isSev(f?.s) && str(f.t) ? [{ s: f.s, t: str(f.t), p: str(f.p, 300) || undefined, l: typeof f.l === 'number' ? num(f.l, 1, 1e7) : undefined }] : [],
    );
    findings.sort((a, b) => SEVERITY_ORDER.indexOf(a.s) - SEVERITY_ORDER.indexOf(b.s));
    const checks = (Array.isArray(raw.checks) ? raw.checks : []).slice(0, 60).flatMap((c: Record<string, unknown>) =>
      str(c?.n) && ['pass', 'fail', 'skip'].includes(c.st as string) ? [{ n: str(c.n), st: c.st as 'pass' | 'fail' | 'skip', c: num(c.c, 0, 9999) }] : [],
    );
    return {
      v: 1,
      project: str(raw.project, 100) || undefined,
      score: num(raw.score, 0, 100),
      verdict: str(raw.verdict) || 'Launch check result',
      stack: (Array.isArray(raw.stack) ? raw.stack : []).slice(0, 8).map((x) => str(x, 40)).filter(Boolean),
      scanned: num(raw.scanned, 0, 1e6),
      date: /^\d{4}-\d{2}-\d{2}$/.test(str(raw.date)) ? str(raw.date) : '',
      findings,
      checks,
    };
  } catch {
    return undefined;
  }
}
