"use client";

import { useState } from "react";
import { furnitureFootprint, type FurnitureItem } from "@/lib/furniture-layout";
import type { PlanOverlay, Point, Room } from "@/lib/house-distribution";

type Props = {
  plan: PlanOverlay;
  items: FurnitureItem[];
  room?: Room;
  selectedId?: string;
  language: "es" | "en";
  onSelect: (id: string) => void;
};

export default function DistributionPlanOverlay({ plan, items, room, selectedId, language, onSelect }: Props) {
  const [opacity, setOpacity] = useState(45);
  const [zoom, setZoom] = useState(false);
  const [measure, setMeasure] = useState(false);
  const [points, setPoints] = useState<Point[]>([]);
  const es = language === "es";
  const scale = plan.pixelsPerMetre;
  const pixel = ([x, y]: Point): Point => [plan.origin[0] + x * scale, plan.origin[1] - y * scale];
  const corners = room?.polygon.map(pixel) ?? [];
  const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
  const left = Math.min(...xs), top = Math.min(...ys), right = Math.max(...xs), bottom = Math.max(...ys);
  const canZoom = room && left >= 0 && top >= 0 && right <= plan.width && bottom <= plan.height;
  const padding = scale / 4;
  const view = zoom && canZoom
    ? [left - padding, top - padding, right - left + 2 * padding, bottom - top + 2 * padding]
    : [0, 0, plan.width, plan.height];
  const stroke = Math.max(view[2], view[3]) / 420;
  const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const gaps = plan.clearances.filter(gap => gap.roomId === room?.id);
  return <details className="plan-comparison">
    <summary>{es ? "Comparar con" : "Compare with"} {plan.source.sheet} · PDF {plan.source.page}</summary>
    <div className="plan-comparison-tools">
      <label>{es ? "Huellas 3D" : "3D footprints"} <input type="range" value={opacity} onChange={e => setOpacity(+e.target.value)} /></label>
      {canZoom && <button type="button" aria-pressed={zoom} onClick={() => { setZoom(!zoom); setPoints([]); }}>
        {zoom ? (es ? "Planta completa" : "Whole plan") : (es ? "Ampliar espacio" : "Zoom to room")}
      </button>}
      <button type="button" aria-pressed={measure} onClick={() => { setMeasure(!measure); setPoints([]); }}>{es ? "Medir" : "Measure"}</button>
      {measure && <output>{points.length === 2 ? "≈ " + (distance(points[0],points[1]) / scale).toFixed(2) + " m" :
        points.length ? (es ? "Marca el final" : "Pick end") : (es ? "Marca el inicio" : "Pick start")}</output>}
    </div>
    <svg viewBox={view.join(" ")} aria-label={es ? "Mobiliario sobre el plano" : "Furniture over the plan"}
      style={{ cursor: measure ? "crosshair" : "pointer" }} onClick={event => {
        if (!measure) return;
        const matrix = event.currentTarget.getScreenCTM();
        if (!matrix) return;
        const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
        if (x < 0 || y < 0 || x > plan.width || y > plan.height) return;
        setPoints(previous => previous.length === 1 ? [previous[0], [x, y]] : [[x, y]]);
      }}>
      <image href={"data:image/png;base64," + plan.png} width={plan.width} height={plan.height} />
      {items.map(item => <polygon key={item.id} points={furnitureFootprint(item).map(pixel).join(" ")}
        onClick={() => { if (!measure) onSelect(item.id); }}
        fill={selectedId === item.id ? "#df612f" : "#267b73"} fillOpacity={opacity / 100}
        stroke={selectedId === item.id ? "#ab3710" : "#00534d"} strokeOpacity={opacity ? 1 : 0}
        strokeWidth={selectedId === item.id ? stroke * 2 : stroke}>
        <title>{item.label[language]} · {item.width.toFixed(2)} × {item.depth.toFixed(2)} m</title>
      </polygon>)}
      {!measure && zoom && canZoom && gaps.map(({start, end}, i) => {
        const [x, y] = pixel(start), [u, v] = pixel(end);
        return <g key={i} pointerEvents="none">
          <line x1={x} y1={y} x2={u} y2={v} stroke="#ac431c" strokeWidth={stroke * 2} />
          <text x={(x+u)/2} y={(y+v)/2 - stroke * 4} textAnchor="middle" fontSize={stroke * 12}
            fill="#8c3618" stroke="white" strokeWidth={stroke * 3} paintOrder="stroke">{Math.round(distance(start, end)*100)} cm</text>
        </g>;
      })}
      <polyline points={points.join(" ")} fill="none" stroke="#c34c19" strokeWidth={stroke * 2} />
      {points.map(([x,y],i) => <circle key={i} cx={x} cy={y} r={stroke * 3} fill="#c34c19" />)}
    </svg>
    <p>{es ? "Selecciona una huella para ver las medidas o usa Medir para estimar la distancia entre dos puntos del dibujo." :
      "Select a footprint to see dimensions or use Measure to estimate the distance between two points on the drawing."}</p>
  </details>;
}
