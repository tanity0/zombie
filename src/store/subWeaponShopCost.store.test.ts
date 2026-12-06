// 社長指示2026-12-02「武器商人のレベル2以降の値段を階段にして」(Lv1=100・Lv2=200・Lv3=300)。
// 値段の階段と、棚の表示(ShopMenu が使う subWeaponShopShelfCost)と実際に引かれる額が同じことを固定する。
import { describe, it, expect } from 'vitest';
import { useGameStore } from './gameStore';
import { subWeaponShopCost, subWeaponShopShelfCost } from '../utils/subWeaponShopCost';
import type { SubWeaponKey } from '../types/game';

const st = () => useGameStore.getState();

describe('サブウェポンの値段は階段', () => {
  const keys: SubWeaponKey[] = ['dog', 'katana', 'brawler', 'whip', 'alchemy', 'turret', 'shijin', 'sage-stone', 'heavy-grenade', 'striker-hunting', 'marksman-trap'];
  for (const k of keys) {
    it(`${k}: Lv1=100 / Lv2=200 / Lv3=300`, () => {
      expect(subWeaponShopCost(k, 1)).toBe(100);
      expect(subWeaponShopCost(k, 2)).toBe(200);
      expect(subWeaponShopCost(k, 3)).toBe(300);
    });
  }
  it('範囲外のLvは1..3へ丸める', () => {
    expect(subWeaponShopCost('dog', 0)).toBe(100);
    expect(subWeaponShopCost('dog', 4)).toBe(300);
  });
  it('棚の値段: 買える時は次のLvの値段、上限なら今のLvの値段', () => {
    expect(subWeaponShopShelfCost('katana', 0, false)).toBe(100);
    expect(subWeaponShopShelfCost('katana', 1, false)).toBe(200);
    expect(subWeaponShopShelfCost('katana', 2, false)).toBe(300);
    expect(subWeaponShopShelfCost('katana', 3, true)).toBe(300);
  });
});

describe('棚の表示と実際に引かれる額が同じ', () => {
  for (const k of ['turret', 'katana', 'dog'] as const) {
    it(`${k}: Lv0→1→2→3 で 100/200/300 引かれ、各回の棚表示と一致する`, () => {
      st().resetGame('warrior');
      useGameStore.setState(s => ({
        unlockedShopSkillCards: { ...s.unlockedShopSkillCards, [k]: 3 },
        player: { ...s.player, straps: 10000, subWeapons: s.player.subWeapons.filter(x => x !== k), subWeaponLevels: { ...s.player.subWeaponLevels, [k]: 0 } },
      }));
      const paid: number[] = [];
      for (let i = 0; i < 3; i++) {
        const lv = st().player.subWeaponLevels[k] ?? 0;
        const shelf = subWeaponShopShelfCost(k, lv, false);
        const before = st().player.straps;
        expect(st().buySkillCardFromShop(k)).toBe(true);
        paid.push(before - st().player.straps);
        expect(before - st().player.straps).toBe(shelf);
      }
      expect(paid).toEqual([100, 200, 300]);
      expect(st().player.subWeaponLevels[k]).toBe(3);
    });
  }
  it('残高が次の段の値段に足りなければ買えない(Lv1→2 に 199 では買えない)', () => {
    st().resetGame('warrior');
    useGameStore.setState(s => ({
      unlockedShopSkillCards: { ...s.unlockedShopSkillCards, turret: 3 },
      player: { ...s.player, straps: 199, subWeapons: [...s.player.subWeapons.filter(x => x !== 'turret'), 'turret'], subWeaponLevels: { ...s.player.subWeaponLevels, turret: 1 } },
    }));
    expect(st().buySkillCardFromShop('turret')).toBe(false);
    expect(st().player.straps).toBe(199);
    useGameStore.setState(s => ({ player: { ...s.player, straps: 200 } }));
    expect(st().buySkillCardFromShop('turret')).toBe(true);
    expect(st().player.straps).toBe(0);
  });
  it('旧経路(buyShopItem の class-skill)も同じ階段', () => {
    st().resetGame('warrior');
    const key = st().player.subWeapons[0];
    const lv = st().player.subWeaponLevels[key] ?? 0;
    if (lv >= 3) return;
    useGameStore.setState(s => ({ player: { ...s.player, straps: 10000 } }));
    const before = st().player.straps;
    expect(st().buyShopItem('class-skill')).toBe(true);
    expect(before - st().player.straps).toBe(subWeaponShopCost(key, lv + 1));
  });
});
