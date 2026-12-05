// 武器の技の後にオート射撃が必ず戻る(社長報告2026-12-05「オート射撃が戻らない銃が結構あるかも」「グラヴィティガンがブラックホールの後に止まった」)。
// 不変条件: ①技を出した後・溜めを消した後、isGunTechHoldingFire は一定時間内に必ず false へ戻る
//          ②離しの知らせが届かない(押したまま)時も、溜めは WT_CHARGE_MAX_HOLD_MS を過ぎたらオート射撃を止めない(毎フレームの進行が来なくても)
//          ③新しいランへ溜めを持ち越さない ④グラヴィティガンはブラックホールの後も塊を撃ち続ける
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGameStore } from '../store/gameStore';
import { createWeapon } from './weaponUtils';
import {
  gunTechPressDown, gunTechReleaseHandled, gunTechReleaseUp, tickGunTech, isGunTechHoldingFire, resetGunTechRun, gunTechChargeForTest, getGunTechView,
} from './gunTechRun';
import { tickNewGuns, getNewGunsView, resetNewGunsTick } from './newGunsTick';
import { BLOB_WEAPON_KEY } from './blobShot';
import { spawnEnemyAt } from './enemyUtils';
import { WEAPON_TECHNIQUE_TABLE, WT_CHARGE_MAX_HOLD_MS, WT_GLOW_DELAY_MS, type WeaponTechniqueKey } from '../data/weaponTechniques';
import { gunTechHoldsFire, gunTechChargeExpired } from './weaponTechniques';
import type { Player } from '../types/game';

vi.mock('../audio/audioManager', async (orig) => ({ ...(await orig<typeof import('../audio/audioManager')>()), playEnemyDeath: () => {}, playSfx: () => {}, playSfxLayers: () => {} }));

let now = 2_000_000;
beforeEach(() => { now = 2_000_000; vi.spyOn(Date, 'now').mockImplementation(() => now); resetGunTechRun(); resetNewGunsTick(); });
afterEach(() => { vi.restoreAllMocks(); });

const setup = (gunKey: string, tech: WeaponTechniqueKey, withEnemy: boolean): Player => {
  useGameStore.getState().resetGame('warrior');
  const base = useGameStore.getState().player;
  const gun = { ...createWeapon(gunKey) };
  const p: Player = { ...base, health: 100, maxHealth: 100, weapons: [gun, ...base.weapons.filter(w => w.isMelee)], activeWeaponId: gun.id, weaponTechniques: { [gunKey]: tech }, gunTechReadyAt: {} };
  const gb = useGameStore.getState().gameBounds;
  const enemies = [];
  if (withEnemy) { const e = spawnEnemyAt('zombie', p.x + 140, p.y, 0); e.id = 'e1'; e.health = 1e9; e.maxHealth = 1e9; e.speed = 0; e.fixed = true; enemies.push(e); }
  useGameStore.setState({ gameTime: 10_000, player: p, enemies, projectiles: [], swipeDirection: null, camera: { x: p.x + p.width / 2 - gb.width / 2, y: p.y + p.height / 2 - gb.height / 2 }, viewZoom: 1 });
  return p;
};
/** ms だけ進める(実時間と gameTime を同じだけ・毎フレームの技の進行)。 */
const run = (ms: number, onFrame?: () => void) => {
  for (let t = 0; t < ms; t += 16) {
    now += 16;
    useGameStore.setState(s => ({ gameTime: s.gameTime + 16 }));
    tickGunTech(useGameStore.getState().gameTime, false);
    onFrame?.();
  }
};

describe('技の後、オート射撃が必ず戻る(全部の銃)', () => {
  for (const [gunKey, tech] of Object.entries(WEAPON_TECHNIQUE_TABLE)) {
    for (const withEnemy of [false, true]) {
      it(`${gunKey}(${tech})・敵${withEnemy ? 'あり' : 'なし'}: 溜めて離した後 3 秒以内に止めが外れ、その後ずっと外れている`, () => {
        setup(gunKey, tech, withEnemy);
        gunTechPressDown(null);
        run(720);
        gunTechReleaseHandled();
        let lastHeldMs = -1;
        let t = 0;
        run(8000, () => { t += 16; if (isGunTechHoldingFire()) lastHeldMs = t; });
        expect(lastHeldMs).toBeLessThan(3000);
        expect(isGunTechHoldingFire()).toBe(false);
        expect(getGunTechView().move).toBeNull();
      });
    }
  }
});

