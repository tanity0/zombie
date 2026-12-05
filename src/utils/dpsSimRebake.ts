// DPS部屋の「走らせたまま設定を変える」(updateDpsSim)のうち、ビルド(武器・サブ・スキル・装備・Lv・熟練度・強化・カード)を
// 出撃し直さずにプレイヤーへ焼き直す関数。
//
// ★resetGame の sim の焼き込み(gameStore.resetGame の `simInj` の枝)と**同じ関数を同じ順で通す**だけ。式は持たない。
//   焼き込みの側が変わったのにこちらが追従しないと黙ってずれるので、`dpsSimRebake.store.test.ts` が
//   「同じ設定で出撃し直した player」とビルドの欄を突き合わせて止める(実装精度の規律4)。
// sim 専用(呼ぶのは dpsSim.updateDpsSim だけ)。本編の経路からは呼ばれない。
import type { Player, SubWeaponKey, SkillKey } from '../types/game';
import type { MasteryKey } from '../data/mastery';
import { AMMO_MAX } from '../store/gameStore';
import { createWeapon } from './weaponUtils';
import { PLAYER_PROFILES } from '../data/playerProfiles';
import { equipmentById, emptyEquipLoadout, aggregateEquipBonus, equipMaxHealthOf } from '../data/equipment';
import {
  activeUpgradeLevel, effectiveAmmoMaxMap, growthAttackMult, growthGoldMult, growthMaxHpBonus, growthScoreMult, growthScrapMult,
  growthXpMult, growthCounterAcceptMs, type PlayerUpgradeState,
} from './playerUpgrades';
import { masteryLoadoutMult } from './mastery';
import { nextLevelThreshold } from './levelCurve';
import { STAT_CARD_ATK } from './upgradeUtils';
import { skillMaxLevel } from '../data/campaign';
import { emptyDashState } from './dashLocomotion';
import type { DpsSimInjection } from './dpsSimFlag';

/**
 * 今の player(位置・弾・向きなどの場の状態)を残し、ビルドの欄だけを inj で焼き直した player を返す(純関数)。
 * 武器・サブが入れ替わるので、リロード中・振り途中・一閃/格闘の動作中などの「その武器の途中の状態」は出撃直後と同じ0へ戻す。
 */
export const rebakeDpsSimPlayer = (p: Player, inj: DpsSimInjection): Player => {
  const weapons = [createWeapon(inj.gunKey), ...(inj.gunKey2 ? [createWeapon(inj.gunKey2)] : []), ...(inj.meleeKey ? [createWeapon(inj.meleeKey)] : [])];
  const loadout = emptyEquipLoadout();
  (['body', 'arms', 'accessory'] as const).forEach(slot => {
    const def = equipmentById(inj.equipment[slot]);
    if (def && def.slot === slot) loadout[slot] = def.id;
  });
  const meters = inj.upgrades as PlayerUpgradeState;
  const profile = PLAYER_PROFILES[p.characterClass] ?? PLAYER_PROFILES.warrior;
  const maxHealth = profile.maxHp + equipMaxHealthOf(loadout) + growthMaxHpBonus(activeUpgradeLevel(meters, 'health'));
  const level = inj.playerLevel > 1 ? Math.floor(inj.playerLevel) : 1;
  let expToNext = 5;
  for (let lv = 2; lv <= level; lv++) expToNext = nextLevelThreshold(lv, expToNext);
  const subs = Array.from(new Set(inj.subs as SubWeaponKey[]));
  const skills = Array.from(new Set(inj.skills as SkillKey[]));
  const masteryMult = inj.masteryMult as Partial<Record<MasteryKey, number>>;
  const { brawler: _drop, ...rest } = p; // 格闘の動作の状態は持ち越さない(出撃直後は未設定)
  void _drop;
  return {
    ...rest,
    weapons,
    activeWeaponId: weapons.find(w => !w.isMelee)?.id ?? '',
    maxHealth,
    health: Math.min(p.health, maxHealth),
    level,
    experience: 0,
    experienceToNextLevel: expToNext,
    growthAtkMult: growthAttackMult(activeUpgradeLevel(meters, 'attack')),
    levelAtkMult: 1 + STAT_CARD_ATK * Math.max(0, Math.floor(inj.attackCards)),
    masteryMult,
    masteryLoadoutMult: masteryLoadoutMult(masteryMult, {
      gunKeys: weapons.filter(w => !w.isMelee).map(w => w.key), meleeKey: weapons.find(w => w.isMelee)?.key, subs,
    }),
    growthScoreMult: growthScoreMult(meters),
    growthAmmoMax: effectiveAmmoMaxMap(AMMO_MAX, activeUpgradeLevel(meters, 'ammo')),
    growthGoldMult: growthGoldMult(activeUpgradeLevel(meters, 'gold')),
    growthXpMult: growthXpMult(activeUpgradeLevel(meters, 'xp')),
    growthCounterAcceptMs: growthCounterAcceptMs(activeUpgradeLevel(meters, 'counter')),
    ddaBaseHp: profile.maxHp + growthMaxHpBonus(activeUpgradeLevel(meters, 'health')),
    scrapMult: growthScrapMult(activeUpgradeLevel(meters, 'scrap')),
    subWeapons: subs,
    startingSubWeapons: [...subs],
    subWeaponLevels: Object.fromEntries(subs.map(k => [k, Math.max(1, Math.min(3, Math.floor(inj.subLevels[k] ?? 1)))])) as Partial<Record<SubWeaponKey, number>>,
    subWeaponCooldowns: {},
    skills,
    skillLevels: Object.fromEntries(skills.map(k => [k, Math.max(1, Math.min(skillMaxLevel(k), inj.skillLevels[k] ?? 1))])) as Partial<Record<SkillKey, number>>,
    equipment: loadout,
    equipBonus: aggregateEquipBonus(loadout),
    // その武器の途中の状態(出撃直後と同じ0)。
    reloadEndsAt: 0,
    reloadingWeaponId: '',
    meleeSwingAt: 0,
    meleeSwingCommitAt: 0,
    meleeSwingPressedAt: 0,
    pendingSwingAt: 0,
    huntingChargeStartedAt: 0,
    huntingCharged: false,
    huntingSequence: undefined, huntingSeqUntil: undefined, huntingSeqIssen: undefined,
    ...emptyDashState(),
  };
};
