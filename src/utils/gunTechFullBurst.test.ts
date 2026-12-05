// 武器の技「全弾発射」(社長指示2026-12-05「その武器のリロードを強制的にした後、持ってる武器(全部リロード済みとする)の装填数が
// 無くなるまで次々に切り替えて撃ち尽くす。(動くと中断)」)。
// 不変条件: ①発動で対象の弾倉が通常のリロードと同じ量だけ満ちる(予備弾も同じだけ減る・無限弾は書き戻さない)
//          ②今の銃→持っている銃の並びで、各銃が装填数ぶん撃ち切る(持ち替えるたびに activeWeaponId が変わる)
//          ③呪銃・スキャンセンサー・アイレーザー・火炎放射器・PHILL・シグナルランチャーは飛ばす/予備0で弾倉0の銃は飛ばす
//          ④動いたら中断・撃ち終わり/中断で元の銃へ戻る・オート射撃が戻る ⑤狙いは見えている一番近い敵
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGameStore } from '../store/gameStore';
import { createWeapon, effectiveMagSize, SIGNAL_WEAPON_KEY, ROCKET_WEAPON_KEY } from './weaponUtils';
import { gunTechPressDown, gunTechReleaseUp, tickGunTech, isGunTechHoldingFire, resetGunTechRun, fullBurstEligible, gunTechReleaseBlockedFor, fullBurstReloadAll } from './gunTechRun';
import { getNewGunsView, resetNewGunsTick } from './newGunsTick';
import { BLOB_WEAPON_KEY } from './blobShot';
import { SCAN_WEAPON_KEY } from './scanSensor';
import { spawnEnemyAt } from './enemyUtils';
import { WT_BURST_INTERVAL_MS } from '../data/weaponTechniques';
import type { Player, Weapon } from '../types/game';

vi.mock('../audio/audioManager', async (orig) => ({ ...(await orig<typeof import('../audio/audioManager')>()), playEnemyDeath: () => {}, playSfx: () => {}, playSfxLayers: () => {} }));

let now = 3_000_000;
beforeEach(() => { now = 3_000_000; vi.spyOn(Date, 'now').mockImplementation(() => now); resetGunTechRun(); resetNewGunsTick(); });
afterEach(() => { vi.restoreAllMocks(); });

const EXCLUDED = ['shotgun-t3-flamer', 'rifle-t3-eyelaser', 'phill-revolver', SIGNAL_WEAPON_KEY, SCAN_WEAPON_KEY, 'shotgun-t2-satellite'];

/** keys[0] が発動する銃(全弾発射)。mags=各銃の弾倉(省略=0)。 */
const setup = (keys: string[], o: { mags?: Record<string, number>; ammo?: Partial<Player>; enemyDx?: number } = {}): Player => {
  useGameStore.getState().resetGame('warrior');
  const base = useGameStore.getState().player;
  const guns: Weapon[] = keys.map((k, i) => ({ ...createWeapon(k), id: `g${i}-${k}`, magazine: o.mags?.[k] ?? 0 }));
  const p: Player = {
    ...base, health: 100, maxHealth: 100, weapons: [...guns, ...base.weapons.filter(w => w.isMelee)], activeWeaponId: guns[0].id,
    weaponTechniques: { [keys[0]]: 'full-burst' }, gunTechReadyAt: {}, lastDirection: { x: -1, y: 0 },
    ammoHandgun: 200, ammoShotgun: 200, ammoRifle: 200, ammoGlauncher: 200, ...(o.ammo ?? {}),
  };
  const gb = useGameStore.getState().gameBounds;
  const pc = { x: p.x + p.width / 2, y: p.y + p.height / 2 };
  const enemies = [];
  if (o.enemyDx !== undefined) {
    const e = spawnEnemyAt('zombie', 0, 0, 0);
    enemies.push({ ...e, id: 'tgt', x: pc.x + o.enemyDx - e.width / 2, y: pc.y - e.height / 2, health: 1e9, maxHealth: 1e9, speed: 0, fixed: true });
  }
  useGameStore.setState({ gameTime: 10_000, player: p, enemies, projectiles: [], swipeDirection: null, camera: { x: pc.x - gb.width / 2, y: pc.y - gb.height / 2 }, viewZoom: 1 });
  return p;
};
const release = (): void => { gunTechPressDown(null); now += 700; expect(gunTechReleaseUp().kind).toBe('tech'); };
const gunOf = (key: string): Weapon => useGameStore.getState().player.weapons.find(w => w.key === key)!;
const active = (): string | undefined => useGameStore.getState().player.weapons.find(w => w.id === useGameStore.getState().player.activeWeaponId)?.key;
/** ms だけ毎ms回す(移動の入力 move)。持ち替えの並び(重複を詰めた)を返す。 */
const run = (ms: number, move = false): string[] => {
  const seq: string[] = [active()!];
  const t0 = useGameStore.getState().gameTime;
  for (let t = 1; t <= ms; t++) {
    useGameStore.setState({ gameTime: t0 + t });
    tickGunTech(t0 + t, move);
    const a = active()!;
    if (seq[seq.length - 1] !== a) seq.push(a);
  }
  return seq;
};
const shotsOf = (key: string): number => useGameStore.getState().projectiles.filter(q => q.weaponKey === key && q.id.startsWith('proj-tech-')).length;
const mag = (key: string): number => effectiveMagSize(gunOf(key), useGameStore.getState().player);

