import type { Point, Room, Wall } from "./house-distribution";

const tolerance = .00001;

/** Estimate wall-to-wall spans only for rectangles fully bounded by wall axes.
 * Adjacent segments can share a side. Door/window cutouts keep the same reference plane.
 */
export function interiorDimensions(room: Pick<Room, "polygon">, walls: Wall[]) {
  const { polygon } = room;
  if (polygon.length !== 4) return;
  const xs = polygon.map(p => p[0]), ys = polygon.map(p => p[1]);
  const left = Math.min(...xs), right = Math.max(...xs), front = Math.min(...ys), back = Math.max(...ys);
  if (polygon.some(([x,y]) => (x !== left && x !== right) || (y !== front && y !== back))) return;

  function inset(axis: 0 | 1, fixed: number, start: number, end: number) {
    const along = 1 - axis;
    const segments = walls.filter(w => Math.abs(w.start[axis] - fixed) < tolerance && Math.abs(w.end[axis] - fixed) < tolerance)
      .map(w => ({ lo: Math.min(w.start[along], w.end[along]), hi: Math.max(w.start[along], w.end[along]), half: w.thickness / 2 }))
      .filter(s => s.lo < end - tolerance && s.hi > start + tolerance)
      .sort((a, b) => a.lo - b.lo);
    let cursor = start;
    for (const segment of segments) {
      if (segment.lo > cursor + tolerance || segment.half !== segments[0].half) return;
      cursor = Math.max(cursor, segment.hi);
    }
    if (cursor >= end - tolerance) return segments[0]?.half;
  }
  const l = inset(0, left, front, back), r = inset(0, right, front, back);
  const f = inset(1, front, left, right), b = inset(1, back, left, right);
  if (!l || !r || !f || !b || right - left <= l + r || back - front <= f + b) return;
  const corners: Point[] = [[left+l, front+f], [right-r, front+f], [right-r, back-b], [left+l, back-b]];
  return { width: right-left-l-r, depth: back-front-f-b, corners };
}
