// 武器商人でサブウェポン(刀・犬・格闘・職スキル等)のLvを上げる値段。
// 社長指示2026-12-02「武器商人のレベル2以降の値段を階段にして」(Lv1=100・Lv2=200・Lv3=300)。
// 表示(ShopMenu)と購入(gameStore.buySkillCardFromShop / buyShopItem)はこの1本から値段を取る。
import type { SubWeaponKey } from '../types/game';
import { SHOP_ALCHEMY_COST } from './summonUtils';

// 各サブの基準値段(=Lv1の値段)。gameStore から同名で再exportしている。
export const SHOP_DOG_COST = 100;
export const SHOP_CLASS_SKILL_COST = 100;
export const SHOP_KATANA_COST = 100; // 格闘(brawler)も刀と同じ値段(research/BRAWLER.md §1)
export const SHOP_WHIP_COST = 100;
export const SHOP_TURRET_COST = 100;
export const SHOP_SHIJIN_COST = 100;
export const SHOP_SAGE_STONE_COST = 100;

/** Lv1の値段(基準)。ここに載らないサブは職スキル枠の値段。 */
export const subWeaponShopBaseCost = (skillKey: SubWeaponKey): number => {
  switch (skillKey) {
    case 'dog': return SHOP_DOG_COST;
    case 'katana':
    case 'brawler': return SHOP_KATANA_COST;
    case 'whip': return SHOP_WHIP_COST;
    case 'alchemy': return SHOP_ALCHEMY_COST;
    case 'turret': return SHOP_TURRET_COST;
    case 'shijin': return SHOP_SHIJIN_COST;
    case 'sage-stone': return SHOP_SAGE_STONE_COST;
    default: return SHOP_CLASS_SKILL_COST;
  }
};

/** 買うと何Lvになるか(1..3)ごとの倍率。基準100なら 100/200/300。 */
export const SUB_WEAPON_SHOP_LEVEL_MULTIPLIER = [1, 2, 3] as const;

/** 買うと nextLevel になる時の値段。nextLevel は 1..3 に丸める。 */
export const subWeaponShopCost = (skillKey: SubWeaponKey, nextLevel: number): number => {
  const lv = Math.max(1, Math.min(SUB_WEAPON_SHOP_LEVEL_MULTIPLIER.length, Math.floor(nextLevel)));
  return subWeaponShopBaseCost(skillKey) * SUB_WEAPON_SHOP_LEVEL_MULTIPLIER[lv - 1];
};

/**
 * 武器商人の棚に出す値段(ShopMenu の表示用)。買える時は「買うと currentLevel+1 になる値段」=購入と同じ値。
 * 上限で買えない時(maxed)は次の段が無いので、今のLvの値段を出す。
 */
export const subWeaponShopShelfCost = (skillKey: SubWeaponKey, currentLevel: number, maxed: boolean): number =>
  subWeaponShopCost(skillKey, maxed ? Math.max(1, currentLevel) : currentLevel + 1);
