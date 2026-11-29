import { useEffect, useRef, useState } from 'react';
import type { Candidate, ReplayFrame, VehicleFrame, VehicleSpec } from '../types';
import { computeBounds } from '../utils/geometry';

interface ReplaySideCanvasProps {
  frames: ReplayFrame[];
  currentIndex: number;
  candidate: Candidate | null;
  specs: Record<string, VehicleSpec> | undefined;
  extraPoints: Array<[number, number]>;
}

const COLORS: Record<string, string> = { A: '#2563eb', B: '#ea7317' };
const DISPLAY_HEIGHT_M = 1.5;

/** 二维工程侧视：x 使用真实比例，车高仅为展示假设。 */
export default function ReplaySideCanvas({
  frames,
  currentIndex,
  candidate,
  specs,
  extraPoints,
}: ReplaySideCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 720, h: 440 });

  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ w: Math.round(width), h: Math.round(height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    canvas.style.width = `${size.w}px`;
    canvas.style.height = `${size.h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawSide(ctx, size.w, size.h, frames, currentIndex, candidate, specs, extraPoints);
  }, [size, frames, currentIndex, candidate, specs, extraPoints]);

  return (
    <div className="canvas-wrap" ref={wrapRef}>
      <canvas ref={canvasRef} data-testid="replay-side-canvas" aria-label="二维侧视回放画布" />
    </div>
  );
}

function drawSide(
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
  const bounds = computeBounds(frames, specs, [
    ...extraPoints,
    ...(candidate ? [candidate.contact_xy_m] : []),
  ]);
  const span = Math.max(bounds.maxX - bounds.minX, 1);
  const scale = Math.max(2, (width - 96) / span);
  const offsetX = (width - span * scale) / 2 - bounds.minX * scale;
  const groundY = height * 0.67;
  const sx = (x: number) => offsetX + x * scale;

  const background = ctx.createLinearGradient(0, 0, 0, height);
  background.addColorStop(0, '#eef4f6');
  background.addColorStop(1, '#dfe8e7');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(100, 116, 139, 0.14)';
  ctx.lineWidth = 1;
  for (let x = Math.floor(bounds.minX); x <= bounds.maxX; x += 2) {
    ctx.beginPath();
    ctx.moveTo(sx(x), 52);
    ctx.lineTo(sx(x), groundY + 34);
    ctx.stroke();
  }

  ctx.fillStyle = '#56656b';
  ctx.fillRect(0, groundY, width, 30);
  ctx.fillStyle = '#9aaba7';
  ctx.fillRect(0, groundY + 30, width, height - groundY - 30);
  ctx.fillStyle = '#e7eeeb';
  ctx.fillRect(0, groundY, width, 3);

  for (const [x] of extraPoints) {
    ctx.strokeStyle = 'rgba(13, 148, 136, 0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx(x), groundY - 6);
    ctx.lineTo(sx(x), groundY + 20);
    ctx.stroke();
  }

  if (candidate) {
    const x = sx(candidate.contact_xy_m[0]);
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, groundY - 82);
    ctx.lineTo(x, groundY + 22);
    ctx.stroke();
    ctx.fillStyle = '#b91c1c';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('首次接触', x + 6, groundY - 72);
  }

  const frame = frames[currentIndex];
  const previous = frames[currentIndex - 1];
  if (!frame) return;
  for (const id of Object.keys(frame.vehicles).sort()) {
    const color = COLORS[id] ?? '#64748b';
    const points = frames.map((item) => sx(item.vehicles[id]?.x_m ?? 0));
    ctx.strokeStyle = `${color}55`;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    points.forEach((x, index) => index === 0 ? ctx.moveTo(x, groundY + 12) : ctx.lineTo(x, groundY + 12));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = color;
    ctx.beginPath();
    points.slice(0, currentIndex + 1).forEach((x, index) => index === 0 ? ctx.moveTo(x, groundY + 12) : ctx.lineTo(x, groundY + 12));
    ctx.stroke();

    drawSideVehicle(
      ctx,
      sx(frame.vehicles[id].x_m),
      groundY,
      scale,
      id,
      frame.vehicles[id],
      previous?.vehicles[id],
      specs?.[id],
    );
  }

  ctx.fillStyle = '#475569';
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('侧视 · x 方向真实比例', 16, height - 55);
  ctx.fillStyle = '#64748b';
  ctx.font = '500 10px system-ui, sans-serif';
  ctx.fillText(`车高 ${DISPLAY_HEIGHT_M.toFixed(1)} m 为展示假设`, 16, height - 39);

  const bar = 2 * scale;
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(16, height - 20);
  ctx.lineTo(16 + bar, height - 20);
  ctx.moveTo(16, height - 25);
  ctx.lineTo(16, height - 15);
  ctx.moveTo(16 + bar, height - 25);
  ctx.lineTo(16 + bar, height - 15);
  ctx.stroke();
  ctx.fillStyle = '#475569';
  ctx.fillText('2 m', 16, height - 29);
}

function drawSideVehicle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  groundY: number,
  scale: number,
  id: string,
  vehicle: VehicleFrame,
  previous: VehicleFrame | undefined,
  spec: VehicleSpec | undefined,
) {
  const color = COLORS[id] ?? '#64748b';
  const length = (spec?.length_m ?? 4.5) * scale;
  const wheelRadius = Math.max(3, 0.31 * scale);
  const bodyHeight = 0.68 * scale;
  const cabinHeight = 0.62 * scale;
  const bodyBottom = groundY - wheelRadius * 1.45;
  const bodyTop = bodyBottom - bodyHeight;

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(cx - length / 2, bodyTop, length, bodyHeight, Math.min(6, bodyHeight / 3));
  ctx.fill();

  const cabinLength = length * 0.52;
  const cabinX = cx - cabinLength / 2 - length * 0.04;
  ctx.fillStyle = '#b9d8e2';
  ctx.strokeStyle = '#eaf4f7';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(cabinX, bodyTop - cabinHeight, cabinLength, cabinHeight, 3);
  ctx.fill();
  ctx.stroke();

  for (const x of [cx - length * 0.31, cx + length * 0.31]) {
    ctx.fillStyle = '#172126';
    ctx.beginPath();
    ctx.arc(x, groundY - wheelRadius, wheelRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.arc(x, groundY - wheelRadius, wheelRadius * 0.38, 0, Math.PI * 2);
    ctx.fill();
  }

  const braking = (vehicle.brake_decel_mps2 ?? 0) > 0;
  if (braking) {
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(cx - length / 2 - 2, bodyTop + bodyHeight * 0.35, 4, Math.max(4, bodyHeight * 0.28));
    if (previous) {
      const direction = Math.sign(vehicle.x_m - previous.x_m);
      if (direction !== 0) {
        const startX = cx + direction * length * 0.3;
        const endX = cx - direction * length * 0.3;
        const arrowY = bodyTop - cabinHeight - 27;
        ctx.strokeStyle = '#dc2626';
        ctx.fillStyle = '#dc2626';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(startX, arrowY);
        ctx.lineTo(endX, arrowY);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(endX, arrowY);
        ctx.lineTo(endX + direction * 7, arrowY - 4);
        ctx.lineTo(endX + direction * 7, arrowY + 4);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  ctx.fillStyle = color;
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(id, cx, bodyTop - cabinHeight - 38);
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillText(`${vehicle.speed_mps.toFixed(2)} m/s`, cx, groundY + 52);
}
