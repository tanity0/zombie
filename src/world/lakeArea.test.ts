// 湖の楕円の内外(world/lakeArea・research/LAKE_LORD.md §8-8)。
import { describe, it, expect } from 'vitest';
import { lakeContains, lakeEllipseK, clampIntoLake, lakeRayExit, LAKE_AREA_ASPECT, pushOutOfLake, lakeFearStep } from './lakeArea';
import { LAKE_ASPECT } from '../utils/lakeRare';

const LAKE = { cx: 100, cy: 50, r: 376 };

describe('湖の楕円', () => {
  it('縦横比は湖の絵(lakeRare)と同じ1本', () => {
    expect(LAKE_ASPECT).toBe(LAKE_AREA_ASPECT);
  });
  it('中心・縁・外', () => {
    expect(lakeContains(LAKE, 100, 50)).toBe(true);
    expect(lakeEllipseK(LAKE, 100 + 376, 50)).toBeCloseTo(1, 9);
    expect(lakeEllipseK(LAKE, 100, 50 + 188)).toBeCloseTo(1, 9);
    expect(lakeContains(LAKE, 100 + 377, 50)).toBe(false);
    expect(lakeContains(LAKE, 100, 50 + 189)).toBe(false);
  });
  it('margin で縁から外へ広げる(縦横とも同じ幅)', () => {
    expect(lakeContains(LAKE, 100 + 376 + 199, 50, 200)).toBe(true);
    expect(lakeContains(LAKE, 100, 50 + 188 + 199, 200)).toBe(true);
    expect(lakeContains(LAKE, 100, 50 + 188 + 201, 200)).toBe(false);
  });
  it('外の点は縁の内側へ寄せる・中の点はそのまま', () => {
    expect(clampIntoLake(LAKE, 120, 60)).toEqual({ x: 120, y: 60 });
    const q = clampIntoLake(LAKE, 2000, 50, 40);
    expect(q.y).toBeCloseTo(50, 9);
    expect(q.x).toBeCloseTo(100 + 336, 6);
  });
  it('中から向きへ進むと、内側の楕円の縁で止まる', () => {
    const p = lakeRayExit(LAKE, 100, 50, 1, 0, 50);
    expect(p.x).toBeCloseTo(100 + 326, 6);
    expect(p.y).toBeCloseTo(50, 6);
    const d = lakeRayExit(LAKE, 100, 50, 1, 1, 50);
    expect(lakeEllipseK(LAKE, d.x, d.y, -50)).toBeCloseTo(1, 6);
    expect(lakeRayExit(LAKE, 120, 60, 0, 0)).toEqual({ x: 120, y: 60 });
  });
});

describe('湖の外へ(社長指示2026-12-01「拾える物や敵も湖の中には湧かないようにして。敵は湖を怖がる」)', () => {
  it('pushOutOfLake: 中の点は縁(margin)の外へ・外の点はそのまま・中心ちょうどでも外へ', () => {
    for (const [x, y] of [[100, 50], [150, 60], [100 + 300, 50 - 100], [100 - 10, 50 + 150]] as const) {
      const q = pushOutOfLake(LAKE, x, y, 12);
      expect(lakeContains(LAKE, q.x, q.y, 12)).toBe(false);
      expect(lakeContains(LAKE, q.x, q.y, 20)).toBe(true); // 縁のすぐ外(遠くへ飛ばさない)
    }
    expect(pushOutOfLake(LAKE, 100 + 600, 50, 12)).toEqual({ x: 700, y: 50 });
  });
  it('lakeFearStep: 外→外はそのまま(飛び越える瞬間移動も通す)', () => {
    expect(lakeFearStep(LAKE, 100 - 500, 50, 100 + 500, 50, 14)).toEqual({ x: 600, y: 50 });
  });
  it('lakeFearStep: 外→中は縁で止まる。中心へ真っ直ぐ向かう敵は縁で足踏み・斜めに向かう敵は縁に沿って回り込む', () => {
    let x = 100 - 376 - 30, y = 50;
    for (let i = 0; i < 60; i++) { const q = lakeFearStep(LAKE, x, y, x + 3, y, 14); x = q.x; y = q.y; }
    expect(lakeContains(LAKE, x, y, 14)).toBe(false);
    expect(x).toBeLessThan(100 - 376);
    let x2 = 100 - 200, y2 = 50 - 188 - 20;
    const startX = x2;
    for (let i = 0; i < 80; i++) { const q = lakeFearStep(LAKE, x2, y2, x2 + 4, y2 + 2, 14); x2 = q.x; y2 = q.y; }
    expect(lakeContains(LAKE, x2, y2, 14)).toBe(false);
    expect(x2).toBeGreaterThan(startX + 150); // 縁に沿って進んだ
  });
  it('lakeFearStep: 湖が足元に湧いた(中に居た)敵は、深く入れず少しずつ岸へ出る', () => {
    let x = 100 + 100, y = 50 + 20;
    const k0 = lakeEllipseK(LAKE, x, y, 14);
    for (let i = 0; i < 400; i++) {
      const q = lakeFearStep(LAKE, x, y, x - 2, y, 14, 1.2);
      expect(lakeEllipseK(LAKE, q.x, q.y, 14)).toBeGreaterThanOrEqual(k0 - 1e-9);
      x = q.x; y = q.y;
    }
    expect(lakeContains(LAKE, x, y, 14)).toBe(false); // 岸へ上がった
  });
});
