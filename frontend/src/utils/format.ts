import type { CaseSource, Phase, ReplayStatus, VehicleFrame, VehicleSpec } from '../types';

export function mpsToKph(mps: number): number {
  return mps * 3.6;
}

export function fmtNum(value: number | null | undefined, digits = 2): string {
  if (value == null || Number.isNaN(value)) return '—';
  return value.toFixed(digits);
}

/** 速度展示：m/s + km/h，未知返回「未知」。 */
export function fmtSpeed(mps: number | null | undefined): string {
  if (mps == null || Number.isNaN(mps)) return '未知';
  return `${mps.toFixed(2)} m/s · ${(mps * 3.6).toFixed(1)} km/h`;
}

export function fmtSpeedShort(mps: number | null | undefined): string {
  if (mps == null || Number.isNaN(mps)) return '未知';
  return `${mps.toFixed(2)} m/s`;
}

export function fmtCoord(xy: [number, number] | null | undefined): string {
  if (!xy) return '未知';
  return `(${xy[0].toFixed(2)}, ${xy[1].toFixed(2)}) m`;
}

export const PHASE_LABEL: Record<Phase, string> = {
  approach: '接近',
  contact: '接触',
  post_contact: '碰后',
};

export function phaseLabel(phase: Phase | undefined | null): string {
  if (!phase) return '—';
  return PHASE_LABEL[phase] ?? phase;
}

export function sourceLabel(source: CaseSource | null | undefined): string {
  switch (source) {
    case 'fixture':
      return '内置演示 · 预设候选';
    case 'vlm':
      return '模型推断';
    case 'manual':
      return '人工导入';
    default:
      return '待模型推断';
  }
}

export function sourceTone(source: CaseSource | null | undefined): string {
  switch (source) {
    case 'fixture':
      return 'tone-fixture';
    case 'vlm':
      return 'tone-vlm';
    case 'manual':
      return 'tone-manual';
    default:
      return 'tone-pending';
  }
}

export const STATUS_LABEL: Record<ReplayStatus, string> = {
  ready: '回放可用',
  insufficient_data: '材料不足',
  geometry_conflict: '几何冲突',
  unsupported_scenario: '场景不受支持',
};

export function vehicleLabel(id: string): string {
  return `车 ${id}`;
}

/** 纵向净车距（A 前保险杠 → B 后保险杠）与接近速度（A 相对 B）。 */
export function gapAndClosing(
  frame: { vehicles: Record<string, VehicleFrame> } | null,
  specs: Record<string, VehicleSpec> | undefined,
): { gap: number; closing: number } | null {
  if (!frame) return null;
  const a = frame.vehicles.A;
  const b = frame.vehicles.B;
  if (!a || !b) return null;
  const lenA = specs?.A?.length_m ?? 4.5;
  const lenB = specs?.B?.length_m ?? 4.5;
  const hA = (a.heading_deg * Math.PI) / 180;
  const hB = (b.heading_deg * Math.PI) / 180;
  const fAx = Math.cos(hA);
  const fAy = Math.sin(hA);
  const fBx = Math.cos(hB);
  const fBy = Math.sin(hB);
  // A 车头点
  const afx = a.x_m + fAx * (lenA / 2);
  const afy = a.y_m + fAy * (lenA / 2);
  // B 车尾点
  const brx = b.x_m - fBx * (lenB / 2);
  const bry = b.y_m - fBy * (lenB / 2);
  // 沿 A 前进方向投影得到纵向间距
  const gap = (brx - afx) * fAx + (bry - afy) * fAy;
  const closing = a.speed_mps - b.speed_mps;
  return { gap, closing };
}
