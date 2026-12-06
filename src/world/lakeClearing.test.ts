// ステージ4の湖に沈める置き物(world/lakeClearing・社長指示2026-12-01「湖にはオブジェクトを置かないでください。沈めてください。」)。
import { describe, it, expect, afterEach } from 'vitest';
import { pickLakeSunk, lakeSinkStartMs, lakeSinkK, setLakeClearing, clearLakeClearing, isLakeCleared, LAKE_SINK_MS } from './lakeClearing';
import { treesInRegion, treesSunkByLake } from './trees';
import { cityPropsInRegion, cityPropsSunkByLake } from './cityProps';
import { lakeContains } from './lakeArea';
import { LAKE_APPEAR_MS, LAKE_RADIUS_X } from '../utils/lakeRare';

const LAKE = { cx: 1200, cy: 900, r: LAKE_RADIUS_X };
afterEach(() => clearLakeClearing());

describe('楕円の中の置き物を選ぶ', () => {
  it('足元が楕円の中の物だけ', () => {
    const items = [
      { id: 'c', footX: 1200, footY: 900 }, { id: 'edge', footX: 1200 + LAKE_RADIUS_X - 6, footY: 900 },
      { id: 'out', footX: 1200, footY: 900 + LAKE_RADIUS_X / 2 + 30 }, { id: 'far', footX: 0, footY: 0 },
    ];
    expect(pickLakeSunk(items, LAKE).map(p => p.id)).toEqual(['c', 'edge']);
  });
});

describe('沈む時刻', () => {
  it('中心に近い物ほど早く沈み始め、湖が広がり切るまでに沈み切る', () => {
    const c = lakeSinkStartMs(LAKE, 1200, 900, LAKE_APPEAR_MS);
    const e = lakeSinkStartMs(LAKE, 1200 + LAKE_RADIUS_X, 900, LAKE_APPEAR_MS);
    expect(c).toBe(0);
    expect(e).toBeGreaterThan(c);
    expect(e + LAKE_SINK_MS).toBeLessThanOrEqual(LAKE_APPEAR_MS);
  });
  it('沈み方は加速→減速(0→1・単調)', () => {
    expect(lakeSinkK(0, 0)).toBe(0);
    expect(lakeSinkK(LAKE_SINK_MS, 0)).toBe(1);
    let prev = 0;
    for (let t = 0; t <= LAKE_SINK_MS; t += 25) { const k = lakeSinkK(t, 0); expect(k).toBeGreaterThanOrEqual(prev); prev = k; }
    expect(lakeSinkK(25, 0)).toBeLessThan(25 / LAKE_SINK_MS); // 出だしはゆっくり
  });
});

describe('湖が湧いた後(描画・当たり判定・湧き回避が同じ1点で消える)', () => {
  it('湖の中の木・置物は欠番になり、湖の外の物は残る。ランが終われば戻る', () => {
    const bbox = [LAKE.cx - LAKE_RADIUS_X - 100, LAKE.cy - LAKE_RADIUS_X / 2 - 100, LAKE.cx + LAKE_RADIUS_X + 100, LAKE.cy + LAKE_RADIUS_X / 2 + 100] as const;
    const before = treesInRegion(...bbox);
    const sunk = treesSunkByLake(LAKE);
    setLakeClearing(LAKE, 0);
    expect(isLakeCleared(LAKE.cx, LAKE.cy)).toBe(true);
    const after = treesInRegion(...bbox);
    for (const t of after) expect(lakeContains(LAKE, t.footX, t.footY)).toBe(false);
    expect(after.length).toBe(before.length - sunk.length);
    for (const p of cityPropsInRegion('snow', ...bbox)) expect(lakeContains(LAKE, p.footX, p.footY)).toBe(false);
    void cityPropsSunkByLake;
    clearLakeClearing();
    expect(treesInRegion(...bbox).length).toBe(before.length);
  });
});
