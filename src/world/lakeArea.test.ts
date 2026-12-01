// 湖の楕円の内外(world/lakeArea・research/LAKE_LORD.md §8-8)。
import { describe, it, expect } from 'vitest';
import { lakeContains, lakeEllipseK, clampIntoLake, lakeRayExit, LAKE_AREA_ASPECT } from './lakeArea';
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
