// 武器の技の出撃中の進行(research/WEAPON_TECHNIQUES.md §1・§1b・§2・§3・§5)。store の口: 押す→離す→技が出る・待ち・弾・装填・オート射撃の止め。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGameStore } from '../store/gameStore';
import { createWeapon, isReloading } from './weaponUtils';
import { buildPseudoPlayer, snapshotPlayerBuild } from './playerBuild';
import {
  gunTechPressDown, gunTechReleaseUp, gunTechReleaseHandled, tickGunTech, isGunTechHoldingFire, resetGunTechRun,
  gunTechChargeForTest, gunTechRoundsUsed, gunTechReleaseConsumed,
} from './gunTechRun';
import { WT_COOLDOWN_MS, type WeaponTechniqueKey } from '../data/weaponTechniques';
import type { Player } from '../types/game';

let now = 2_000_000;
const setup = (gunKey: string, tech: WeaponTechniqueKey, mag?: number): Player => {
  useGameStore.getState().resetGame('warrior');
  const base = useGameStore.getState().player;
  const gun = { ...createWeapon(gunKey) };
  if (mag !== undefined) gun.magazine = mag;
  const melee = base.weapons.filter(w => w.isMelee);
  const p: Player = { ...base, weapons: [gun, ...melee], activeWeaponId: gun.id, weaponTechniques: { [gunKey]: tech }, gunTechReadyAt: {} };
  useGameStore.setState({ player: p, enemies: [], projectiles: [], swipeDirection: null });
  return p;
};
const gun = () => useGameStore.getState().player.weapons.find(w => !w.isMelee)!;

