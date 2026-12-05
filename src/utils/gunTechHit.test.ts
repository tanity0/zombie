// 武器の技の弾・範囲が「射程内の敵に当たってダメージが入る」ことの網(社長報告2026-12-05「技がぜんぜん当たらない」の調査で作った)。
// 弾の技は store の弾の進行(updateProjectiles・秒)と当たりの検出(checkProjectileEnemyCollisions)を 60fps 刻みで回す。
// 狙いは通常の射撃(fireWeapon)と同じ1本(aimDirection)なので、通常の弾と向き・速さ・寿命・発射点が一致することも固定する。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGameStore } from '../store/gameStore';
import { createWeapon, fireWeapon } from './weaponUtils';
import { spawnEnemyAt } from './enemyUtils';
import { checkProjectileEnemyCollisions } from './collisionUtils';
import { gunTechPressDown, gunTechReleaseUp, tickGunTech, resetGunTechRun } from './gunTechRun';
import type { WeaponTechniqueKey } from '../data/weaponTechniques';
import type { Player, Enemy } from '../types/game';

let now = 3_000_000;
const setup = (gunKey: string, tech: WeaponTechniqueKey, dx: number, dy: number): { p: Player; e: Enemy } => {
  useGameStore.getState().resetGame('warrior');
  const base = useGameStore.getState().player;
  const gun = { ...createWeapon(gunKey), magazine: 6 };
  const melee = base.weapons.filter(w => w.isMelee);
  const p: Player = { ...base, weapons: [gun, ...melee], activeWeaponId: gun.id, weaponTechniques: { [gunKey]: tech }, gunTechReadyAt: {} };
  const pc = { x: p.x + p.width / 2, y: p.y + p.height / 2 };
  const e0 = spawnEnemyAt('zombie', 0, 0, 0);
  const e: Enemy = { ...e0, id: 'tgt', x: pc.x + dx - e0.width / 2, y: pc.y + dy - e0.height / 2, health: 50_000, maxHealth: 50_000, speed: 0 };
  const gb = useGameStore.getState().gameBounds;
  useGameStore.setState({ player: p, enemies: [e], projectiles: [], swipeDirection: null, gameTime: 10_000, camera: { x: pc.x - gb.width / 2, y: pc.y - gb.height / 2 }, viewZoom: 1 });
  return { p, e };
};
const release = (heldMs = 700): void => {
  gunTechPressDown(null);
  now += heldMs;
  expect(gunTechReleaseUp().kind).toBe('tech');
};
/** 60fps で frames 回し、技の弾が敵に触れた回数を数える(当たりの検出は通常の弾と同じ関数)。 */
const runFrames = (frames: number): number => {
  let hits = 0;
  for (let i = 0; i < frames; i++) {
    now += 16;
    useGameStore.setState(s => ({ gameTime: s.gameTime + 16 }));
    tickGunTech(useGameStore.getState().gameTime, false);
    useGameStore.getState().updateProjectiles(0.016);
    const st = useGameStore.getState();
    for (const c of checkProjectileEnemyCollisions(st.projectiles, st.enemies)) {
      if (c.projectileId.startsWith('proj-tech-') && c.enemyId === 'tgt') hits++;
    }
  }
  return hits;
};

beforeEach(() => { now = 3_000_000; vi.spyOn(Date, 'now').mockImplementation(() => now); resetGunTechRun(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('技の弾は射程内の敵に当たる(通常の弾と同じ狙い・速さ・寿命)', () => {
  const bulletTechs: [string, WeaponTechniqueKey][] = [
    ['handgun-t1-crossbow', 'headshot'],
    ['rifle-t2', 'finishing-shot'],
    ['handgun-t3', 'impact-shot'],
    ['handgun-t2', 'full-burst'],
    ['handgun-t1', 'step-shot'],
  ];
  for (const [gunKey, tech] of bulletTechs) {
    it(`${tech}(${gunKey}): 右上 160/−40 の敵に当たる`, () => {
      setup(gunKey, tech, 160, -40);
      release();
      expect(runFrames(40)).toBeGreaterThan(0);
    });
  }
  it('ヘッドショットの弾は通常の弾と向き・速さ・寿命・発射点が同じ(威力だけ違う)', () => {
    const { e } = setup('handgun-t1-crossbow', 'headshot', 160, -40);
    const gun = useGameStore.getState().player.weapons.find(w => !w.isMelee)!;
    const normal = fireWeapon({ ...gun, lastFired: 0 }, useGameStore.getState().player, [e])[0];
    release();
    const tech = useGameStore.getState().projectiles.find(q => q.id.startsWith('proj-tech-'))!;
    expect(tech.direction.x).toBeCloseTo(normal.direction.x, 6);
    expect(tech.direction.y).toBeCloseTo(normal.direction.y, 6);
    expect(tech.speed).toBe(normal.speed);
    expect(tech.duration).toBe(normal.duration);
    expect(tech.x).toBe(normal.x);
    expect(tech.y).toBe(normal.y);
    expect(tech.width).toBe(normal.width);
  });
  it('当たった敵の体力が減る(衝撃弾以外は store の当たりの処理=useGameLoop が持つので、ここでは範囲の技で確かめる): 地面撃ち', () => {
    setup('shotgun-t1', 'ground-shot', 60, 30);
    release();
    expect(useGameStore.getState().enemies.find(x => x.id === 'tgt')!.health).toBeLessThan(50_000);
  });
});
