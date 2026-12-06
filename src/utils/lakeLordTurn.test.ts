import { describe, it, expect } from 'vitest';
import { lakeLordTurnLook, LAKE_LORD_TURN_MS, LAKE_LORD_TURN_LEAN } from './lakeLordScript';

// 湖の主の振り向き(社長指示2026-12-02「斜めにしつつ、慣性入れて振り向く」)。
describe('湖の主の振り向き', () => {
  it('始まりは元の向き・傾き0、終わりは新しい向き・傾き0', () => {
    expect(lakeLordTurnLook(0).face).toBeCloseTo(0, 5);
    expect(lakeLordTurnLook(0).lean).toBeCloseTo(0, 5);
    expect(lakeLordTurnLook(LAKE_LORD_TURN_MS)).toEqual({ face: 1, lean: 0 });
  });
  it('出だしはゆっくり(溜め)・途中で行き過ぎてから戻る(慣性)', () => {
    expect(lakeLordTurnLook(LAKE_LORD_TURN_MS * 0.15).face).toBeLessThan(0.1);
    let max = 0;
    for (let ms = 0; ms <= LAKE_LORD_TURN_MS; ms += 5) max = Math.max(max, lakeLordTurnLook(ms).face);
    expect(max).toBeGreaterThan(1);
    expect(max).toBeLessThanOrEqual(1.06 + 1e-9);
  });
  it('返す途中で新しい向きへ倒れ、最後に少し揺り戻す', () => {
    let maxLean = 0, minLean = 0;
    for (let ms = 0; ms <= LAKE_LORD_TURN_MS; ms += 5) { const l = lakeLordTurnLook(ms).lean; maxLean = Math.max(maxLean, l); minLean = Math.min(minLean, l); }
    expect(maxLean).toBeCloseTo(LAKE_LORD_TURN_LEAN, 2);
    expect(minLean).toBeLessThan(0);
    expect(minLean).toBeGreaterThan(-LAKE_LORD_TURN_LEAN * 0.5);
  });
});

import { lakeLordDashWanderEnd, LAKE_LORD_DASH_TURN_MIN, LAKE_LORD_DASH_TURN_MAX } from './lakeLordScript';
// 突進の縦横無尽の1本(社長指示2026-12-02「端から端まで縦横無尽・最後の一発はプレイヤーの方」)。
describe('湖の主の突進(縦横無尽の本)', () => {
  const lake = { cx: 0, cy: 0, r: 1000 };
  const id = (p: { x: number; y: number }) => p;
  it('前の向きから曲がる(同じ線を往復しない)', () => {
    let seed = 1; const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let k = 0; k < 40; k++) {
      const from = { x: (rng() - 0.5) * 600, y: (rng() - 0.5) * 300 };
      const prev = { x: 1, y: 0 };
      const to = lakeLordDashWanderEnd(lake, from, prev, rng, id);
      const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy);
      const deg = Math.acos((dx * prev.x + dy * prev.y) / len) * 180 / Math.PI;
      expect(deg).toBeGreaterThanOrEqual(LAKE_LORD_DASH_TURN_MIN - 1e-6);
      expect(deg).toBeLessThanOrEqual(LAKE_LORD_DASH_TURN_MAX + 1e-6);
    }
  });
  it('置ける所に寄せた後で長く走れる本を選ぶ(短い本を選ばない)', () => {
    const rng = () => 0.5;
    const from = { x: 0, y: 0 };
    const to = lakeLordDashWanderEnd(lake, from, null, rng, id);
    expect(Math.hypot(to.x, to.y)).toBeGreaterThan(400); // 湖の半径の大半を走る
  });
});
