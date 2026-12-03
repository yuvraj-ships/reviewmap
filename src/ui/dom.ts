type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Omit<HTMLElementTagNameMap[K], 'style'>> & {
    className?: string;
    style?: string;
    [data: `data-${string}`]: string;
    [aria: `aria-${string}`]: string;
  } = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    if (k === 'style') el.setAttribute('style', String(v));
    else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role') el.setAttribute(k, String(v));
    else (el as unknown as Record<string, unknown>)[k] = v;
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(typeof c === 'number' ? String(c) : c);
  return el;
}

/** Trusted, static SVG markup only (icons and charts we build ourselves). */
export function svg(markup: string): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = markup.trim(); // reviewmap-ignore: only markup written in this codebase
  return t.content.firstElementChild as SVGSVGElement;
}

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Escape text for use inside SVG markup we generate. */
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Animate a number like "12,480" from 0, keeping the formatting. */
export function countUp(el: HTMLElement, text: string, ms = 1100) {
  const m = /^([^\d]*)([\d,]+)(.*)$/.exec(text);
  if (!m || reducedMotion()) {
    el.textContent = text;
    return;
  }
  const target = Number(m[2]!.replace(/,/g, ''));
  if (!Number.isFinite(target) || target < 10) {
    el.textContent = text;
    return;
  }
  const nf = new Intl.NumberFormat('en');
  const start = performance.now();
  const tick = (now: number) => {
    const p = Math.min(1, (now - start) / ms);
    const eased = 1 - (1 - p) ** 4;
    el.textContent = `${m[1]}${nf.format(Math.round(target * eased))}${m[3]}`;
    if (p < 1 && el.isConnected) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
