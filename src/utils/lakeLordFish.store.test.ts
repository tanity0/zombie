// 湖の主の鞭の釣り上げ(research/LAKE_LORD.md §9-1)・ハリケーンの引き出し(§9-2)を、制御(lakeLordTick)と store の鞭の当たりを実際に回して固める。
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../audio/audioManager', () => ({ playSfx: () => {}, playSfxLayers: () => {} }));
import { useGameStore } from '../store/gameStore';
import { spawnEnemyAt } from './enemyUtils';
import { runLakeLordTick, createLakeLordTickState } from './lakeLordTick';
import { createLakeLordFields, lakeTween, LAKE_LORD_TYPE } from './lakeLordScript';
import { LAKE_FISH_TOTAL_MS, LAKE_FISH_SLAM_HP_RATIO } from './lakeLordFish';
import type { Enemy } from '../types/game';

const DT = 1 / 60;
const lord = (): Enemy => useGameStore.getState().enemies.find(q => q.type === LAKE_LORD_TYPE)!;

const setup = (phase: 'stand' | 'sub') => {
  useGameStore.getState().resetGame('warrior');
  const st = useGameStore.getState();
  const lake = { cx: 2000, cy: 1400, r: 700, at: 0 };
  const pl = st.player;
  useGameStore.setState({
    lake, gameTime: 0,
    player: { ...pl, x: lake.cx - 150 - pl.width / 2, y: lake.cy - pl.height / 2, health: 1e9, maxHealth: 1e9 },
    camera: { x: lake.cx - st.gameBounds.width / 2, y: lake.cy - st.gameBounds.height * 0.6 }, viewZoom: 1,
  });
  const e = spawnEnemyAt(LAKE_LORD_TYPE, lake.cx - 80, lake.cy - 28, 0);
  e.health = 100000; e.maxHealth = 100000; e.fixed = true; e.dormant = false;
  const ll = createLakeLordFields(lake, 0, () => 0.5);
  e.lakeLord = phase === 'stand'
    ? { ...ll, phase: 'stand', at: 0, until: 1e9, surf: lakeTween(1, 1, 0, 0), body: { x: lake.cx, y: lake.cy } }
    : { ...ll, body: { x: lake.cx, y: lake.cy } };
  e.x = lake.cx - e.width / 2; e.y = lake.cy - e.height / 2;
  useGameStore.setState(s => ({ enemies: [...s.enemies.filter(q => q.type !== LAKE_LORD_TYPE), e] }));
  return lake;
};