beforeEach(() => {
  now = 2_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  resetGunTechRun();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('押す→離す', () => {
  it('0.5秒未満の押下は今まで通り(技を出さない・待ちも使わない)', () => {
    setup('handgun-t1-crossbow', 'headshot', 1);
    gunTechPressDown(null);
    now += 300;
    expect(gunTechReleaseUp().kind).toBe('normal');
    expect(useGameStore.getState().player.gunTechReadyAt?.['handgun-t1-crossbow']).toBeUndefined();
  });
  it('ヘッドショット: 0.5秒押して離す=貫く弾が1発・弾倉を1発使う・待ち10秒', () => {
    setup('handgun-t1-crossbow', 'headshot', 1);
    gunTechPressDown(null);
    now += 600;
    const before = useGameStore.getState().projectiles.length;
    expect(gunTechReleaseHandled()).toBe(true);
    const st = useGameStore.getState();
    const shots = st.projectiles.slice(before);
    expect(shots.length).toBe(1);
    expect(shots[0].passthrough).toBe(true);
    expect(shots[0].masteryKey).toBe('handgun-t1-crossbow');
    expect(gun().magazine).toBe(0);
    expect(st.player.gunTechReadyAt?.['handgun-t1-crossbow']).toBe(st.gameTime + WT_COOLDOWN_MS);
    expect(gunTechReleaseConsumed(now)).toBe(true);
    // 待ちの間は溜めない
    gun().magazine = 1;
    gunTechPressDown(null);
    expect(gunTechChargeForTest()).toBeNull();
  });
  it('段階で威力が上がる(×3→×8)', () => {
    setup('handgun-t1-crossbow', 'headshot', 1);
    gunTechPressDown(null); now += 600; gunTechReleaseUp();
    const d3 = useGameStore.getState().projectiles.at(-1)!.damage;
    setup('handgun-t1-crossbow', 'headshot', 1);
    gunTechPressDown(null); now += 1800; gunTechReleaseUp();
    const d8 = useGameStore.getState().projectiles.at(-1)!.damage;
    expect(d8 / d3).toBeCloseTo(8 / 3, 5);
  });
  it('弾倉0・装填中では溜めない(押しても今まで通り)', () => {
    setup('handgun-t1-crossbow', 'headshot', 0);
    gunTechPressDown(null);
    expect(gunTechChargeForTest()).toBeNull();
    const p = setup('rifle-t2', 'finishing-shot', 3);
    useGameStore.setState({ player: { ...p, reloadingWeaponId: p.activeWeaponId, reloadEndsAt: now + 5000 } });
    gunTechPressDown(null);
    expect(gunTechChargeForTest()).toBeNull();
  });
  it('動いた押下は技にならない(移動の入力)', () => {
    setup('rifle-t2', 'finishing-shot', 3);
    gunTechPressDown(null);
    now += 200;
    tickGunTech(useGameStore.getState().gameTime, true);
    now += 400;
    expect(gunTechReleaseUp().kind).toBe('normal');
  });
  it('PC: カーソルを24px以上動かした押下は技にならない・動かさなければタッチと同じ', () => {
    setup('rifle-t2', 'finishing-shot', 3);
    useGameStore.setState({ mouseAim: { x: 100, y: 100 } });
    gunTechPressDown({ x: 100, y: 100 });
    useGameStore.setState({ mouseAim: { x: 130, y: 100 } });
    now += 200; tickGunTech(useGameStore.getState().gameTime, false);
    now += 400;
    expect(gunTechReleaseUp().kind).toBe('normal');
    setup('rifle-t2', 'finishing-shot', 3);
    useGameStore.setState({ mouseAim: { x: 100, y: 100 } });
    gunTechPressDown({ x: 100, y: 100 });
    now += 200; tickGunTech(useGameStore.getState().gameTime, false);
    now += 400;
    expect(gunTechReleaseUp().kind).toBe('tech');
  });
  it('溜めの途中で被弾=消える(0.5秒以上なら何も出さない・待ちは使わない)', () => {
    const p = setup('rifle-t2', 'finishing-shot', 3);
    gunTechPressDown(null);
    useGameStore.setState({ player: { ...p, health: p.health - 5 } });
    now += 200; tickGunTech(useGameStore.getState().gameTime, false);
    now += 400;
    expect(gunTechReleaseUp().kind).toBe('none');
    expect(useGameStore.getState().player.gunTechReadyAt?.['rifle-t2']).toBeUndefined();
    expect(gun().magazine).toBe(3);
  });
  it('溜め中(0.15秒以降)はオート射撃を止める', () => {
    setup('rifle-t2', 'finishing-shot', 3);
    gunTechPressDown(null);
    now += 100;
    expect(isGunTechHoldingFire(now)).toBe(false);
    now += 60;
    expect(isGunTechHoldingFire(now)).toBe(true);
  });
  it('まだ出ない技(第2便)は溜めない', () => {
    setup('handgun-t1', 'step-shot', 5);
    gunTechPressDown(null);
    expect(gunTechChargeForTest()).toBeNull();
  });
});

describe('技ごと', () => {
  it('画竜点睛: 体勢15%の弾・撃った後は弾が残っていても装填に入る', () => {
    setup('rifle-t2', 'finishing-shot', 3);
    gunTechPressDown(null); now += 600; gunTechReleaseUp();
    const st = useGameStore.getState();
    expect(st.projectiles.at(-1)!.techPostureKey).toBe('gun-tech-finishing');
    expect(gun().magazine).toBe(2);
    expect(isReloading(st.player, gun().id)).toBe(true);
  });
  it('早替え: 満タンでも装填に入る・弾は使わない', () => {
    setup('shotgun-t1-cycle', 'quick-swap');
    const m = gun().magazine;
    gunTechPressDown(null); now += 600; gunTechReleaseUp();
    expect(gun().magazine).toBe(m);
    expect(isReloading(useGameStore.getState().player, gun().id)).toBe(true);
  });
  it('全弾発射: 残り全部を撃ち切る(60ms ごと)・動いたら残りは撃たない', () => {
    setup('rifle-t1', 'full-burst', 4);
    gunTechPressDown(null); now += 600; gunTechReleaseUp();
    expect(gun().magazine).toBe(3); // 離した瞬間に1発目
    const t0 = useGameStore.getState().gameTime;
    tickGunTech(t0 + 60, false);
    tickGunTech(t0 + 120, false);
    expect(gun().magazine).toBe(1);
    tickGunTech(t0 + 180, true); // 動いた
    tickGunTech(t0 + 240, false);
    expect(gun().magazine).toBe(1);
  });
  it('衝撃弾: 着弾で範囲の当たりを持つ弾', () => {
    setup('handgun-t3', 'impact-shot', 5);
    gunTechPressDown(null); now += 600; gunTechReleaseUp();
    const pr = useGameStore.getState().projectiles.at(-1)!;
    expect(pr.techBlast?.radius).toBe(90);
    expect(pr.techBlast?.lift).toBe(true);
  });
  it('使う弾の数(§5 #2)', () => {
    expect(gunTechRoundsUsed('headshot', 5)).toBe(1);
    expect(gunTechRoundsUsed('full-burst', 5)).toBe(5);
    expect(gunTechRoundsUsed('quick-swap', 5)).toBe(0);
    expect(gunTechRoundsUsed('curse-kill', 0)).toBe(0);
    expect(gunTechRoundsUsed('fast-scan', 0)).toBe(0);
  });
});

describe('解放の焼き込み', () => {
  it('疑似プレイヤー(守護霊・幻影)は空', () => {
    const p = setup('handgun-t1-crossbow', 'headshot', 1);
    const snap = snapshotPlayerBuild(p);
    for (const pseudo of [buildPseudoPlayer(snap, p), buildPseudoPlayer(snap, p, { guardian: true }), buildPseudoPlayer(undefined, p)]) {
      expect(pseudo.weaponTechniques).toEqual({});
    }
  });
});

describe('範囲の当たり(store.gunTechBlast・§5 #3)', () => {
  it('雑魚: 当たる・技を止める・地面撃ちは押し返す', async () => {
    const { spawnEnemyAt } = await import('./enemyUtils');
    const p = setup('shotgun-t1', 'ground-shot', 3);
    const cx = p.x + p.width / 2, cy = p.y + p.height - 4;
    const e = { ...spawnEnemyAt('zombie', cx + 40, cy - 20, 0), id: 'mob1', chaffMove: undefined };
    useGameStore.setState({ enemies: [e] });
    const hp0 = e.health;
    const n = useGameStore.getState().gunTechBlast(cx, cy, 140, 5, 'shotgun-t1', { lift: false, pushMult: 2 });
    expect(n).toBe(1);
    const after = useGameStore.getState().enemies.find(x => x.id === 'mob1')!;
    expect(after.health).toBeLessThan(hp0);
  });
  it('範囲の外は当たらない', async () => {
    const { spawnEnemyAt } = await import('./enemyUtils');
    const p = setup('shotgun-t1', 'ground-shot', 3);
    const e = { ...spawnEnemyAt('zombie', p.x + 600, p.y, 0), id: 'far' };
    useGameStore.setState({ enemies: [e] });
    expect(useGameStore.getState().gunTechBlast(p.x, p.y, 140, 5, 'shotgun-t1', { lift: true, pushMult: 0 })).toBe(0);
  });
});