describe('全弾発射: 対象の銃', () => {
  it('弾を撃ち出す銃は対象・呪銃/スキャン/アイレーザー/火炎放射器/PHILL/シグナルは対象外・グラヴィティガンとロケットとグレネードは対象', () => {
    for (const k of EXCLUDED) expect(fullBurstEligible(createWeapon(k)), k).toBe(false);
    for (const k of ['handgun-t2', 'rifle-t1', 'shotgun-t1', 'glauncher-t1', ROCKET_WEAPON_KEY, BLOB_WEAPON_KEY, 'handgun-t1-crossbow']) expect(fullBurstEligible(createWeapon(k)), k).toBe(true);
  });
});

describe('全弾発射: 発動で満たしてから順に撃ち尽くす', () => {
  it('発動の瞬間に全対象の弾倉が満ちる(予備弾から・通常のリロードと同じ量)', () => {
    setup(['handgun-t2', 'rifle-t1', 'shotgun-t1'], { mags: { 'handgun-t2': 3, 'shotgun-t1': 1 } });
    release();
    const st = useGameStore.getState().player;
    expect(gunOf('handgun-t2').magazine).toBe(mag('handgun-t2') - 1); // 満たして1発目を撃った
    expect(gunOf('rifle-t1').magazine).toBe(mag('rifle-t1'));
    expect(gunOf('shotgun-t1').magazine).toBe(mag('shotgun-t1'));
    expect(st.ammoHandgun).toBe(200 - (mag('handgun-t2') - 3));
    expect(st.ammoRifle).toBe(200 - mag('rifle-t1'));
    expect(st.ammoShotgun).toBe(200 - (mag('shotgun-t1') - 1));
  });
  it('今の銃→持っている銃の並びで持ち替え、各銃が装填数ぶん撃ち切り、終わったら元の銃へ戻る・オート射撃が戻る', () => {
    setup(['handgun-t2', 'rifle-t1', 'shotgun-t1', ROCKET_WEAPON_KEY, 'glauncher-t1'], { mags: { 'handgun-t2': 1 }, enemyDx: 160 });
    release();
    const n = { h: mag('handgun-t2'), r: mag('rifle-t1'), s: mag('shotgun-t1'), k: mag(ROCKET_WEAPON_KEY), g: mag('glauncher-t1') };
    const seq = ['handgun-t2', ...run((n.h + n.r + n.s + n.k + n.g) * WT_BURST_INTERVAL_MS + 100).slice(1)];
    expect(seq).toEqual(['handgun-t2', 'rifle-t1', 'shotgun-t1', ROCKET_WEAPON_KEY, 'glauncher-t1', 'handgun-t2']);
    expect(shotsOf('handgun-t2')).toBe(n.h * 2); // 二丁=1回で2発
    expect(shotsOf('rifle-t1')).toBe(n.r);
    expect(shotsOf('shotgun-t1')).toBe(n.s * (createWeapon('shotgun-t1').count ?? 1)); // 散弾=粒の全部
    expect(shotsOf(ROCKET_WEAPON_KEY)).toBe(n.k);
    expect(shotsOf('glauncher-t1')).toBe(n.g);
    for (const k of ['handgun-t2', 'rifle-t1', 'shotgun-t1', ROCKET_WEAPON_KEY, 'glauncher-t1']) expect(gunOf(k).magazine, k).toBe(0);
    expect(active()).toBe('handgun-t2');
    expect(isGunTechHoldingFire()).toBe(false);
    // ロケットは溜め(通常の撃ち方)・グレネードは転がり(通常の撃ち方)。
    const ps = useGameStore.getState().projectiles;
    expect(ps.find(q => q.weaponKey === ROCKET_WEAPON_KEY)!.rocketChargeUntil).toBeGreaterThan(0);
    expect(ps.find(q => q.weaponKey === 'glauncher-t1')!.rollDetonatePx).toBeGreaterThan(0);
  });
  it('狙い: 見えている一番近い敵へ(居なければ向いている方)', () => {
    setup(['handgun-t2', 'rifle-t1'], { mags: { 'handgun-t2': 1 }, enemyDx: 200 });
    release();
    run(400);
    for (const q of useGameStore.getState().projectiles) expect(q.direction.x).toBeGreaterThan(0.9);
    resetGunTechRun();
    setup(['handgun-t2', 'rifle-t1'], { mags: { 'handgun-t2': 1 } });
    release();
    run(400);
    for (const q of useGameStore.getState().projectiles) expect(q.direction.x).toBeLessThan(-0.9);
  });
  it('対象外の銃は飛ばす(弾倉も持ち替えも触らない)', () => {
    setup(['handgun-t2', ...EXCLUDED, 'rifle-t1'], { mags: { 'handgun-t2': 1 } });
    const before = Object.fromEntries(EXCLUDED.map(k => [k, gunOf(k).magazine]));
    release();
    const seq = ['handgun-t2', ...run(1000).slice(1)];
    expect(seq).toEqual(['handgun-t2', 'rifle-t1', 'handgun-t2']);
    for (const k of EXCLUDED) { expect(gunOf(k).magazine, k).toBe(before[k]); expect(shotsOf(k), k).toBe(0); }
  });
  it('予備弾が0で満たせない銃は飛ばす', () => {
    setup(['handgun-t2', 'rifle-t1', 'shotgun-t1'], { mags: { 'handgun-t2': 1 }, ammo: { ammoRifle: 0 } });
    release();
    const seq = ['handgun-t2', ...run(1000).slice(1)];
    expect(seq).toEqual(['handgun-t2', 'shotgun-t1', 'handgun-t2']);
    expect(shotsOf('rifle-t1')).toBe(0);
    expect(gunOf('rifle-t1').magazine).toBe(0);
  });
  it('無限弾の銃(クロスボウ)は予備弾を書き戻さずに満たして撃つ', () => {
    setup(['handgun-t2', 'handgun-t1-crossbow'], { mags: { 'handgun-t2': 1 } });
    const ammo0 = useGameStore.getState().player.ammoHandgun;
    release();
    run(1000);
    expect(shotsOf('handgun-t1-crossbow')).toBe(effectiveMagSize(gunOf('handgun-t1-crossbow'), useGameStore.getState().player));
    expect(useGameStore.getState().player.ammoHandgun).toBe(ammo0 - (mag('handgun-t2') - 1)); // 二丁ハンドガンの分だけ減る
  });
  it('グラヴィティガンは塊弾の撃ち方で出す(塊が出る・弾倉を使う)', () => {
    setup(['handgun-t2', BLOB_WEAPON_KEY], { mags: { 'handgun-t2': 1 } });
    release();
    run(1000);
    expect(getNewGunsView().blobs.length).toBe(Math.min(4, mag(BLOB_WEAPON_KEY)));
    expect(gunOf(BLOB_WEAPON_KEY).magazine).toBe(0);
    expect(active()).toBe('handgun-t2');
  });
  it('動いたら中断して元の銃へ戻る(残りは撃たない)・オート射撃が戻る', () => {
    setup(['handgun-t2', 'rifle-t1', 'shotgun-t1'], { mags: { 'handgun-t2': 1 } });
    release();
    run((mag('handgun-t2') + 2) * WT_BURST_INTERVAL_MS); // ライフルを撃っている途中
    expect(active()).toBe('rifle-t1');
    const shot = useGameStore.getState().projectiles.length;
    run(20, true);
    expect(active()).toBe('handgun-t2');
    expect(isGunTechHoldingFire()).toBe(false);
    run(500);
    expect(useGameStore.getState().projectiles.length).toBe(shot);
    expect(gunOf('shotgun-t1').magazine).toBe(mag('shotgun-t1')); // 撃たなかった銃は満ちたまま
  });
});