describe('安全弁: 離しの知らせが届かなくても溜めは上限で消える', () => {
  it('押したまま(離しが来ない): 上限までは止め、上限を過ぎたら止めない・溜めも消える', () => {
    setup('handgun-t1-crossbow', 'headshot', false);
    gunTechPressDown(null);
    run(WT_CHARGE_MAX_HOLD_MS - 200);
    expect(isGunTechHoldingFire()).toBe(true);
    run(400);
    expect(isGunTechHoldingFire()).toBe(false);
    expect(gunTechChargeForTest()).toBeNull();
    // 上限を過ぎてから離しても技は出ない(今まで通りの離し)。
    expect(gunTechReleaseUp().kind).toBe('normal');
  });
  it('毎フレームの進行が来なくても(止まっている間・取りこぼし)、上限を過ぎた溜めはオート射撃を止めない', () => {
    setup('handgun-t1-crossbow', 'headshot', false);
    gunTechPressDown(null);
    now += WT_GLOW_DELAY_MS + 10;
    expect(isGunTechHoldingFire()).toBe(true);
    now += WT_CHARGE_MAX_HOLD_MS;
    expect(isGunTechHoldingFire()).toBe(false);
    expect(gunTechReleaseUp().kind).toBe('normal');
  });
  it('純関数: 止めるのは 0.15 秒から上限まで・高速スキャンは止めないので上限の対象外', () => {
    const c = { pressAt: 0, gunId: 'g', gunKey: 'k', tech: 'headshot' as const, health: 1, aim: null, dead: false };
    expect(gunTechHoldsFire(c, WT_GLOW_DELAY_MS - 1)).toBe(false);
    expect(gunTechHoldsFire(c, WT_GLOW_DELAY_MS)).toBe(true);
    expect(gunTechHoldsFire(c, WT_CHARGE_MAX_HOLD_MS - 1)).toBe(true);
    expect(gunTechHoldsFire(c, WT_CHARGE_MAX_HOLD_MS)).toBe(false);
    expect(gunTechChargeExpired({ ...c, tech: 'fast-scan' }, WT_CHARGE_MAX_HOLD_MS * 10)).toBe(false);
  });
  it('上限はヘッドショットの最終段より十分長く(普通の溜めの操作に触れない)、10秒以内(必ず戻る)', () => {
    expect(WT_CHARGE_MAX_HOLD_MS).toBeGreaterThanOrEqual(1800 * 3);
    expect(WT_CHARGE_MAX_HOLD_MS).toBeLessThanOrEqual(10_000); // 取りこぼしても10秒以内にオート射撃が戻る
  });
});

describe('新しいランへ溜めを持ち越さない', () => {
  it('溜めたまま gameTime が戻った(新しいラン)=溜めは消える', () => {
    setup('handgun-t1-crossbow', 'headshot', false);
    gunTechPressDown(null);
    run(300);
    expect(isGunTechHoldingFire()).toBe(true);
    useGameStore.setState({ gameTime: 0 });
    tickGunTech(0, false);
    expect(gunTechChargeForTest()).toBeNull();
    expect(isGunTechHoldingFire()).toBe(false);
  });
});

describe('グラヴィティガン: ブラックホールの後も塊を撃ち続ける(社長実例2026-12-05)', () => {
  it('ブラックホールを出した後、留まる塊がある間も・消えた後も、通常の塊を撃つ', () => {
    setup(BLOB_WEAPON_KEY, 'black-hole', true);
    const seen = new Set<string>();
    let normalAfter = 0;
    let after = false;
    const frame = () => {
      const gt = useGameStore.getState().gameTime;
      useGameStore.getState().tickReload();
      useGameStore.getState().autoSwitchIfDry();
      tickNewGuns({ gameTime: gt, dtSec: 0.016, moveInput: false });
      for (const b of getNewGunsView().blobs) if (!seen.has(b.id)) { seen.add(b.id); if (after && !b.hold) normalAfter++; }
    };
    run(1000, frame);
    gunTechPressDown(null);
    run(700, frame);
    expect(gunTechReleaseHandled()).toBe(true);
    expect(getNewGunsView().blobs.some(b => b.hold)).toBe(true);
    after = true;
    run(12000, frame);
    expect(isGunTechHoldingFire()).toBe(false);
    expect(normalAfter).toBeGreaterThanOrEqual(3);
  });
});

