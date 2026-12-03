/**
 * Squarified treemap: every changed file is a rectangle, area = lines changed,
 * colour = risk level. Layout from Bruls, Huizing & van Wijk (2000).
 */
export interface Item<T> {
  value: number;
  data: T;
}
export interface Rect<T> {
  x: number;
  y: number;
  w: number;
  h: number;
  data: T;
}

function worst(row: number[], side: number): number {
  const sum = row.reduce((a, b) => a + b, 0);
  const max = Math.max(...row);
  const min = Math.min(...row);
  return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
}

export function squarify<T>(items: Item<T>[], width: number, height: number): Rect<T>[] {
  const total = items.reduce((s, i) => s + i.value, 0);
  if (!total || !width || !height) return [];
  const scale = (width * height) / total;
  const queue = [...items].sort((a, b) => b.value - a.value).map((i) => ({ area: i.value * scale, data: i.data }));
  const out: Rect<T>[] = [];
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;

  while (queue.length) {
    const side = Math.min(w, h);
    const row: typeof queue = [queue.shift()!];
    while (queue.length && worst([...row, queue[0]!].map((r) => r.area), side) <= worst(row.map((r) => r.area), side)) {
      row.push(queue.shift()!);
    }
    const sum = row.reduce((s, r) => s + r.area, 0);
    if (w >= h) {
      // lay the row out as a column on the left
      const cw = sum / h;
      let cy = y;
      for (const r of row) {
        const rh = r.area / cw;
        out.push({ x, y: cy, w: cw, h: rh, data: r.data });
        cy += rh;
      }
      x += cw;
      w -= cw;
    } else {
      const rh = sum / w;
      let cx = x;
      for (const r of row) {
        const rw = r.area / rh;
        out.push({ x: cx, y, w: rw, h: rh, data: r.data });
        cx += rw;
      }
      y += rh;
      h -= rh;
    }
  }
  return out;
}
