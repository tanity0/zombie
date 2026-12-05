// WEAKNESS_LAB 一時停止(オプション)から銃を持ち替えた直後に、オート射撃と武器の技が出る
// (社長報告2026-12-05「オプションから武器を切り替えたら出ない」「グラヴィティガンが止まってる」)。
// 原因: 持ち替えが新しい id の銃を入れるのに activeWeaponId を古い銃のままにしていた。getActiveGun(先頭の銃へ落ちる)で
//       読む普通の銃は撃てても、id を厳密に見る経路(塊・アイレーザー・火炎放射器・全弾発射の撃ち出し等)が止まっていた。
// 不変条件: ①持ち替えた後、activeWeaponId は手の銃を指す(全部の銃) ②前の銃の装填中・装備を外した状態・技の溜めを持ち越さない
//          ③持ち替え直後に撃つ(通常の弾の銃=fireWeapon / グラヴィティガン=塊) ④持ち替え直後に技の溜めが入る
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGameStore } from '../store/gameStore';
import { createWeapon, getActiveGun, fireWeapon, isManualOnlyGunKey } from './weaponUtils';
import { beginPracticeRun, endPracticeRun, practiceSlotByKey, WEAKNESS_LAB_SLOT_KEY } from './bossPractice';
import { weaknessLabTick, requestWeaknessLabGun, WEAK_LAB_GUN_KEYS } from './weaknessLabTick';
import { gunTechPressDown, getGunTechView, isGunTechHoldingFire, resetGunTechRun, tickGunTech } from './gunTechRun';
import { tickNewGuns, getNewGunsView, resetNewGunsTick } from './newGunsTick';
import { BLOB_WEAPON_KEY } from './blobShot';
import { SATELLITE_WEAPON_KEY } from './satelliteOrbit';
import { spawnEnemyAt } from './enemyUtils';
import { WEAPON_TECHNIQUE_TABLE } from '../data/weaponTechniques';
import type { Player } from '../types/game';

vi.mock('../audio/audioManager', async (orig) => ({ ...(await orig<typeof import('../audio/audioManager')>()), playEnemyDeath: () => {}, playSfx: () => {}, playSfxLayers: () => {} }));

let now = 3_000_000;
beforeEach(() => {
  now = 3_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  resetGunTechRun(); resetNewGunsTick();
  const slot = practiceSlotByKey(WEAKNESS_LAB_SLOT_KEY);
  if (!slot) throw new Error('弱点実験室の枠が無い');
  beginPracticeRun(slot, { stageId: 'stage-1', mission: 'm1', free: false });
});
afterEach(() => { endPracticeRun(); vi.restoreAllMocks(); });

/** 実験室に入った直後の手(最初の銃=handgun-t1)。技は全部の銃に付ける(実験室の runWeaponUnlocks と同じ)。 */
const setup = (): Player => {
  useGameStore.getState().resetGame('warrior');
  const base = useGameStore.getState().player;
  const gun = createWeapon('handgun-t1');
  const p: Player = {
    ...base, health: 100, maxHealth: 100, weapons: [gun, ...base.weapons.filter(w => w.isMelee)], activeWeaponId: gun.id,
    weaponTechniques: { ...WEAPON_TECHNIQUE_TABLE }, gunTechReadyAt: {},
    // 前の銃が装填中だった(持ち越してはいけない)
    reloadingWeaponId: gun.id, reloadEndsAt: now + 5000,
  };
  const e = spawnEnemyAt('zombie', p.x + 160, p.y, 0); e.id = 'e1'; e.health = 1e9; e.maxHealth = 1e9; e.speed = 0; e.fixed = true;
  const gb = useGameStore.getState().gameBounds;
  useGameStore.setState({
    gameTime: 10_000, player: p, enemies: [e], projectiles: [], swipeDirection: null, autoFireOff: true,
    camera: { x: p.x + p.width / 2 - gb.width / 2, y: p.y + p.height / 2 - gb.height / 2 }, viewZoom: 1,
  });
  return p;
};

