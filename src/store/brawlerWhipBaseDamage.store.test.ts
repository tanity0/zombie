// ★格闘・鞭の素ダメージの土台を近接武器(ナイフ系)から切り離した(社長指示2026-11-29「ナイフの影響の外にしよう。そもそも表示上ナイフを装備してないのだから。」「鞭も外す」)。
// 土台=そのサブウェポン自身のLv(Lv1 20 / Lv2 28 / Lv3 38)。上に掛かる倍率(ストライカー×1.5・装備の damageMult・鞭の0.25 等)は今どおり。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  useGameStore, brawlerSwingBaseDamage, meleeSwingBaseDamage, whipBaseDamage, WHIP_BASE_DAMAGE_BY_LEVEL,
} from './gameStore';
import type { Enemy, Player } from '../types/game';
import { spawnEnemyAt } from '../utils/enemyUtils';
import { createWeapon } from '../utils/weaponUtils';
import { BRAWLER_BASE_DAMAGE_BY_LEVEL, brawlerBaseDamage } from '../utils/brawler';

const DAGGER = 'hatchet-t2'; // ダガー(damage 14)
const ANTI_MUTANT = 'anti-mutant-knife-t5'; // 対変異体ナイフ(damage 50)

let now = 9_000_000;
const st = () => useGameStore.getState();

const withMelee = (p: Player, key: string): Player => ({ ...p, weapons: p.weapons.map(w => (w.isMelee ? createWeapon(key) : w)) });

const setup = (cls: 'warrior' | 'rogue', sub: 'brawler' | 'whip', lv: number, meleeKey: string) => {
  st().resetGame(cls);
  useGameStore.setState(s => ({
    m0Unlocked: { ...s.m0Unlocked, melee: true, crit: true },
    player: withMelee({
      ...s.player, health: 9999, maxHealth: 9999, invulnerable: false,
      subWeapons: [sub], subWeaponLevels: { [sub]: lv }, lastDirection: { x: 1, y: 0 },
    }, meleeKey),
  }));
};
const place = (): Enemy => {
  const p = st().player;
  const e = spawnEnemyAt('zombie', 0, 0, st().gameTime);
  return {
    ...e, id: 'z', x: p.x + p.width / 2 + 40 - e.width / 2, y: p.y + p.height / 2 - e.height / 2,
    health: 9_999_999, maxHealth: 9_999_999, dormant: false,
  } as Enemy;
};
/** 格闘の1段目を1発当てて、入ったダメージを返す。 */
const brawlerDealt = (cls: 'warrior' | 'rogue', lv: number, meleeKey: string): number => {
  setup(cls, 'brawler', lv, meleeKey);
  useGameStore.setState({ enemies: [place()] });
  const h0 = st().enemies[0].health;
  st().triggerCounter(undefined, {
    targetIds: ['z'], mult: 1, brawler: true, stunMs: 45, kb: { kind: 'none' }, postureMult: 1, pressedAt: Date.now(), combo: { move: 's1' },
  });
  return h0 - st().enemies.find(e => e.id === 'z')!.health;
};
/** 鞭を1振り当てて、入ったダメージを返す。 */
const whipDealt = (lv: number, meleeKey: string): number => {
  setup('warrior', 'whip', lv, meleeKey);
  useGameStore.setState({ enemies: [place()] });
  const h0 = st().enemies[0].health;
  st().performWhipStrike(['z'], { dir: { x: 1, y: 0 } });
  return h0 - st().enemies.find(e => e.id === 'z')!.health;
};

beforeEach(() => {
  now = 9_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(Math, 'random').mockReturnValue(0.99); // 会心を出さない
});
afterEach(() => { vi.restoreAllMocks(); });

describe('格闘の素ダメージの土台=格闘のLv(ナイフを見ない)', () => {
  it('定数: Lv1 20 / Lv2 28 / Lv3 38', () => {
    expect([...BRAWLER_BASE_DAMAGE_BY_LEVEL]).toEqual([0, 20, 28, 38]);
    expect([1, 2, 3].map(brawlerBaseDamage)).toEqual([20, 28, 38]);
  });
  it('式: ナイフの種類で変わらない・Lvで 20/28/38(戦士=倍率なし)', () => {
    for (const lv of [1, 2, 3]) {
      setup('warrior', 'brawler', lv, DAGGER);
      const a = brawlerSwingBaseDamage(st().player);
      setup('warrior', 'brawler', lv, ANTI_MUTANT);
      const b = brawlerSwingBaseDamage(st().player);
      expect(a).toBe(b);
      expect(a).toBeCloseTo([0, 20, 28, 38][lv], 9);
    }
    // 普通の近接の式はナイフのまま(格闘以外は変えない)
    setup('warrior', 'brawler', 1, ANTI_MUTANT);
    expect(meleeSwingBaseDamage(st().player.weapons.find(w => w.isMelee), st().player)).toBe(50);
  });
  it('ストライカー(盗賊)の ×1.5 は残る', () => {
    setup('rogue', 'brawler', 1, DAGGER);
    expect(brawlerSwingBaseDamage(st().player)).toBeCloseTo(20 * 1.5, 9);
  });
  it('装備の damageMult は残る', () => {
    setup('warrior', 'brawler', 2, DAGGER);
    useGameStore.setState(s => ({ player: { ...s.player, equipBonus: { ...(s.player.equipBonus ?? {}), damageMult: 1.2 } as Player['equipBonus'] } }));
    expect(brawlerSwingBaseDamage(st().player)).toBeCloseTo(28 * 1.2, 9);
  });
  it('実際の当たり: ダガーと対変異体ナイフで同じ・Lvの比は 20:28:38', () => {
    const d1 = brawlerDealt('warrior', 1, DAGGER);
    expect(d1).toBeGreaterThan(0);
    expect(brawlerDealt('warrior', 1, ANTI_MUTANT)).toBe(d1);
    expect(brawlerDealt('warrior', 3, DAGGER) / d1).toBeCloseTo(38 / 20, 1);
  });
});

describe('鞭の素ダメージの土台=鞭のLv(ナイフを見ない)', () => {
  it('定数: 格闘と同じ値を別の名前で持つ', () => {
    expect([...WHIP_BASE_DAMAGE_BY_LEVEL]).toEqual([0, 20, 28, 38]);
    expect(WHIP_BASE_DAMAGE_BY_LEVEL).not.toBe(BRAWLER_BASE_DAMAGE_BY_LEVEL);
  });
  it('式: ナイフの種類で変わらない・Lvで変わる', () => {
    for (const lv of [1, 2, 3]) {
      setup('warrior', 'whip', lv, DAGGER);
      const a = whipBaseDamage(st().player);
      setup('warrior', 'whip', lv, ANTI_MUTANT);
      expect(whipBaseDamage(st().player)).toBe(a);
      expect(a).toBe([0, 20, 28, 38][lv]);
    }
  });
  it('守護霊などの疑似プレイヤー(pseudoActor)も同じ式', () => {
    setup('warrior', 'whip', 2, ANTI_MUTANT);
    expect(whipBaseDamage({ ...st().player, pseudoActor: true } as Player)).toBe(28);
  });
  it('実際の振り: ダガーと対変異体ナイフで同じ・Lv1 の素の1発は 20×0.25=5', () => {
    const d1 = whipDealt(1, DAGGER);
    expect(d1).toBe(5);
    expect(whipDealt(1, ANTI_MUTANT)).toBe(d1);
  });
});
