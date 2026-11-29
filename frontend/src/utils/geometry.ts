import type { ReplayFrame, VehicleSpec } from '../types';

export interface Camera {
  scale: number;
  offsetX: number;
  offsetY: number;
}

/** 二维事故世界坐标 → Three.js；竖直展示高度单独作为第三个参数。 */
export function worldToThree(x: number, y: number, height = 0): [number, number, number] {
  return [x, height, -y];
}

/** 取车身矩形的四个世界坐标角点（heading 为 +x 起逆时针角度）。 */
export function rectCorners(
  cx: number,
  cy: number,
  length: number,
  width: number,
  headingDeg: number,
): Array<[number, number]> {
  const h = (headingDeg * Math.PI) / 180;
  const fx = Math.cos(h);
  const fy = Math.sin(h);
  const lx = -Math.sin(h);
  const ly = Math.cos(h);
  const hl = length / 2;
  const hw = width / 2;
  return [
    [cx + hl * fx + hw * lx, cy + hl * fy + hw * ly],
    [cx + hl * fx - hw * lx, cy + hl * fy - hw * ly],
    [cx - hl * fx - hw * lx, cy - hl * fy - hw * ly],
    [cx - hl * fx + hw * lx, cy - hl * fy + hw * ly],
  ];
}

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** 根据所有帧、接触点与参考/模拟停位计算世界包围盒。 */
export function computeBounds(
  frames: ReplayFrame[],
  specs: Record<string, VehicleSpec> | undefined,
  extraPoints: Array<[number, number]> = [],
): Bounds {
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;
  let has = false;
  const grow = (x: number, y: number, r: number) => {
    minX = has ? Math.min(minX, x - r) : x - r;
    maxX = has ? Math.max(maxX, x + r) : x + r;
    minY = has ? Math.min(minY, y - r) : y - r;
    maxY = has ? Math.max(maxY, y + r) : y + r;
    has = true;
  };

  for (const frame of frames) {
    for (const [id, vehicle] of Object.entries(frame.vehicles)) {
      const spec = specs?.[id];
      const radius = spec ? Math.max(spec.length_m, spec.width_m) / 2 : 2.5;
      grow(vehicle.x_m, vehicle.y_m, radius);
    }
  }
  for (const [x, y] of extraPoints) grow(x, y, 0.6);
  grow(0, 0, 0.2); // 原点 O

  if (!has) {
    return { minX: -10, maxX: 10, minY: -5, maxY: 5 };
  }
  // 至少给一点纵向空间，避免退化为零宽
  const padX = Math.max((maxX - minX) * 0.08, 2);
  const padY = Math.max((maxY - minY) * 0.12, 1.5);
  return {
    minX: minX - padX,
    maxX: maxX + padX,
    minY: minY - padY,
    maxY: maxY + padY,
  };
}

export function makeCamera(bounds: Bounds, width: number, height: number, padding: number): Camera {
  const worldW = Math.max(bounds.maxX - bounds.minX, 0.001);
  const worldH = Math.max(bounds.maxY - bounds.minY, 0.001);
  const scale = Math.min((width - padding * 2) / worldW, (height - padding * 2) / worldH);
  const offsetX = (width - worldW * scale) / 2 - bounds.minX * scale;
  // y 轴翻转：世界 y 向上，画布 y 向下
  const offsetY = (height - worldH * scale) / 2 + bounds.maxY * scale;
  return { scale, offsetX, offsetY };
}

export function toScreen(cam: Camera, x: number, y: number): [number, number] {
  return [cam.offsetX + x * cam.scale, cam.offsetY - y * cam.scale];
}
