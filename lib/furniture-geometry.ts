import type { Point, Room, Wall } from "./house-distribution";

export const furnitureKinds = ["sofa", "coffee-table", "rug", "dining-table", "chair", "kitchen-counter", "fridge", "bed", "nightstand", "wardrobe", "desk", "desk-return", "vanity", "shower", "toilet", "washer", "console", "plant", "bench", "bathtub"] as const;
export type FurnitureKind = typeof furnitureKinds[number];
type CounterFeature = "sink" | "cooktop";

export type FurnitureItem = {
  id: string; roomId: string; kind: FurnitureKind; position: Point; rotation: number;
  width: number; depth: number; height: number; label: { en: string; es: string }; elevation?: number; counterFeature?: CounterFeature;
};
const tolerance = .00001;

export function furnitureFootprint(item: Pick<FurnitureItem, "position" | "rotation" | "width" | "depth">, padding = 0): Point[] {
  const cosine = Math.cos(item.rotation), sine = Math.sin(item.rotation);
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y]) => {
    const dx = x * (item.width / 2 + padding), dy = y * (item.depth / 2 + padding);
    return [item.position[0] + dx * cosine - dy * sine, item.position[1] + dx * sine + dy * cosine];
  });
}

function cross(a: Point, b: Point, c: Point) { return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]); }
function segmentsCross(a: Point, b: Point, c: Point, d: Point) {
  return cross(a,b,c)*cross(a,b,d) < -tolerance && cross(c,d,a)*cross(c,d,b) < -tolerance;
}
export function pointInRoom(point: Point, polygon: Point[]) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if (Math.abs(cross(a,b,point)) < tolerance && point[0] >= Math.min(a[0],b[0])-tolerance && point[0] <= Math.max(a[0],b[0])+tolerance && point[1] >= Math.min(a[1],b[1])-tolerance && point[1] <= Math.max(a[1],b[1])+tolerance) return true;
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0]) inside = !inside;
  }
  return inside;
}
export function footprintInRoom(footprint: Point[], room: Pick<Room, "polygon">) {
  return footprint.every(point => pointInRoom(point, room.polygon)) && footprint.every((a,i) => !room.polygon.some((c,j) => segmentsCross(a,footprint[(i+1)%footprint.length],c,room.polygon[(j+1)%room.polygon.length])));
}
export function footprintsOverlap(a: Point[], b: Point[]) {
  for (const polygon of [a,b]) for (let i=0;i<polygon.length;i++) {
    const start=polygon[i],end=polygon[(i+1)%polygon.length],axis:Point=[-(end[1]-start[1]),end[0]-start[0]];
    const projection = (points: Point[]) => points.map(point => point[0]*axis[0]+point[1]*axis[1]);
    const pa=projection(a),pb=projection(b);
    if (Math.max(...pa) <= Math.min(...pb)+tolerance || Math.max(...pb) <= Math.min(...pa)+tolerance) return false;
  }
  return true;
}

export function wallFootprint(wall: Wall) {
  const [x, y] = wall.start, dx = wall.end[0] - x, dy = wall.end[1] - y;
  return furnitureFootprint({
    position: [x + dx / 2, y + dy / 2], width: Math.hypot(dx, dy),
    rotation: Math.atan2(dy, dx), depth: wall.thickness,
  });
}
