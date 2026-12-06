// 武器の技「ヘッドショット」の命中の演出(寄り・全体停止・閃光)。store の口で: 1発につき1回ずつ・他の弾では出ない・段で長さが変わる。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGameStore } from '../store/gameStore';
import { createWeapon } from './weaponUtils';
import { gunTechPressDown, gunTechReleaseHandled, resetGunTechRun } from './gunTechRun';
import { headshotImpactOnHit, resetHeadshotImpact, HEADSHOT_IMPACT } from './headshotImpact';
import type { Player, Projectile } from '../types/game';
import type { WeaponTechniqueKey } from '../data/weaponTechniques';

let now = 3_000_000;
const setup = (tech: WeaponTechniqueKey): void => {
  useGameStore.getState().resetGame('warrior');
  const base = useGameStore.getState().player;
  const gun = { ...createWeapon('handgun-t1-crossbow'), magazine: 1 };
  const melee = base.weapons.filter(w => w.isMelee);
  const p: Player = { ...base, weapons: [gun, ...melee], activeWeaponId: gun.id, weaponTechniques: { 'handgun-t1-crossbow': tech }, gunTechReadyAt: {} };
  const gb = useGameStore.getState().gameBounds;
  useGameStore.setState({ player: p, enemies: [], projectiles: [], effects: [], hitstopUntil: 0, zoomUntil: 0, zoomMag: 0, cineEvent: null, swipeDirection: null, camera: { x: p.x + p.width / 2 - gb.width / 2, y: p.y + p.height / 2 - gb.height / 2 }, viewZoom: 1 });
};
/** 技を出して、出た弾を返す。 */
const fire = (tech: WeaponTechniqueKey, holdMs: number): Projectile => {
  setup(tech);
  gunTechPressDown(null);
  now += holdMs;
  expect(gunTechReleaseHandled()).toBe(true);
  const ps = useGameStore.getState().projectiles;
  return ps[ps.length - 1];
};
const count = (kind: string) => useGameStore.getState().effects.filter(e => e.kind === kind).length;

beforeEach(() => {
  now = 3_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  resetGunTechRun();
  resetHeadshotImpact();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('ヘッドショットの命中の演出', () => {
  it('段3の弾が当たる=敵へ寄る・全体停止・敵の白い光と画面の白い閃光が1回ずつ。貫通の2体目では出ない', () => {
    const shot = fire('headshot', 1800);
    expect(shot.headshotStage).toBe(3);
    useGameStore.setState({ effects: [], hitstopUntil: 0 });
    expect(headshotImpactOnHit(shot, 500, 400)).toBe(true);
    const st = useGameStore.getState();
    expect(st.hitstopUntil).toBe(now + HEADSHOT_IMPACT[3].stopMs);
    expect(st.zoomMag).toBeCloseTo(HEADSHOT_IMPACT[3].zoomMag);
    expect(st.zoomUntil).toBe(now + HEADSHOT_IMPACT[3].zoomMs);
    expect(st.zoomHasTarget).toBe(true);
    expect([st.zoomTargetX, st.zoomTargetY]).toEqual([500, 400]);
    expect(count('flash')).toBe(1);
    expect(count('glow')).toBe(1);
    // 貫通で次の敵に当たっても2回目は出ない
    expect(headshotImpactOnHit(shot, 600, 420)).toBe(false);
    expect(count('flash')).toBe(1);
    expect(count('glow')).toBe(1);
    expect(useGameStore.getState().zoomTargetX).toBe(500);
  });

  it('ヘッドショット以外の弾では出ない', () => {
    const shot = fire('finishing-shot', 600);
    expect(shot.headshotStage).toBeUndefined();
    useGameStore.setState({ effects: [], hitstopUntil: 0, zoomMag: 0, zoomUntil: 0 });
    expect(headshotImpactOnHit(shot, 500, 400)).toBe(false);
    const st = useGameStore.getState();
    expect(st.hitstopUntil).toBe(0);
    expect(st.zoomMag).toBe(0);
    expect(st.effects.length).toBe(0);
  });

  it('段で長さが変わる(停止 120/180/260ms・寄りも深く長く)・画面の閃光は段3だけ', () => {
    const got: { stage: number; stop: number; mag: number; zoomMs: number; flash: number }[] = [];
    for (const hold of [600, 1200, 1800]) {
      const shot = fire('headshot', hold);
      useGameStore.setState({ effects: [], hitstopUntil: 0, zoomMag: 0, zoomUntil: 0, cineEvent: null });
      headshotImpactOnHit(shot, 300, 300);
      const st = useGameStore.getState();
      got.push({ stage: shot.headshotStage ?? 0, stop: st.hitstopUntil - now, mag: st.zoomMag, zoomMs: st.zoomUntil - now, flash: count('flash') });
    }
    expect(got.map(g => g.stage)).toEqual([1, 2, 3]);
    expect(got.map(g => g.stop)).toEqual([120, 180, 260]);
    expect(got[0].mag).toBeLessThan(got[1].mag);
    expect(got[1].mag).toBeLessThan(got[2].mag);
    expect(got[0].zoomMs).toBeLessThan(got[1].zoomMs);
    expect(got[1].zoomMs).toBeLessThan(got[2].zoomMs);
    expect(got.map(g => g.flash)).toEqual([0, 0, 1]);
  });
});