describe('呪い殺す: 溜めの間に亡霊の花が咲く(絵だけ・社長指示2026-12-05)', () => {
  it('並び: 10本・足元から 40〜110px(地面の楕円)・花のコマ(4〜7)だけ・溜まる(0.5秒)までに6本が咲き始める', async () => {
    const { curseBloomFlowers, CURSE_FLOWER_MAX, CURSE_FLOWER_EARLY } = await import('./weaponTechniques');
    const fl = curseBloomFlowers(12345);
    expect(fl.length).toBe(CURSE_FLOWER_MAX);
    for (const f of fl) {
      const r = Math.hypot(f.dx, f.dy / 0.6);
      expect(r).toBeGreaterThanOrEqual(40 - 1e-6);
      expect(r).toBeLessThanOrEqual(110 + 1e-6);
      expect(f.variant).toBeGreaterThanOrEqual(4);
      expect(f.variant).toBeLessThanOrEqual(7);
    }
    expect(fl.filter(f => f.appearMs < 500 - WT_GLOW_DELAY_MS).length).toBe(CURSE_FLOWER_EARLY);
    expect(curseBloomFlowers(12345)).toEqual(fl); // 同じ溜めは同じ並び(毎フレーム揺れない)
  });
  it('姿: 下から伸びて少し行き過ぎて戻る/溜めが消えたらゆっくり萎む/放ったら約0.15秒で消える', async () => {
    const { curseFlowerState, CURSE_FLOWER_GROW_MS, CURSE_FLOWER_WILT_MS, CURSE_FLOWER_SCATTER_MS } = await import('./weaponTechniques');
    const f = { dx: 50, dy: 0, variant: 5, scale: 0.7, flip: false, appearMs: 0, phase: 0 };
    const b = { x: 0, y: 0, startAt: 1000, endAt: null, fired: false, seed: 1 };
    expect(curseFlowerState(b, f, 1000)).toBeNull();
    const mid = curseFlowerState(b, f, 1000 + CURSE_FLOWER_GROW_MS * 0.3)!;
    const peak = Math.max(...Array.from({ length: 40 }, (_, i) => curseFlowerState(b, f, 1000 + (CURSE_FLOWER_GROW_MS * (i + 1)) / 40)!.rise));
    expect(mid.rise).toBeGreaterThan(0);
    expect(mid.rise).toBeLessThan(1);
    expect(peak).toBeGreaterThan(1); // 行き過ぎ
    expect(curseFlowerState(b, f, 1000 + CURSE_FLOWER_GROW_MS)!.rise).toBeCloseTo(1, 5);
    const wilt = { ...b, endAt: 2000 };
    expect(curseFlowerState(wilt, f, 2000 + CURSE_FLOWER_WILT_MS * 0.5)!.alpha).toBeGreaterThan(0.1);
    expect(curseFlowerState(wilt, f, 2000 + CURSE_FLOWER_WILT_MS + 1)).toBeNull();
    const fired = { ...b, endAt: 2000, fired: true };
    expect(curseFlowerState(fired, f, 2000 + CURSE_FLOWER_SCATTER_MS * 0.5)!.puff).toBeGreaterThan(1);
    expect(curseFlowerState(fired, f, 2000 + CURSE_FLOWER_SCATTER_MS + 1)).toBeNull();
    // 溜めが消えた後に咲く予定だった花は咲かない。
    expect(curseFlowerState(wilt, { ...f, appearMs: 1500 }, 2600)).toBeNull();
  });
  it('進行: 溜めの光が出たら咲き始める・溜めを動いて消すと萎む・技が出たら散る', async () => {
    const { getGunTechCurseBloom, noteGunTechOrbitCount } = await import('./gunTechRun');
    const { SATELLITE_WEAPON_KEY } = await import('./satelliteOrbit');
    setup(SATELLITE_WEAPON_KEY, 'curse-kill', false);
    noteGunTechOrbitCount(3);
    gunTechPressDown(null);
    run(100);
    expect(getGunTechCurseBloom()).toBeNull(); // 0.15 秒までは咲かない(タップでは咲かない)
    run(200);
    const b1 = getGunTechCurseBloom();
    expect(b1?.bloom.endAt).toBeNull();
    expect(b1?.flowers.length).toBe(10);
    run(400);
    expect(gunTechReleaseHandled()).toBe(true);
    expect(getGunTechCurseBloom()?.bloom.fired).toBe(true);
    run(400);
    expect(getGunTechCurseBloom()).toBeNull();
    // 動いて消した溜め=萎む(散らない)。
    useGameStore.setState(s => ({ player: { ...s.player, gunTechReadyAt: {} } }));
    noteGunTechOrbitCount(3);
    gunTechPressDown(null);
    run(400);
    expect(getGunTechCurseBloom()?.bloom.endAt).toBeNull();
    now += 16; tickGunTech(useGameStore.getState().gameTime, true);
    const w = getGunTechCurseBloom();
    expect(w?.bloom.endAt).not.toBeNull();
    expect(w?.bloom.fired).toBe(false);
  });
});