describe('全弾発射: 弾倉0・装填中でも出す(社長裁定2026-12-05・他の技は今どおり出ない)', () => {
  it('弾倉0で離す=出る(一括装填してから撃つ)', () => {
    setup(['handgun-t2', 'rifle-t1']);
    release();
    expect(gunOf('handgun-t2').magazine).toBe(mag('handgun-t2') - 1);
    expect(shotsOf('handgun-t2')).toBe(2);
    expect(useGameStore.getState().player.gunTechReadyAt?.['handgun-t2']).toBeGreaterThan(0);
  });
  it('装填中に離す=出る・装填は一括装填で終わる', () => {
    const p = setup(['handgun-t2', 'rifle-t1'], { mags: { 'handgun-t2': 2 } });
    useGameStore.setState({ player: { ...p, reloadingWeaponId: p.activeWeaponId, reloadEndsAt: now + 5000 } });
    release();
    const st = useGameStore.getState().player;
    expect(st.reloadingWeaponId).toBe('');
    expect(gunOf('handgun-t2').magazine).toBe(mag('handgun-t2') - 1);
    run((mag('handgun-t2') + mag('rifle-t1')) * WT_BURST_INTERVAL_MS + 100);
    expect(shotsOf('rifle-t1')).toBe(mag('rifle-t1'));
  });
  it('発動した銃が空でも、他の銃に弾があれば出る(その銃は飛ばして撃つ)', () => {
    setup(['handgun-t2', 'rifle-t1'], { ammo: { ammoHandgun: 0 } });
    release();
    run(mag('rifle-t1') * WT_BURST_INTERVAL_MS + 100);
    expect(shotsOf('handgun-t2')).toBe(0);
    expect(shotsOf('rifle-t1')).toBe(mag('rifle-t1'));
  });
  it('撃てる銃が1つも無い(予備も弾倉も0)=出ない・待ちも使わない・普通の離し', () => {
    setup(['handgun-t2', 'rifle-t1'], { ammo: { ammoHandgun: 0, ammoRifle: 0 } });
    gunTechPressDown(null); now += 700;
    expect(gunTechReleaseUp().kind).toBe('normal');
    expect(useGameStore.getState().player.gunTechReadyAt?.['handgun-t2']).toBeUndefined();
    expect(useGameStore.getState().projectiles.length).toBe(0);
  });
  it('判定(純関数): 全弾発射だけ弾倉0・装填中を通す・他の技は止める', () => {
    const p = setup(['handgun-t2', 'rifle-t1']);
    const id = p.activeWeaponId;
    const reloading: Player = { ...p, reloadingWeaponId: id, reloadEndsAt: now + 5000 };
    expect(gunTechReleaseBlockedFor(p, id, 'full-burst')).toBe(false);
    expect(gunTechReleaseBlockedFor(reloading, id, 'full-burst')).toBe(false);
    expect(gunTechReleaseBlockedFor(p, id, 'headshot')).toBe(true);
    expect(gunTechReleaseBlockedFor(reloading, id, 'finishing-shot')).toBe(true);
    expect(gunTechReleaseBlockedFor({ ...p, ammoHandgun: 0, ammoRifle: 0 }, id, 'full-burst')).toBe(true);
  });
  it('予備0で弾倉に残りがある装填中の銃も、一括装填で装填は終わる(装填中のまま撃たない)', () => {
    const p = setup(['handgun-t2'], { mags: { 'handgun-t2': 2 }, ammo: { ammoHandgun: 0 } });
    const q = fullBurstReloadAll({ ...p, reloadingWeaponId: p.activeWeaponId, reloadEndsAt: now + 5000 }, [p.activeWeaponId]);
    expect(q.reloadingWeaponId).toBe('');
    expect(q.weapons.find(w => w.id === p.activeWeaponId)?.magazine).toBe(2);
  });
});
