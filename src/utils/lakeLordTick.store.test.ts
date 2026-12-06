// 湖の主の浮上・潜行・崩し・突き上げで、本体の位置(立ち絵の足元=泳ぐ姿の足元)が飛ばないことを、制御を実際に回して固める。
// 社長指示2026-12-01「遠くにいたのに、いきなりワープして違うところから浮上してくる。ちゃんと位置関係連動して。」
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../audio/audioManager', () => ({ playSfx: () => {}, playSfxLayers: () => {} }));
import { useGameStore } from '../store/gameStore';
import { spawnEnemyAt } from './enemyUtils';
import { runLakeLordTick, createLakeLordTickState } from './lakeLordTick';
import {
  createLakeLordFields, lakeLordBodyExposed, LAKE_LORD_TYPE, LAKE_LORD_HIT_W, LAKE_LORD_HIT_H, LAKE_LORD_SWIM_SPEED_UPPER,
  LAKE_LORD_DASH_SPEED, lakeLordCorpseBox, lakeLordUpperApproach, lakeLordSurfaceFits, LAKE_LORD_SURFACE_FIT_PX,
} from './lakeLordScript';
import type { Enemy } from '../types/game';
import { brawlerLiftClass } from './brawlerCombo';

const DT = 1 / 60;
type Pt = { x: number; y: number };

/** 湖を置き、主を潜ったまま出し、プレイヤーを湖の中に置く(交戦)。camX で画面を湖の横へずらせる。 */
const setup = (camDx: number) => {
  useGameStore.getState().resetGame('warrior');
  const st = useGameStore.getState();
  const lake = { cx: 2000, cy: 1400, r: 700, at: 0 };
  const pl = st.player;
  useGameStore.setState({
    lake,
    player: { ...pl, x: lake.cx - pl.width / 2, y: lake.cy - pl.height / 2, health: 1e9, maxHealth: 1e9 },
    camera: { x: lake.cx + camDx - st.gameBounds.width / 2, y: lake.cy - st.gameBounds.height * 0.6 },
    viewZoom: 1,
  });
  const e = spawnEnemyAt(LAKE_LORD_TYPE, lake.cx - 50, lake.cy - 28, 0);
  e.health = 1e9; e.maxHealth = 1e9; e.fixed = true; e.dormant = false;
  e.lakeLord = createLakeLordFields(lake, 0, () => 0.1); // 湖の左寄り(画面の外になりやすい所)から泳ぎ出す
  useGameStore.setState(s => ({ enemies: [...s.enemies.filter(q => q.type !== LAKE_LORD_TYPE), e] }));
  return lake;
};
const lord = (): Enemy => useGameStore.getState().enemies.find(q => q.type === LAKE_LORD_TYPE)!;
const bodyOf = (e: Enemy): Pt => e.lakeLord!.body ?? { x: e.x + e.width / 2, y: e.y + e.height / 2 };

/** 制御を回して、段の変わり目ごとの本体の位置の飛び(1フレームの移動を除いた分)を集める。 */
const run = (ms: number, hook?: (gt: number) => void) => {
  const s = createLakeLordTickState();
  const jumps: { from: string; to: string; d: number; gt: number }[] = [];
  let prev: { ph: string; b: Pt } | null = null;
  for (let gt = 0; gt <= ms; gt += DT * 1000) {
    useGameStore.setState({ gameTime: gt });
    hook?.(gt);
    const lake = useGameStore.getState().lake!;
    runLakeLordTick(lord(), lake, s, gt, DT, 1_000_000 + gt, false);
    const e = lord();
    const ll = e.lakeLord!;
    const b = bodyOf(e);
    // 水上の間は当たりの箱の足元=本体の足元(立ち絵はこの箱の足元に描かれる)。
    if (lakeLordBodyExposed(ll.phase)) {
      expect(e.x + e.width / 2).toBeCloseTo(b.x, 6);
      expect(e.y + e.height).toBeCloseTo(b.y + LAKE_LORD_HIT_H / 2, 6);
    }
    if (prev && prev.ph !== ll.phase) {
      // 1フレームで動ける最大(泳ぐ速さ・突進の速さの上限)を超えた分=飛び。
      const step = Math.max(LAKE_LORD_SWIM_SPEED_UPPER, LAKE_LORD_DASH_SPEED) * DT;
      jumps.push({ from: prev.ph, to: ll.phase, d: Math.max(0, Math.hypot(b.x - prev.b.x, b.y - prev.b.y) - step), gt });
    }
    prev = { ph: ll.phase, b };
  }
  return jumps;
};

