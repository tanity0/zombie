// 武器の技の出撃中の進行(research/WEAPON_TECHNIQUES.md §1・§1b・§2・§3・§5)。store の口: 押す→離す→技が出る・待ち・弾・装填・オート射撃の止め。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGameStore } from '../store/gameStore';
import { createWeapon, isReloading } from './weaponUtils';
import { buildPseudoPlayer, snapshotPlayerBuild } from './playerBuild';
import {
  gunTechPressDown, gunTechReleaseUp, gunTechReleaseHandled, tickGunTech, isGunTechHoldingFire, resetGunTechRun,
  gunTechChargeForTest, gunTechRoundsUsed, gunTechReleaseConsumed, gunTechScanBoost, gunTechStepPose,
} from './gunTechRun';
import { computeTimeSlowScale } from './timeSlowCurve';
import {
  WT_COOLDOWN_MS, WT_BURST_INTERVAL_MS, WT_LOB_FLIGHT_MS, WT_FROST_LIFE_MS, WT_METEOR_DROP_DELAY_MS, WT_METEOR_DROP_RADIUS_PX, WT_METEOR_FLIGHT_MS, WT_METEOR_COUNT,
  WT_STEP_MS, WT_STAY_GOLD_AIR_MS, WT_INCENDIARY_SPREAD_PX, WT_BLACK_HOLE_PULL_RADIUS_PX, WT_BLACK_HOLE_LIFE_MS, type WeaponTechniqueKey,
} from '../data/weaponTechniques';
import { getGunTechView, consumeGunTechGazeStart, isGunTechHoldingFire as holdingFire } from './gunTechRun';
import { METEOR_LAND_STAGGER_MS, scanBoostActive } from './weaponTechniques';
import { WEAPON_TECHNIQUES, WEAPON_TECHNIQUE_KEYS } from '../data/weaponTechniques';
import { BRAWLER_TECH_NAMES } from '../data/brawlerTechNames';
import type { Player } from '../types/game';

