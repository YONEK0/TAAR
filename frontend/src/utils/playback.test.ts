import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPlaybackTime } from './playback.ts';

test('连续播放时间只前进，不受旧位置回写影响', () => {
  const start = 0;
  const startedAt = 10_000;
  let previous = start;
  for (const now of [10_000, 10_033, 10_066, 10_100, 10_500, 11_000]) {
    const next = nextPlaybackTime(start, startedAt, now, previous, 2.33);
    assert.ok(next >= previous, `${previous} -> ${next} 出现回退`);
    previous = next;
  }
  assert.ok(Math.abs(previous - 1) < 1e-9);
});

test('时钟回拨或旧候选值不会使进度条回缩', () => {
  assert.equal(nextPlaybackTime(0.8, 1000, 900, 0.95, 2.33), 0.95);
  assert.equal(nextPlaybackTime(0, 1000, 1050, 0.9, 2.33), 0.9);
});

test('到达末帧后钳制在 tMax', () => {
  assert.equal(nextPlaybackTime(0, 1000, 9000, 2.1, 2.33), 2.33);
  assert.equal(nextPlaybackTime(2.33, 1000, 2000, 2.33, 2.33), 2.33);
});