/** 一時停止の銃の一覧で選ぶ → 次のフレームで持ち替わる。 */
const step = (): void => {
  now += 16;
  useGameStore.setState(s => ({ gameTime: s.gameTime + 16 }));
  tickNewGuns({ gameTime: useGameStore.getState().gameTime, dtSec: 0.016, moveInput: false });
};
const swapTo = (key: string): void => {
  requestWeaknessLabGun(key);
  weaknessLabTick(useGameStore.getState().gameTime);
};

describe('弱点実験室: 一時停止から持ち替えた直後', () => {
  it('選べる銃がある(通常/アイレーザー/火炎放射器/塊弾/呪銃/スキャン/PHILL/シグナルのどれかを含む)', () => {
    expect(WEAK_LAB_GUN_KEYS.length).toBeGreaterThan(5);
  });

  for (const key of WEAK_LAB_GUN_KEYS) {
    it(`${key}: 構えている銃の id が新しい銃を指し、前の銃の装填中・装備を外した状態を持ち越さない(2回続けて持ち替えても)`, () => {
      setup();
      for (const k of [key, WEAK_LAB_GUN_KEYS[0] === key ? WEAK_LAB_GUN_KEYS[1] : WEAK_LAB_GUN_KEYS[0], key]) {
        swapTo(k);
        const st = useGameStore.getState();
        const held = st.player.weapons.find(w => w.id === st.player.activeWeaponId);
        expect(held?.key).toBe(k);
        expect(getActiveGun(st.player)?.id).toBe(st.player.activeWeaponId);
        expect(st.player.reloadingWeaponId).toBe('');
        expect(st.autoFireOff).toBe(false);
        expect(isGunTechHoldingFire()).toBe(false);
      }
    });

    it(`${key}: 持ち替え直後に技の溜めが入る(技を持つ銃)`, () => {
      setup();
      swapTo(key);
      // 呪い殺すは回っている衛星弾が要る(仕様): 構えて増えるのを待ってから押す。
      if (key === SATELLITE_WEAPON_KEY) {
        for (let t = 0; t < 6000 && getNewGunsView().orbit === null; t += 16) step();
        for (let t = 0; t < 3000; t += 16) step();
      }
      gunTechPressDown(null);
      const tech = (WEAPON_TECHNIQUE_TABLE as Record<string, unknown>)[key];
      const c = getGunTechView().charge;
      if (tech) {
        expect(c?.gunKey).toBe(key);
        expect(c?.gunId).toBe(useGameStore.getState().player.activeWeaponId);
        now += 32; useGameStore.setState(s => ({ gameTime: s.gameTime + 32 }));
        tickGunTech(useGameStore.getState().gameTime, false);
        expect(getGunTechView().charge?.dead).toBe(false); // 持ち替え扱いで消えない
      }
    });
  }

  it('通常の弾の銃: 持ち替え直後に撃つ', () => {
    for (const key of WEAK_LAB_GUN_KEYS) {
      setup();
      swapTo(key);
      const st = useGameStore.getState();
      const gun = getActiveGun(st.player);
      if (!gun || gun.nonProjectile || gun.category === 'phill' || isManualOnlyGunKey(gun.key) || gun.key === BLOB_WEAPON_KEY || gun.noAmmo) continue;
      // 敵の距離は2通り(射程の短いパイルドライバー=寄せる / 至近で斬りに変わるガンブレード=離す)。どちらかで弾が出る。
      const shots = [50, 160].map(d => fireWeapon(gun, st.player, st.enemies.map(e => ({ ...e, x: st.player.x + d, y: st.player.y }))).length);
      expect(Math.max(...shots), key).toBeGreaterThan(0);
    }
  });

  it('グラヴィティガン: 持ち替え直後に塊を撃つ(前は止まっていた)', () => {
    setup();
    swapTo(BLOB_WEAPON_KEY);
    let fired = false;
    for (let t = 0; t < 600 && !fired; t += 16) {
      now += 16;
      useGameStore.setState(s => ({ gameTime: s.gameTime + 16 }));
      tickNewGuns({ gameTime: useGameStore.getState().gameTime, dtSec: 0.016, moveInput: false });
      fired = getNewGunsView().blobs.length > 0;
    }
    expect(fired).toBe(true);
  });
});
