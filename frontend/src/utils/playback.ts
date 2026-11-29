/**
 * 由绝对时钟计算播放位置，并保证播放中永不回退。
 * 手动拖动/跳转会先暂停并创建新时钟，不受此限制。
 */
export function nextPlaybackTime(
  startPosition: number,
  startedAt: number,
  now: number,
  previousPosition: number,
  tMax: number,
): number {
  const elapsed = Math.max(0, (now - startedAt) / 1000);
  const candidate = Math.min(tMax, startPosition + elapsed);
  return Math.max(previousPosition, candidate);
}
