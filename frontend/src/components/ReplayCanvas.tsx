import { useEffect, useRef, useState } from 'react';
import type { Candidate, ReplayFrame, VehicleFrame, VehicleSpec } from '../types';
import { computeBounds, makeCamera, rectCorners, toScreen, type Camera } from '../utils/geometry';

interface ReplayCanvasProps {
  frames: ReplayFrame[];
  currentIndex: number;
  candidate: Candidate | null;
  specs: Record<string, VehicleSpec> | undefined;
  extraPoints: Array<[number, number]>;
}

const COLORS: Record<string, string> = {
  A: '#2563eb',
  B: '#ea7317',
};

function hexToRgba(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export default function ReplayCanvas({
  frames,
  currentIndex,
  candidate,
  specs,
  extraPoints,
}: ReplayCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 720, h: 440 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect;
      if (rect.width > 0 && rect.height > 0) {
        setSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(size.w * dpr));
    canvas.height = Math.max(1, Math.round(size.h * dpr));
    canvas.style.width = `${size.w}px`;
    canvas.style.height = `${size.h}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawScene(ctx, size.w, size.h, frames, currentIndex, candidate, specs, extraPoints);
  }, [size, frames, currentIndex, candidate, specs, extraPoints]);

  return (
    <div className="canvas-wrap" ref={wrapRef}>
      <canvas ref={canvasRef} data-testid="replay-canvas" aria-label="俯视回放画布" />
    </div>
  );
}

function drawScene(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  frames: ReplayFrame[],
  currentIndex: number,
  candidate: Candidate | null,
  specs: Record<string, VehicleSpec> | undefined,
  extraPoints: Array<[number, number]>,
) {
  ctx.clearRect(0, 0, width, height);

  const points: Array<[number, number]> = [...extraPoints];
  if (candidate) points.push(candidate.contact_xy_m);

  const bounds = computeBounds(frames, specs, points);
  const cam = makeCamera(bounds, width, height, 44);

  // 工作区背景
  ctx.fillStyle = '#f1f4f6';
  ctx.fillRect(0, 0, width, height);

  drawGrid(ctx, cam, width, height);
  drawRoad(ctx, cam, width, height, bounds);
  drawAxes(ctx, cam, width, height, bounds);

  const frame = frames[currentIndex];
  if (frame) {
    drawTrajectories(ctx, cam, frames, currentIndex);
  }

  // 接触点
  if (candidate) {
    drawContact(ctx, cam, candidate.contact_xy_m);
  }

  // 车辆（当前帧）
  if (frame) {
    const ids = Object.keys(frame.vehicles).sort();
    for (const id of ids) {
      drawVehicle(ctx, cam, id, frame.vehicles[id], specs?.[id]);
      drawBraking(
        ctx,
        cam,
        frame.vehicles[id],
        frames[currentIndex - 1]?.vehicles[id],
        specs?.[id],
      );
    }
  }

  drawScaleBar(ctx, cam, width, height);
}

function drawGrid(ctx: CanvasRenderingContext2D, cam: Camera, width: number, height: number) {
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 1;
  // 世界坐标每 1 m 画线
  const step = 1;
  const leftWorld = (0 - cam.offsetX) / cam.scale;
  const rightWorld = (width - cam.offsetX) / cam.scale;
  const topWorld = (cam.offsetY - 0) / cam.scale;
  const bottomWorld = (cam.offsetY - height) / cam.scale;
  for (let x = Math.floor(leftWorld / step) * step; x <= rightWorld; x += step) {
    const [sx] = toScreen(cam, x, 0);
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, height);
    ctx.stroke();
  }
  for (let y = Math.floor(bottomWorld / step) * step; y <= topWorld; y += step) {
    const [, sy] = toScreen(cam, 0, y);
    ctx.beginPath();
    ctx.moveTo(0, sy);
    ctx.lineTo(width, sy);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRoad(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  width: number,
  height: number,
  bounds: { minY: number; maxY: number },
) {
  const halfRoad = Math.max(3.2, Math.min(Math.abs(bounds.minY), Math.abs(bounds.maxY)) * 0.9);
  const [topX, topY] = toScreen(cam, 0, halfRoad);
  const [botX, botY] = toScreen(cam, 0, -halfRoad);
  const yTop = Math.min(topY, botY);
  const yBot = Math.max(topY, botY);

  ctx.save();
  const grad = ctx.createLinearGradient(0, yTop, 0, yBot);
  grad.addColorStop(0, '#e9edf1');
  grad.addColorStop(0.5, '#eef2f5');
  grad.addColorStop(1, '#e9edf1');
  ctx.fillStyle = grad;
  ctx.fillRect(0, yTop, width, yBot - yTop);

  // 道路边缘
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, yTop);
  ctx.lineTo(width, yTop);
  ctx.moveTo(0, yBot);
  ctx.lineTo(width, yBot);
  ctx.stroke();

  // 车道边虚线
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([14, 12]);
  ctx.beginPath();
  ctx.moveTo(0, yTop + 6);
  ctx.lineTo(width, yTop + 6);
  ctx.moveTo(0, yBot - 6);
  ctx.lineTo(width, yBot - 6);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawAxes(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  width: number,
  height: number,
  bounds: { minX: number; maxX: number; maxY: number },
) {
  const [ox, oy] = toScreen(cam, 0, 0);
  ctx.save();
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.55)';
  ctx.fillStyle = 'rgba(51, 65, 85, 0.75)';
  ctx.lineWidth = 1.4;

  // +x 轴
  const xEndX = Math.min(width - 16, ox + (bounds.maxX) * cam.scale);
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(xEndX, oy);
  ctx.stroke();
  drawArrowHead(ctx, xEndX, oy, 0);
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText('x (m)', xEndX - 32, oy - 6);

  // +y 轴
  const yEndY = Math.max(16, oy - bounds.maxY * cam.scale);
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox, yEndY);
  ctx.stroke();
  drawArrowHead(ctx, ox, yEndY, -Math.PI / 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('y (m)', ox + 8, yEndY);

  // O 点
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(ox, oy, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('O', ox + 6, oy + 4);
  ctx.restore();
}

function drawArrowHead(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number) {
  const size = 7;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-size, -size * 0.55);
  ctx.lineTo(-size, size * 0.55);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTrajectories(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  frames: ReplayFrame[],
  currentIndex: number,
) {
  const ids = new Set<string>();
  frames.forEach((f) => Object.keys(f.vehicles).forEach((id) => ids.add(id)));

  for (const id of ids) {
    const color = COLORS[id] ?? '#64748b';
    const pts = frames
      .map((f) => f.vehicles[id])
      .filter(Boolean)
      .map((v) => toScreen(cam, v.x_m, v.y_m));

    if (pts.length < 2) continue;

    // 完整轨迹（淡虚线）
    ctx.save();
    ctx.strokeStyle = hexToRgba(color, 0.28);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.stroke();
    ctx.restore();

    // 已播放轨迹（实线）
    const upTo = Math.min(currentIndex, pts.length - 1);
    if (upTo >= 1) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(color, 0.85);
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i <= upTo; i += 1) {
        const [px, py] = pts[i];
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    }
  }
}

function drawContact(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  contact: [number, number],
) {
  const [cx, cy] = toScreen(cam, contact[0], contact[1]);
  ctx.save();
  ctx.strokeStyle = '#dc2626';
  ctx.fillStyle = 'rgba(220, 38, 38, 0.14)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // 十字
  ctx.beginPath();
  ctx.moveTo(cx - 7, cy);
  ctx.lineTo(cx + 7, cy);
  ctx.moveTo(cx, cy - 7);
  ctx.lineTo(cx, cy + 7);
  ctx.stroke();
  // 标签
  ctx.fillStyle = '#b91c1c';
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText('首次接触', cx + 10, cy - 2);
  ctx.restore();
}

function drawVehicle(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  id: string,
  vehicle: { x_m: number; y_m: number; heading_deg: number; speed_mps: number },
  spec: VehicleSpec | undefined,
) {
  const color = COLORS[id] ?? '#64748b';
  const length = spec?.length_m ?? 4.5;
  const width = spec?.width_m ?? 1.8;
  const corners = rectCorners(vehicle.x_m, vehicle.y_m, length, width, vehicle.heading_deg).map(
    ([wx, wy]) => toScreen(cam, wx, wy),
  );

  ctx.save();
  ctx.beginPath();
  corners.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();
  ctx.fillStyle = hexToRgba(color, 0.22);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // 车头朝向标记：第一、二角点之间为车头端
  ctx.beginPath();
  ctx.moveTo(corners[0][0], corners[0][1]);
  ctx.lineTo(corners[1][0], corners[1][1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.stroke();

  // 中心标签圆
  const [cx, cy] = toScreen(cam, vehicle.x_m, vehicle.y_m);
  const r = Math.max(9, Math.min(15, cam.scale * 0.55));
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${Math.round(r * 1.05)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(id, cx, cy + 0.5);

  // 速度标签
  ctx.fillStyle = hexToRgba(color, 0.95);
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`${vehicle.speed_mps.toFixed(2)} m/s`, cx, cy + r + 4);

  // 中心坐标
  ctx.fillStyle = hexToRgba(color, 0.72);
  ctx.font = '500 10px system-ui, sans-serif';
  ctx.fillText(
    `中心 (${vehicle.x_m.toFixed(2)}, ${vehicle.y_m.toFixed(2)})`,
    cx,
    cy + r + 19,
  );
  ctx.restore();
}

function drawBraking(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  vehicle: VehicleFrame,
  previous: VehicleFrame | undefined,
  spec: VehicleSpec | undefined,
) {
  const decel = vehicle.brake_decel_mps2 ?? 0;
  if (decel <= 0) return;

  const [cx, cy] = toScreen(cam, vehicle.x_m, vehicle.y_m);
  const length = spec?.length_m ?? 4.5;
  const bodyWidth = spec?.width_m ?? 1.8;
  const heading = (vehicle.heading_deg * Math.PI) / 180;
  const fx = Math.cos(heading);
  const fy = Math.sin(heading);

  ctx.save();
  // 车顶俯视中的红色尾灯，仅表示本帧正在施加制动，不表示真实灯况观测。
  ctx.fillStyle = '#ef4444';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  for (const side of [-1, 1]) {
    const rearX = vehicle.x_m - fx * (length / 2) + -fy * side * bodyWidth * 0.32;
    const rearY = vehicle.y_m - fy * (length / 2) + fx * side * bodyWidth * 0.32;
    const [sx, sy] = toScreen(cam, rearX, rearY);
    ctx.beginPath();
    ctx.arc(sx, sy, 3.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (previous) {
    // 用相邻帧位移确定运动方向，制动箭头始终与其相反；即使碰后倒退也不误判。
    const dx = vehicle.x_m - previous.x_m;
    const dy = vehicle.y_m - previous.y_m;
    const distance = Math.hypot(dx, dy);
    if (distance > 1e-7) {
      const motionX = dx / distance;
      const motionY = -dy / distance; // 世界 y 向上，屏幕 y 向下
      const arrowY = cy - (bodyWidth * cam.scale) / 2 - 12;
      const startX = cx + motionX * 19;
      const startY = arrowY + motionY * 19;
      const endX = cx - motionX * 19;
      const endY = arrowY - motionY * 19;
      ctx.strokeStyle = '#dc2626';
      ctx.fillStyle = '#dc2626';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.lineTo(endX, endY);
      ctx.stroke();
      drawArrowHead(ctx, endX, endY, Math.atan2(-motionY, -motionX));
    }
  }
  ctx.restore();
}

function drawScaleBar(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  width: number,
  height: number,
) {
  const barMeters = 2;
  const barPx = barMeters * cam.scale;
  const x = 16;
  const y = height - 20;
  ctx.save();
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.fillStyle = 'rgba(15, 23, 42, 0.7)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + barPx, y);
  ctx.moveTo(x, y - 4);
  ctx.lineTo(x, y + 4);
  ctx.moveTo(x + barPx, y - 4);
  ctx.lineTo(x + barPx, y + 4);
  ctx.stroke();
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`${barMeters} m`, x, y - 6);
  ctx.restore();
}