let now = 2_000_000;
const setup = (gunKey: string, tech: WeaponTechniqueKey, mag?: number): Player => {
  useGameStore.getState().resetGame('warrior');
  const base = useGameStore.getState().player;
  const gun = { ...createWeapon(gunKey) };
  if (mag !== undefined) gun.magazine = mag;
  const melee = base.weapons.filter(w => w.isMelee);
  const p: Player = { ...base, weapons: [gun, ...melee], activeWeaponId: gun.id, weaponTechniques: { [gunKey]: tech }, gunTechReadyAt: {} };
  // カメラを主人公の真ん中へ(技の狙いは画面に見えている敵だけ=gunTechEnemyOnScreen)。
  const gb = useGameStore.getState().gameBounds;
  useGameStore.setState({ player: p, enemies: [], projectiles: [], swipeDirection: null, camera: { x: p.x + p.width / 2 - gb.width / 2, y: p.y + p.height / 2 - gb.height / 2 }, viewZoom: 1 });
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
  it('弾倉0・装填中でも溜められる(溜め中はオート射撃を止める)', () => {
    setup('handgun-t1-crossbow', 'headshot', 0);
    gunTechPressDown(null);
    expect(gunTechChargeForTest()).not.toBeNull();
    const p = setup('rifle-t2', 'finishing-shot', 3);
    useGameStore.setState({ player: { ...p, reloadingWeaponId: p.activeWeaponId, reloadEndsAt: now + 5000 } });
    gunTechPressDown(null);
    expect(gunTechChargeForTest()).not.toBeNull();
    now += 200; tickGunTech(useGameStore.getState().gameTime, false);
    expect(gunTechChargeForTest()?.dead).toBe(false);
    expect(isGunTechHoldingFire(now)).toBe(true);
  });
  it('装填中に溜め→装填中に離す=技は出ない・待ちも弾も使わない・普通の離し', () => {
    const p = setup('rifle-t2', 'finishing-shot', 3);
    useGameStore.setState({ player: { ...p, reloadingWeaponId: p.activeWeaponId, reloadEndsAt: now + 5000 } });
    gunTechPressDown(null);
    now += 200; tickGunTech(useGameStore.getState().gameTime, false);
    now += 400;
    const before = useGameStore.getState().projectiles.length;
    expect(gunTechReleaseUp().kind).toBe('normal');
    expect(useGameStore.getState().projectiles.length).toBe(before);
    expect(useGameStore.getState().player.gunTechReadyAt?.['rifle-t2']).toBeUndefined();
    expect(gun().magazine).toBe(3);
    expect(gunTechReleaseConsumed(now)).toBe(false);
  });
  it('弾倉0で溜め→弾倉0のまま離す=技は出ない・待ちは使わない', () => {
    setup('handgun-t1-crossbow', 'headshot', 0);
    gunTechPressDown(null);
    now += 600;
    expect(gunTechReleaseUp().kind).toBe('normal');
    expect(useGameStore.getState().player.gunTechReadyAt?.['handgun-t1-crossbow']).toBeUndefined();
  });
  it('装填中に溜め→装填が終わって弾がある時に離す=技が出る', () => {
    const p = setup('rifle-t2', 'finishing-shot', 3);
    useGameStore.setState({ player: { ...p, reloadingWeaponId: p.activeWeaponId, reloadEndsAt: now + 5000 } });
    gunTechPressDown(null);
    now += 200; tickGunTech(useGameStore.getState().gameTime, false);
    useGameStore.setState(s => ({ player: { ...s.player, reloadingWeaponId: '', reloadEndsAt: 0 } }));
    now += 400; tickGunTech(useGameStore.getState().gameTime, false);
    const before = useGameStore.getState().projectiles.length;
    expect(gunTechReleaseUp().kind).toBe('tech');
    const st = useGameStore.getState();
    expect(st.projectiles.length).toBe(before + 1);
    expect(st.player.gunTechReadyAt?.['rifle-t2']).toBe(st.gameTime + WT_COOLDOWN_MS);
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
  it('第2便の技も溜める(ステップ撃ち)', () => {
    setup('handgun-t1', 'step-shot', 5);
    gunTechPressDown(null);
    expect(gunTechChargeForTest()?.tech).toBe('step-shot');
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
  it('全弾発射: 発動で弾倉を満たしてから撃ち切る(WT_BURST_INTERVAL_MS ごと)・動いたら残りは撃たない', () => {
    const p = setup('rifle-t1', 'full-burst', 4);
    useGameStore.setState({ player: { ...p, ammoRifle: 50 } });
    const mag = createWeapon('rifle-t1').magSize ?? 0;
    gunTechPressDown(null); now += 600; gunTechReleaseUp();
    expect(gun().magazine).toBe(mag - 1); // 満たして、離した瞬間に1発目
    expect(useGameStore.getState().player.ammoRifle).toBe(50 - (mag - 4)); // 予備弾は通常のリロードと同じだけ減る
    const t0 = useGameStore.getState().gameTime;
    const I = WT_BURST_INTERVAL_MS;
    tickGunTech(t0 + I, false);
    tickGunTech(t0 + 2 * I, false);
    expect(gun().magazine).toBe(mag - 3);
    tickGunTech(t0 + 3 * I, true); // 動いた
    tickGunTech(t0 + 4 * I, false);
    expect(gun().magazine).toBe(mag - 3);
    expect(isGunTechHoldingFire()).toBe(false);
  });
  it('全弾発射の早さ(社長指示2026-12-05「0.1秒にして」): 間隔は100ms・撃ち切り=(装填数-1)×間隔・弾数は装填数ぶん・撃ち切ったらオート射撃が戻る', () => {
    expect(WT_BURST_INTERVAL_MS).toBe(100);
    const n = createWeapon('rifle-t1').magSize ?? 0;
    setup('rifle-t1', 'full-burst', 1);
    gunTechPressDown(null); now += 600;
    const before = useGameStore.getState().projectiles.length;
    gunTechReleaseUp();
    const t0 = useGameStore.getState().gameTime;
    let doneAt = -1;
    for (let t = 1; t <= WT_BURST_INTERVAL_MS * (n + 2); t++) {
      tickGunTech(t0 + t, false);
      if (doneAt < 0 && !isGunTechHoldingFire()) doneAt = t;
    }
    expect(gun().magazine).toBe(0);
    expect(useGameStore.getState().projectiles.length - before).toBe(n * (createWeapon('rifle-t1').count ?? 1));
    expect(doneAt).toBe((n - 1) * WT_BURST_INTERVAL_MS);
    expect(isGunTechHoldingFire()).toBe(false);
  });
  it('衝撃弾: 弾は撃ち出さず、見えている敵が居なければ前方へ放物線で投げる(焼夷弾と同じ規則)', () => {
    const p = setup('handgun-t3', 'impact-shot', 5);
    useGameStore.setState({ enemies: [], player: { ...p, lastDirection: { x: 1, y: 0 } } });
    const before = useGameStore.getState().projectiles.length;
    gunTechPressDown(null); now += 600; gunTechReleaseUp();
    expect(useGameStore.getState().projectiles.length).toBe(before);
    const lob = getGunTechView().lobs[0];
    expect(lob.tech).toBe('impact-shot');
    expect(lob.tx).toBeGreaterThan(lob.sx); // 向いている方(右)
    expect(lob.landAt - lob.at).toBe(WT_LOB_FLIGHT_MS);
  });
  it('使う弾の数(§5 #2)', () => {
    expect(gunTechRoundsUsed('headshot', 5)).toBe(1);
    expect(gunTechRoundsUsed('full-burst', 5)).toBe(5);
    expect(gunTechRoundsUsed('quick-swap', 5)).toBe(0);
    expect(gunTechRoundsUsed('curse-kill', 0)).toBe(0);
    expect(gunTechRoundsUsed('fast-scan', 0)).toBe(0);
  });
});

describe('高速スキャン(溜めている間だけ拍が1.5倍・待ちなし)', () => {
  it('溜めている間だけ速い・溜め中もスキャンは止めない・離しは今まで通りで待ちも書かない・続けて溜め直せる', () => {
    setup('handgun-t2-scan', 'fast-scan');
    const gt0 = useGameStore.getState().gameTime;
    tickGunTech(gt0, false);
    expect(scanBoostActive(gunTechScanBoost())).toBe(false);
    gunTechPressDown(null);
    now += 200;
    tickGunTech(gt0 + 200, false);
    expect(scanBoostActive(gunTechScanBoost())).toBe(true);
    expect(isGunTechHoldingFire()).toBe(false); // 溜め中もスキャンは撃ち続ける
    now += 600;
    tickGunTech(gt0 + 800, false);
    expect(scanBoostActive(gunTechScanBoost())).toBe(true); // 溜まった後も押している間はずっと
    expect(gunTechReleaseUp().kind).toBe('normal');
    expect(gunTechReleaseConsumed(now)).toBe(false);
    expect(useGameStore.getState().player.gunTechReadyAt?.['handgun-t2-scan']).toBeUndefined();
    tickGunTech(gt0 + 816, false);
    expect(scanBoostActive(gunTechScanBoost())).toBe(false); // 離したら通常へ(加減速で寄せる)
    gunTechPressDown(null);
    expect(gunTechChargeForTest()).not.toBeNull(); // 待ちが無いのですぐ溜め直せる
  });
  it('溜めが消えたら(動いた)すぐ通常へ', () => {
    setup('handgun-t2-scan', 'fast-scan');
    const gt0 = useGameStore.getState().gameTime;
    gunTechPressDown(null);
    now += 200;
    tickGunTech(gt0 + 200, false);
    expect(scanBoostActive(gunTechScanBoost())).toBe(true);
    now += 16;
    tickGunTech(gt0 + 216, true);
    expect(scanBoostActive(gunTechScanBoost())).toBe(false);
  });
});

describe('技名の行(通信の下のスキル発動の行=格闘の技と同じ口)', () => {
  const names = (): string[] => useGameStore.getState().skillProcFeed.map(e => e.key).filter(k => k.startsWith('tech:gun-'));
  beforeEach(() => { useGameStore.setState({ skillProcFeed: [] }); });
  it('技が出たら技名の行が1行積まれる(鍵 tech:gun-<技>・名前は WEAPON_TECHNIQUES・印はつなぎ)', () => {
    setup('handgun-t1-crossbow', 'headshot', 1);
    useGameStore.setState({ skillProcFeed: [] });
    gunTechPressDown(null); now += 600;
    expect(gunTechReleaseHandled()).toBe(true);
    expect(names()).toEqual(['tech:gun-headshot']);
    expect(BRAWLER_TECH_NAMES['tech:gun-headshot']).toEqual({ name: WEAPON_TECHNIQUES.headshot.name, dir: 'chain' });
    for (const k of WEAPON_TECHNIQUE_KEYS) expect(BRAWLER_TECH_NAMES[`tech:gun-${k}`].name).toBe(WEAPON_TECHNIQUES[k].name);
  });
  it('頭上の帯(spawnCallout)は出さない', () => {
    setup('handgun-t1-crossbow', 'headshot', 1);
    gunTechPressDown(null); now += 600;
    gunTechReleaseHandled();
    expect(useGameStore.getState().effects.some(e => e.kind === 'damageNumber' && (e as unknown as { text?: string }).text === 'ヘッドショット')).toBe(false);
  });
  it('不発(銃が無くなった等で fireGunTech が false)は積まれない・0.5秒未満の押下も積まれない', () => {
    setup('handgun-t1-crossbow', 'headshot', 1);
    useGameStore.setState({ skillProcFeed: [] });
    gunTechPressDown(null); now += 300; gunTechReleaseUp();
    expect(names().length).toBe(0);
    gunTechPressDown(null); now += 600;
    const st = useGameStore.getState();
    useGameStore.setState({ player: { ...st.player, weapons: st.player.weapons.filter(w => w.isMelee) } });
    expect(gunTechReleaseUp().kind).toBe('none');
    expect(names().length).toBe(0);
  });
  it('高速スキャン: 溜めの光が出た瞬間(0.15秒)に1回だけ・溜め直すたびに出る', () => {
    setup('handgun-t2-scan', 'fast-scan');
    useGameStore.setState({ skillProcFeed: [] });
    const gt0 = useGameStore.getState().gameTime;
    gunTechPressDown(null);
    now += 100; tickGunTech(gt0 + 100, false);
    expect(names().length).toBe(0);
    now += 100; tickGunTech(gt0 + 200, false);
    now += 400; tickGunTech(gt0 + 600, false);
    expect(names()).toEqual(['tech:gun-fast-scan']);
    gunTechReleaseUp(); // 離しは普通の離し=出さない
    tickGunTech(gt0 + 616, false);
    expect(names().length).toBe(1);
    now += 50; gunTechPressDown(null);
    now += 200; tickGunTech(gt0 + 900, false);
    expect(names().length).toBe(2);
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

describe('第2便(§2)', () => {
  const release = (): void => { gunTechPressDown(null); now += 600; expect(gunTechReleaseUp().kind).toBe('tech'); };
  const gt0 = (): number => useGameStore.getState().gameTime;
  const mob = async (id: string, x: number, y: number) => {
    const { spawnEnemyAt } = await import('./enemyUtils');
    return { ...spawnEnemyAt('zombie', x, y, 0), id, chaffMove: undefined };
  };

  it('焼夷弾: 一番近い敵の足元へ投げ、着弾で火炎瓶の床(熟練度はその銃)・弾倉を1発', async () => {
    const p = setup('shotgun-t3-flamer', 'incendiary', 5);
    const e = await mob('m1', p.x + 150, p.y);
    useGameStore.setState({ enemies: [e] });
    const m0 = gun().magazine!;
    release();
    expect(gun().magazine).toBe(m0 - 1);
    const lob = getGunTechView().lobs[0];
    expect(lob.tx).toBeCloseTo(e.x + e.width / 2, 0);
    expect(lob.landAt - lob.at).toBe(WT_LOB_FLIGHT_MS);
    const f0 = useGameStore.getState().groundFires.length;
    tickGunTech(gt0() + WT_LOB_FLIGHT_MS - 1, false);
    expect(useGameStore.getState().groundFires.length).toBe(f0);
    tickGunTech(gt0() + WT_LOB_FLIGHT_MS, false);
    const fires = useGameStore.getState().groundFires;
    expect(fires.length).toBe(f0 + 1);
    expect(fires.at(-1)!.masteryKey).toBe('shotgun-t3-flamer');
    expect(fires.at(-1)!.spreadRadius).toBe(WT_INCENDIARY_SPREAD_PX);
    expect(getGunTechView().lobs.length).toBe(0);
  });

  it('凍結弾: 着弾で冷気・中の敵に継続ダメージと鈍足(技は止めない)・寿命で消える', async () => {
    const p = setup('rifle-t2-icelance', 'frost-shot', 5);
    const e = await mob('m2', p.x + 120, p.y);
    useGameStore.setState({ enemies: [e] });
    release();
    const t0 = gt0();
    tickGunTech(t0 + WT_LOB_FLIGHT_MS, false);
    expect(getGunTechView().frosts.length).toBe(1);
    const after = useGameStore.getState().enemies.find(x => x.id === 'm2')!;
    expect(after.health).toBeLessThan(e.health);
    expect((after.iceSlowUntil ?? 0)).toBeGreaterThan(t0 + WT_LOB_FLIGHT_MS);
    tickGunTech(t0 + WT_LOB_FLIGHT_MS + WT_FROST_LIFE_MS, false);
    expect(getGunTechView().frosts.length).toBe(0);
  });

  it('隕石落とし: 狙いのサークルへ2秒後・半径130・空爆の3倍(隕石の印つき)', () => {
    setup('glauncher-t3-signal', 'meteor-drop', 3);
    const p = useGameStore.getState().player;
    useGameStore.setState({ player: { ...p, phillReticleDX: 120, phillReticleDY: -40 } });
    release();
    const st = useGameStore.getState();
    const sk = st.signalStrikes.at(-1)!;
    expect(sk.meteorAt).toBe(st.gameTime);
    expect(sk.dueAt - st.gameTime).toBe(WT_METEOR_DROP_DELAY_MS);
    expect(sk.radius).toBeCloseTo(WT_METEOR_DROP_RADIUS_PX);
    expect(sk.x).toBeCloseTo(p.x + p.width / 2 + 120);
    expect(sk.damage).toBeCloseTo(gun().damage * 3, 0);
    expect(gun().magazine).toBe(2);
  });

  it('ブラックホール: 前方に留まる塊(引き寄せの半径・寿命)を置く', async () => {
    const ng = await import('./newGunsTick');
    ng.resetNewGunsTick();
    setup('glauncher-t2-blob', 'black-hole', 3);
    release();
    const hole = ng.getNewGunsView().blobs.find(b => b.hold);
    expect(hole?.hold?.pullRadius).toBe(WT_BLACK_HOLE_PULL_RADIUS_PX);
    expect(hole?.hold?.lifeMs).toBe(WT_BLACK_HOLE_LIFE_MS);
    expect(gun().magazine).toBe(2);
  });

  it('流星: 12発を打ち上げ、1秒後に輪の上へ落ちる(落ちた所の雑魚に当たる)', async () => {
    const p = setup('shotgun-t2-coil', 'meteor', 4);
    useGameStore.setState({ player: { ...p, lastDirection: { x: 1, y: 0 } } });
    const foot = { x: p.x + p.width / 2, y: p.y + p.height - 4 };
    const e = await mob('m3', foot.x + 220 - 20, foot.y - 30);
    useGameStore.setState({ enemies: [e] });
    release();
    expect(getGunTechView().stars.length).toBe(WT_METEOR_COUNT);
    const t0 = gt0();
    tickGunTech(t0 + WT_METEOR_FLIGHT_MS + METEOR_LAND_STAGGER_MS, false);
    expect(getGunTechView().stars.length).toBe(0);
    expect(useGameStore.getState().enemies.find(x => x.id === 'm3')!.health).toBeLessThan(e.health);
  });

  it('流星: 落ちる時刻は発ごとに 0〜100ms ずれ、各印はその発の着弾の時刻ちょうどに消える', () => {
    setup('shotgun-t2-coil', 'meteor', 4);
    release();
    const list = [...getGunTechView().stars];
    expect(list.length).toBe(WT_METEOR_COUNT);
    for (const s of list) {
      expect(s.landAt - s.at).toBeGreaterThanOrEqual(WT_METEOR_FLIGHT_MS);
      expect(s.landAt - s.at).toBeLessThan(WT_METEOR_FLIGHT_MS + METEOR_LAND_STAGGER_MS);
    }
    expect(new Set(list.map(s => s.landAt)).size).toBeGreaterThan(1);
    for (const s of [...list].sort((a, b) => a.landAt - b.landAt)) {
      tickGunTech(s.landAt - 1, false);
      expect(getGunTechView().stars.some(x => x.id === s.id)).toBe(true);
      tickGunTech(s.landAt, false);
      expect(getGunTechView().stars.some(x => x.id === s.id)).toBe(false);
    }
  });

  it('凝視: アイレーザーがすぐ照射に入る(太さ・距離の印と1.5倍の威力)・弾倉を1発', () => {
    setup('rifle-t3-eyelaser', 'gaze', 6);
    release();
    const g = gun();
    expect(g.eyeLaserPhase).toBe('firing');
    expect(g.eyeLaserGaze).toBe(true);
    expect(g.magazine).toBe(5);
    expect(consumeGunTechGazeStart()).not.toBeNull();
    expect(consumeGunTechGazeStart()).toBeNull();
    expect(useGameStore.getState().eyeLaserBeam).not.toBeNull();
  });

  it('ステップ撃ち: 1発→回り込み(無敵・技の動き)→着いた所でもう1発・弾倉は1発だけ', async () => {
    const p = setup('handgun-t1', 'step-shot', 5);
    const e = await mob('m4', p.x + 150, p.y);
    useGameStore.setState({ enemies: [e] });
    const n0 = useGameStore.getState().projectiles.length;
    release();
    let st = useGameStore.getState();
    expect(st.projectiles.length).toBe(n0 + 1);
    expect(st.player.lungeShape).toBe('tech');
    expect((st.player.abilityInvulnUntil ?? 0)).toBeGreaterThan(now);
    expect(holdingFire(now)).toBe(true);
    const t0 = st.gameTime;
    tickGunTech(t0 + WT_STEP_MS / 2, false);
    st = useGameStore.getState();
    expect(Math.hypot(st.player.lungeVx ?? 0, st.player.lungeVy ?? 0)).toBeGreaterThan(0);
    tickGunTech(t0 + WT_STEP_MS, false);
    st = useGameStore.getState();
    expect(st.projectiles.length).toBe(n0 + 2);
    expect(st.player.lungeUntil).toBe(0);
    expect(gun().magazine).toBe(4);
    expect(getGunTechView().move).toBeNull();
  });

  it('STAY GOLD: 見えている敵の方へ跳んで上を越え・宙の間に連射(跳ぶ道筋の上の雑魚に当たる)・スローは STAY GOLD だけ', async () => {
    const p = setup('handgun-t2-dualrange', 'stay-gold', 5);
    useGameStore.setState({ player: { ...p, lastDirection: { x: -1, y: 0 } } }); // 敵と逆を向いていても敵の方へ跳ぶ
    const pc = { x: p.x + p.width / 2, y: p.y + p.height / 2 };
    const e0 = await mob('m5', 0, 0);
    const e = { ...e0, x: pc.x + 180 - e0.width / 2, y: p.y + p.height - e0.height / 2, speed: 0 }; // 右 180px・足元の高さ
    useGameStore.setState({ enemies: [e] });
    release();
    let st = useGameStore.getState();
    expect(st.timeSlowUntil).toBeGreaterThan(now);
    expect(st.timeSlowScale).toBeCloseTo(0.4);
    const mv = getGunTechView().move!;
    expect(mv.kind).toBe('stay-gold');
    if (mv.kind !== 'stay-gold') return;
    expect(mv.dir.x).toBeGreaterThan(0.9); // 敵の方(右)
    expect(mv.dist).toBeGreaterThan(180); // 敵を越える
    expect(mv.durMs / mv.dist).toBeCloseTo(WT_STAY_GOLD_AIR_MS / 200, 2); // 速さは今のまま(距離に比例して宙が長い)
    // スローは宙に合わせる(宙の2倍の実時間+戻り0.15秒)。
    expect(st.timeSlowUntil - now).toBeLessThanOrEqual(mv.durMs * 2 + 150);
    const t0 = st.gameTime;
    // 宙の間を実際に動かす(lunge を位置へ積む)。
    for (let t = 16; t <= mv.durMs; t += 16) {
      tickGunTech(t0 + t, false);
      const q = useGameStore.getState().player;
      useGameStore.setState({ player: { ...q, x: q.x + (q.lungeVx ?? 0) * 0.016, y: q.y + (q.lungeVy ?? 0) * 0.016 } });
    }
    tickGunTech(t0 + mv.durMs + 16, false);
    st = useGameStore.getState();
    expect(st.enemies.find(x => x.id === 'm5')!.health).toBeLessThan(e.health);
    expect(st.player.x + st.player.width / 2).toBeGreaterThan(e.x + e.width / 2); // 着地は敵の向こう側
    expect(getGunTechView().move).toBeNull();
    expect(gun().magazine).toBe(4);
  });
  it('STAY GOLD: 見えている敵が居なければ今まで通り向いている方の逆へ', () => {
    const p = setup('handgun-t2-dualrange', 'stay-gold', 5);
    useGameStore.setState({ player: { ...p, lastDirection: { x: 1, y: 0 } } });
    release();
    const mv = getGunTechView().move!;
    expect(mv.kind === 'stay-gold' && mv.dir.x).toBeLessThan(0);
    expect(mv.kind === 'stay-gold' && mv.durMs).toBe(WT_STAY_GOLD_AIR_MS);
  });

  it('ステップ撃ち: 出始めだけスロー(0.35倍)→回り込みの前半で等速へ・着地の後に残らない', async () => {
    const p = setup('handgun-t1', 'step-shot', 5);
    const e = await mob('m6', p.x + 150, p.y);
    useGameStore.setState({ enemies: [e], timeSlowUntil: 0 });
    release();
    const st = useGameStore.getState();
    expect(st.timeSlowScale).toBeCloseTo(0.35);
    expect(st.timeSlowUntil).toBeGreaterThan(now);
    // スローの間に進む gameTime(実時間で積む)が回り込みの半分を超えない=着地の時にはもう等速。
    let gtAcc = 0;
    for (let t = st.timeSlowStart; t < st.timeSlowUntil; t += 1) gtAcc += computeTimeSlowScale(t, st.timeSlowStart, st.timeSlowUntil, st.timeSlowScale, st.timeSlowHoldMs);
    expect(gtAcc).toBeLessThanOrEqual(WT_STEP_MS / 2 + 1);
    expect(gtAcc).toBeGreaterThan(WT_STEP_MS / 2 - 10);
    // 側転の姿は回り込みの間だけ(右へ回り込み始める=…道筋の横の進みの向きで回る)。
    expect(gunTechStepPose(st.gameTime + WT_STEP_MS / 2)!.h).toBeGreaterThan(30);
    expect(gunTechStepPose(st.gameTime + WT_STEP_MS + 1)).toBeNull();
  });

  it('スローは STAY GOLD・ステップ撃ち以外の第2便では出ない', async () => {
    for (const [k, t, m] of [['shotgun-t3-flamer', 'incendiary', 3], ['shotgun-t2-coil', 'meteor', 3]] as const) {
      setup(k, t, m);
      useGameStore.setState({ timeSlowUntil: 0 });
      release();
      expect(useGameStore.getState().timeSlowUntil).toBe(0);
      resetGunTechRun();
    }
  });
});
