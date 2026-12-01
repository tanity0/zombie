// 敵は湖を怖がる(utils/lakeFear・社長指示2026-12-01「敵は湖を怖がる」「ボスも湖には入れないでOK」)。
import { describe, it, expect } from 'vitest';
import { applyLakeFear, lakeFearExempt } from './lakeFear';
import { lakeContains, LAKE_FEAR_MARGIN_PX } from '../world/lakeArea';
import { setLakeClearing, setLakeClearingDry, clearLakeClearing, lakeFearNow } from '../world/lakeClearing';

const LAKE = { cx: 0, cy: 0, r: 752 };
const actor = (id: string, type: string, fx: number, fy: number) => ({ id, type, x: fx - 20, y: fy - 28, width: 40, height: 28, health: 10 });

describe('敵は湖を怖がる', () => {
  it('湖の主だけは怖がらない', () => {
    expect(lakeFearExempt('lake-lord')).toBe(true);
    expect(lakeFearExempt('zombie')).toBe(false);
    expect(lakeFearExempt('giantbat')).toBe(false); // ボス級も入らない
  });
  it('湖へ向かって歩く雑魚・ボスは縁で足を止める(前のフレームの足元と比べる)', () => {
    const prev = new Map<string, { x: number; y: number }>();
    let es = [actor('z', 'zombie', -800, 0), actor('b', 'giantbat', 0, -420)];
    applyLakeFear(es, LAKE, prev, 1 / 60); // 1フレーム目=前の足元を覚える
    for (let i = 0; i < 120; i++) {
      es = es.map(e => ({ ...e, x: e.x + (e.id === 'z' ? 4 : 0), y: e.y + (e.id === 'b' ? 4 : 0) })); // 湖の中心へ向かう
      const moved = applyLakeFear(es, LAKE, prev, 1 / 60);
      es = es.map(e => (moved.has(e.id) ? { ...e, ...moved.get(e.id)! } : e));
    }
    for (const e of es) expect(lakeContains(LAKE, e.x + e.width / 2, e.y + e.height, LAKE_FEAR_MARGIN_PX - 0.01)).toBe(false);
  });
  it('湖の主は湖の中を動ける・湖が無ければ何もしない(前の足元も捨てる)', () => {
    const prev = new Map<string, { x: number; y: number }>();
    const es = [actor('l', 'lake-lord', 0, 0)];
    expect(applyLakeFear(es, LAKE, prev, 1 / 60).size).toBe(0);
    prev.set('x', { x: 0, y: 0 });
    expect(applyLakeFear([actor('z', 'zombie', 0, 0)], null, prev, 1 / 60).size).toBe(0);
    expect(prev.size).toBe(0);
  });
  it('湖は干上がり始めたら見なくなる・新しいランで消える', () => {
    setLakeClearing(LAKE, 0);
    expect(lakeFearNow()).not.toBeNull();
    setLakeClearingDry();
    expect(lakeFearNow()).toBeNull();
    setLakeClearing(LAKE, 0);
    expect(lakeFearNow()).not.toBeNull();
    clearLakeClearing();
    expect(lakeFearNow()).toBeNull();
  });
});
