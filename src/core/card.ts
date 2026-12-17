/**
 * The share image: a 1200×630 card with the score, made from the report in the browser. Like the share
 * link, it holds the score, the verdict and the counts, never code, file names or keys. The project name
 * is only on it when the person asks.
 */
import { SEVERITY_ORDER, type ShipReport, type ShipSeverity } from './ship/index.js';
import { SITE } from './summary.js';

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

const COLOR: Record<ShipSeverity, string> = { critical: '#f2555a', high: '#ff8a3d', medium: '#ffc53d', low: '#6f9cf5' };
const BG = '#0f1012';
const PANEL = '#16171a';
const LINE = '#26282d';
const TEXT = '#e8e6e1';
const MUTED = '#9a978f';
const ACCENT = '#ffd60a';
const GOOD = '#56d364';
const SANS = "'Archivo Variable', 'Segoe UI', system-ui, -apple-system, Helvetica, Arial, sans-serif";
const MONO = "'JetBrains Mono', Consolas, 'SF Mono', Menlo, monospace";

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Break text into lines of at most `width` characters, at most `max` lines. */
export function wrap(text: string, width: number, max: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (cur && (cur + ' ' + word).length > width) {
      lines.push(cur);
      cur = word;
    } else cur = cur ? `${cur} ${word}` : word;
  }
  if (cur) lines.push(cur);
  if (lines.length > max) {
    lines.length = max;
    const last = lines[max - 1]!;
    lines[max - 1] = (last.length >= width ? last.slice(0, width - 1).trimEnd() : last) + '…';
  }
  return lines;
}

/** One line about the coding agent, or nothing when the project has none. */
function agentLine(r: ShipReport): { ok: boolean; text: string } | undefined {
  const c = r.checks.find((x) => x.id === 'agent');
  if (!c || c.status === 'skip') return undefined;
  return c.status === 'pass' ? { ok: true, text: 'AI agent can’t break anything live' } : { ok: false, text: `AI agent: ${c.count} thing${c.count === 1 ? '' : 's'} to lock down` };
}

export function shareCardSvg(r: ShipReport, o: { project?: boolean } = {}): string {
  const n = (s: ShipSeverity) => r.findings.filter((f) => f.severity === s).length;
  const worst = SEVERITY_ORDER.find((s) => n(s));
  const tone = !worst || worst === 'low' ? GOOD : COLOR[worst];
  const ran = r.checks.filter((c) => c.status !== 'skip');
  const passed = ran.filter((c) => c.status === 'pass').length;
  const agent = agentLine(r);
  const title = o.project && r.project ? r.project : 'My app';
  const verdict = wrap(r.verdict, 27, 3);
  const site = SITE.replace(/^https?:\/\//, '').replace(/\/$/, '');

  const chips = r.findings.length
    ? SEVERITY_ORDER.filter((s) => n(s)).map((s) => ({ label: `${n(s)} ${s}`, color: COLOR[s] }))
    : [{ label: 'No launch blockers', color: GOOD }];
  let x = 600;
  let y = 206 + (verdict.length - 1) * 44 + 34;
  const chipSvg = chips
    .map((c) => {
      const w = c.label.length * 13 + 52;
      if (x + w > CARD_WIDTH - 72) {
        x = 600;
        y += 58;
      }
      const out = `<g transform="translate(${x} ${y})"><rect width="${w}" height="46" rx="23" fill="${PANEL}" stroke="${LINE}"/><circle cx="24" cy="23" r="7" fill="${c.color}"/><text x="40" y="31" font-family="${SANS}" font-size="21" font-weight="600" fill="${TEXT}">${esc(c.label)}</text></g>`;
      x += w + 12;
      return out;
    })
    .join('');

  const facts = [
    `${passed} of ${ran.length} checks passed`,
    ...(r.stack.length ? [r.stack.slice(0, 4).join(' · ')] : []),
  ];
  // Lines under the chips, as many as fit above the footer line.
  const rows: { text: string; color: string; size: number; weight: number }[] = [
    ...(agent ? [{ text: `${agent.ok ? '✓' : '!'}  ${agent.text}`, color: agent.ok ? GOOD : COLOR.high, size: 26, weight: 600 }] : []),
    ...facts.map((text) => ({ text, color: MUTED, size: 24, weight: 400 })),
  ];
  const factSvg = rows
    .filter((_, i) => y + 90 + i * 40 < 505)
    .map((row, i) => `<text x="600" y="${y + 90 + i * 40}" font-family="${SANS}" font-size="${row.size}" font-weight="${row.weight}" fill="${row.color}">${esc(row.text)}</text>`)
    .join('');

  const meter = Math.max(2, Math.min(100, r.score));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">
<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="${BG}"/>
<rect x="24" y="24" width="${CARD_WIDTH - 48}" height="${CARD_HEIGHT - 48}" rx="28" fill="none" stroke="${LINE}" stroke-width="2"/>
<g transform="translate(72 70)"><rect width="16" height="16" rx="3" fill="${ACCENT}"/><rect x="20" width="16" height="16" rx="3" fill="${MUTED}" opacity="0.5"/><rect y="20" width="16" height="16" rx="3" fill="${MUTED}" opacity="0.5"/><rect x="20" y="20" width="16" height="16" rx="3" fill="${MUTED}" opacity="0.25"/></g>
<text x="124" y="99" font-family="${MONO}" font-size="28" font-weight="700" fill="${TEXT}">reviewmap</text>
<text x="${CARD_WIDTH - 72}" y="99" text-anchor="end" font-family="${MONO}" font-size="22" letter-spacing="3" fill="${MUTED}">LAUNCH CHECK</text>
<text x="72" y="190" font-family="${SANS}" font-size="30" font-weight="600" fill="${MUTED}">${esc(wrap(title, 26, 1)[0]!)}</text>
<text x="66" y="388" font-family="${SANS}" font-size="220" font-weight="800" letter-spacing="-8" fill="${TEXT}">${r.score}<tspan dx="14" font-size="56" font-weight="700" letter-spacing="0" fill="${MUTED}">/100</tspan></text>
<rect x="72" y="428" width="440" height="16" rx="8" fill="${PANEL}" stroke="${LINE}"/>
<rect x="72" y="428" width="${(440 * meter) / 100}" height="16" rx="8" fill="${tone}"/>
${verdict.map((l, i) => `<text x="600" y="${206 + i * 44}" font-family="${SANS}" font-size="36" font-weight="700" fill="${TEXT}">${esc(l)}</text>`).join('')}
${chipSvg}
${factSvg}
<line x1="72" y1="520" x2="${CARD_WIDTH - 72}" y2="520" stroke="${LINE}" stroke-width="2"/>
<text x="72" y="566" font-family="${SANS}" font-size="24" fill="${MUTED}">Checked in the browser. No code was uploaded.</text>
<text x="${CARD_WIDTH - 72}" y="566" text-anchor="end" font-family="${MONO}" font-size="24" font-weight="700" fill="${ACCENT}">${esc(site)}</text>
</svg>`;
}