describe('湖の主の鞭の釣り上げ(§9-1)', () => {
  beforeEach(() => { vi.spyOn(Math, 'random').mockImplementation((() => { let k = 0.137; return () => (k = (k * 9301 + 0.49297) % 1); })()); });

  it('紫の本体へプレイヤーの鞭 → 潜って引っ張り合い → 叩きつけで最大体力の8%・その間プレイヤーは無敵で動けない・気絶の残りは止まる', () => {
    const lake = setup('stand');
    const s = createLakeLordTickState();
    let gt = 0;
    const tick = () => { useGameStore.setState({ gameTime: gt }); runLakeLordTick(lord(), lake, s, gt, DT, 1_000_000 + gt, false); gt += DT * 1000; };
    for (let i = 0; i < 5; i++) tick();
    // 紫にして鞭を当てる(当たりそのものは今の経路=致命の一撃)。
    useGameStore.setState(st => ({ enemies: st.enemies.map(q => q.type === LAKE_LORD_TYPE ? { ...q, bossPosture: 0, bossFullStunUntil: gt + 5000, stunUntil: gt + 5000, bossBreakRewardRemaining: 0 } : q) }));
    useGameStore.getState().performWhipStrike([lord().id], {});
    // 一本釣りに入る致命の一撃は寄り(ズームの演目)だけ出さない(社長裁定2026-12-05)。
    expect(useGameStore.getState().cineEvent).toBeNull();
    expect(useGameStore.getState().zoomUntil).toBe(0);
    const hpAfterStrike = lord().health;
    const stunLeft = (lord().stunUntil ?? gt) - gt;
    expect(stunLeft).toBeGreaterThan(0);
    tick();
    expect(lord().lakeLord!.phase).toBe('fish');
    expect(useGameStore.getState().skillProcFeed.some(f => f.key === 'tech:whipfish')).toBe(false); // 技名は水面を割った瞬間(振り上げ)に出す
    const p = useGameStore.getState().player;
    expect(p.lakeFish).toBeDefined();
    expect((p.grabbedUntil ?? 0)).toBeGreaterThan(gt + LAKE_FISH_TOTAL_MS - 100);
    // 釣っている間は当たらない(銃・継続の入口)・プレイヤーも当たらない。
    useGameStore.getState().damageEnemy(lord().id, 5000);
    expect(lord().health).toBe(hpAfterStrike);
    expect(useGameStore.getState().damagePlayer(10, 'test')).toBe(false);
    // 途中で気絶の残りが止まっている。
    for (let t = 0; t < 1000; t += DT * 1000) tick();
    expect((lord().stunUntil ?? 0) - gt).toBeGreaterThan(stunLeft - 50);
    // 叩きつけまで回す。
    while (lord().lakeLord!.phase === 'fish' && gt < 20000) tick();
    expect(lord().lakeLord!.phase).toBe('stun');
    expect(hpAfterStrike - lord().health).toBeCloseTo(lord().maxHealth * LAKE_FISH_SLAM_HP_RATIO, 3);
    expect(useGameStore.getState().skillProcFeed.some(f => f.key === 'tech:whipfish')).toBe(true);
    // 無敵・拘束は終わりの時刻で明ける。
    expect(gt).toBeGreaterThanOrEqual(useGameStore.getState().player.lakeFish!.until);
    expect(useGameStore.getState().player.grabbedUntil ?? 0).toBeLessThanOrEqual(gt);
    // 叩きつけの後に残りの気絶(止めていた分)がある。
    expect((lord().stunUntil ?? 0) - gt).toBeGreaterThan(stunLeft - 100);
  });

  it('守護霊の鞭・紫でない時は釣り上げない', () => {
    const lake = setup('stand');
    const s = createLakeLordTickState();
    useGameStore.getState().performWhipStrike([lord().id], {});
    runLakeLordTick(lord(), lake, s, 16, DT, 1_000_016, false);
    expect(lord().lakeLord!.phase).not.toBe('fish');
  });
});

describe('ハリケーンの引き出し(§9-2)', () => {
  it('潜っている本体が吸引の範囲に入ると浮上し、ハリケーンが終わるまで水上に留まる', () => {
    const lake = setup('sub');
    const s = createLakeLordTickState();
    const now0 = Date.now();
    const b = lord().lakeLord!.body!;
    useGameStore.setState({ hurricane: { rootX: b.x, rootY: b.y, endsAt: now0 + 3000, radius: 200, level: 1, lastTickAt: now0, lastDamageAt: now0 } });
    runLakeLordTick(lord(), lake, s, 0, DT, now0, false);
    expect(lord().lakeLord!.phase).toBe('stun');
    // ハリケーンが続く間は潜らない(技も出さない)。
    let gt = 0;
    for (; gt < 2500; gt += DT * 1000) runLakeLordTick(lord(), lake, s, gt, DT, now0 + gt, false);
    expect(lord().lakeLord!.phase).toBe('stun');
    // 終わったら通常へ(潜ってよい)。
    useGameStore.setState({ hurricane: null });
    for (; gt < 4500; gt += DT * 1000) runLakeLordTick(lord(), lake, s, gt, DT, now0 + gt, false);
    expect(['sink', 'sub']).toContain(lord().lakeLord!.phase);
  });
});