describe('湖の主: 浮上・潜行の前後で本体の位置が飛ばない(泳ぐ姿の居る所から出る・潜る)', () => {
  beforeEach(() => { vi.spyOn(Math, 'random').mockImplementation((() => { let k = 0.137; return () => (k = (k * 9301 + 0.49297) % 1); })()); });

  it('画面が湖の横にずれていても(泳ぐ姿が画面の外)、浮上・潜行・突き上げの前後の飛びは0', () => {
    setup(500);
    const jumps = run(90_000);
    const surf = jumps.filter(j => ['rise', 'uprise', 'stun'].includes(j.to));
    const sinks = jumps.filter(j => j.from === 'sink' && j.to === 'sub');
    expect(surf.length).toBeGreaterThan(2); // 浮上が何度か起きている
    expect(sinks.length).toBeGreaterThan(0);
    for (const j of [...surf, ...sinks]) expect(j.d, `${j.from}→${j.to} @${Math.round(j.gt)}`).toBeLessThan(1e-6);
  });

  it('崩し(強制の浮上)も、泳いでいたその場から(待たない・寄せない)', () => {
    setup(-400);
    let stunned = false;
    const jumps = run(30_000, gt => {
      if (!stunned && gt > 4000) {
        const e = lord();
        if (e.lakeLord!.phase === 'sub') {
          stunned = true;
          useGameStore.setState(s => ({ enemies: s.enemies.map(q => q.id === e.id ? { ...q, stunUntil: gt + 2500 } : q) }));
        }
      }
    });
    const st = jumps.filter(j => j.to === 'stun');
    expect(st.length).toBe(1);
    expect(st[0].d).toBeLessThan(1e-6);
  });
});

describe('湖の主: 位置の連動の部品', () => {
  it('突き上げの追いの後半: 当たる時刻ちょうどに円の真下へ着く', () => {
    let b = { x: 0, y: 0 };
    const t = { x: 300, y: -120 };
    let left = 500;
    while (left > 0) { b = lakeLordUpperApproach(b, t, 16, left); left -= 16; }
    b = lakeLordUpperApproach(b, t, 16, left);
    expect(b.x).toBeCloseTo(300, 9);
    expect(b.y).toBeCloseTo(-120, 9);
  });
  it('浮上に向いた所: FIT 以内なら着いた', () => {
    expect(lakeLordSurfaceFits({ x: 0, y: 0 }, { x: LAKE_LORD_SURFACE_FIT_PX - 0.1, y: 0 })).toBe(true);
    expect(lakeLordSurfaceFits({ x: 0, y: 0 }, { x: LAKE_LORD_SURFACE_FIT_PX + 0.1, y: 0 })).toBe(false);
  });
  it('死体の箱は本体の位置(潜っている間の当たり=触手の箱ではない)', () => {
    const e = { x: 900, y: 900, width: 51, height: 29, lakeLord: { body: { x: 100, y: 200 } } };
    expect(lakeLordCorpseBox(e)).toEqual({ x: 100 - LAKE_LORD_HIT_W / 2, y: 200 - LAKE_LORD_HIT_H / 2, w: LAKE_LORD_HIT_W, h: LAKE_LORD_HIT_H });
    expect(lakeLordCorpseBox({ x: 1, y: 2, width: 3, height: 4 })).toEqual({ x: 1, y: 2, w: 3, h: 4 });
  });
});

describe('湖の主へのカウンター: 浮かない・1体のまま・当たりの箱と本体の位置が一致', () => {
  it('赤カウンターの浮き(宙へ持ち上げる)を湖の主には掛けない=台本の気絶だけ', () => {
    expect(brawlerLiftClass({ type: LAKE_LORD_TYPE })).toBeNull();
    setup(0);
    const s = createLakeLordTickState();
    let gt = 0;
    const step = () => { gt += DT * 1000; useGameStore.setState({ gameTime: gt }); runLakeLordTick(lord(), useGameStore.getState().lake!, s, gt, DT, 1_000_000 + gt, false); };
    for (let i = 0; i < 120; i++) step();
    // 浮上させてから(崩し)、本体にカウンターの一撃を入れる。
    useGameStore.setState(st => ({ enemies: st.enemies.map(q => q.type === LAKE_LORD_TYPE ? { ...q, stunUntil: gt + 3000 } : q) }));
    for (let i = 0; i < 60; i++) step();
    useGameStore.getState().damageEnemy(lord().id, 30, false, false, false, 'other', 'player', 'counter');
    const e = lord();
    expect((e.brLiftUntil ?? 0) > Date.now()).toBe(false);
    for (let i = 0; i < 30; i++) step();
    const after = lord();
    expect(useGameStore.getState().enemies.filter(q => q.type === LAKE_LORD_TYPE).length).toBe(1);
    const b = bodyOf(after);
    expect(after.x + after.width / 2).toBeCloseTo(b.x, 6);
    expect(after.y + after.height).toBeCloseTo(b.y + LAKE_LORD_HIT_H / 2, 6);
  });
});
