// WEAKNESS_LAB — 弱点実験室(research/GUN_WEAKNESS.md §5-5「まずテスト部屋で」)の当たりの判定と効き目。
// ★本編へ採用(research/GUN_WEAKNESS.md §6・社長2026-12-04「この状態で実装」): 弱点実験室の外=全ての出撃で効く。
//   止めるのは訓練(M0)だけ(§4-8=会心を封じているのと同じく教習の強さを変えない)。門は isWeaknessActive 1本。
//   弱点実験室(isWeaknessLabRun)は確認用の部屋として残る(銃の持ち替え=weaknessLabTick・一時停止の表示=PauseMenu)。
// ★PixiJS・store には依存しない(store の damageEnemy・useGameLoop・newGunsTick から読まれるため=循環importにしない)。
//   銃の種類は銃のキーの頭(handgun-/shotgun-/rifle-/glauncher-/phill-)で引く(CATALOG の category と一致することは weaknessLab.test が止める)。
//
// 効き目(§1-2・§4-1〜§4-3・§5):
//  - 雑魚(体勢値の無い敵): 弱点で当たると会心の率×1.5(抽選の時)。ダメージは「いまの値=弱点の値」(社長2026-12-04「いまあるダメージ値を弱点値にしてほしい」)
//    =弱点は今のまま・弱点でない銃/延焼の当たりは ÷1.5(WEAK_CHAFF_NON_WEAK_DAMAGE_MULT・呼び手が数字と damageEnemy の前に掛ける)。
//  - 体勢値持ち(usesPostureSystem): ダメージ・会心は変えない。1発ごとに銃の種類で決まった体勢を削る(postureChip の 'gun-weakness-*'・待ちなし・既存の削りと大きい方)。
//  - 見え方: 弱点の数字は飛び出して跳ねる(色は普段のまま・utils/weakNumberBounce)。弱点でない数字は普段の白を少しグレー寄り(NON_WEAK_NUMBER_COLOR)。
//    銃の当たりの血は、弱点=今のまま・弱点でない=量も飛ぶ距離も5割(§6)。
import type { Enemy, EnemyType } from '../types/game';
import { isWeaknessLabRun } from './bossPractice';
import { isGunWeaknessHit, type GunWeakKind } from '../data/gunWeakness';
import { getSelectedStageId } from '../data/progress';
import { usesPostureSystem } from './bossPosture';
import { weaknessPostureChip, type PostureChip } from './postureChip';

export { isWeaknessLabRun };
export type { GunWeakKind };

/** 雑魚に弱点で当たった時の会心の率の倍率(§1-2)。 */
export const WEAK_CHAFF_CRIT_MULT = 1.5;
/**
 * 雑魚に**弱点でない**銃・延焼で当たった時のダメージの倍率(社長2026-12-04「いまあるダメージ値を弱点値にしてほしい」=今の値が弱点の値・弱点でない=÷1.5)。
 * 弱点で当たった時は ×1(今のまま)。調整はこの1つ。
 */
export const WEAK_CHAFF_NON_WEAK_DAMAGE_MULT = 1 / 1.5;
/** 弱点でない銃の当たりの血(量と飛ぶ距離)の割合(§5-3 の 0.7 → §6 本編採用で 0.5)。 */
export const NON_WEAK_BLOOD_SCALE = 0.5;
/** 弱点でない銃・延焼の当たりの数字の色(§6「文字の白を少しグレー寄りに」)。普段の数字(#fef9c3)の代わり。会心の金・印・光る1発はそのまま。 */
export const NON_WEAK_NUMBER_COLOR = '#d4d8de';

/** 訓練(M0)のステージ ID(data/campaign)。ここでは弱点の仕組みを止める(§4-8)。 */
export const WEAKNESS_OFF_STAGE_ID = 'stage-tutorial';
/** 純関数: この出撃先で弱点の仕組みが効くか(§6=全ての出撃・訓練だけ止める)。 */
export const isWeaknessActiveFor = (stageId: string): boolean => stageId !== WEAKNESS_OFF_STAGE_ID;
/** 実行時: いまの出撃で弱点の仕組みが効くか(練習枠・弱点実験室・手触り実験室も枠の出撃先で決まる=訓練以外は効く)。 */
export const isWeaknessActive = (): boolean => isWeaknessActiveFor(getSelectedStageId());
// 弱点の数字の色は普段の数字のまま(社長指示2026-12-04「弱点の数字の文字の色はいままで通りで」=専用の色 WEAK_NUMBER_COLOR は廃止)。
/** 弱点の数字の大きさ(会心 1.35 より一回り大きい)。 */
/** 大きさの下限(実際の大きさはダメージの値で 1.4〜1.8=utils/weakNumberBounce の weakNumberScale)。 */
export const WEAK_NUMBER_SCALE = 1.4;
/** 弱点の数字の外側の暗い縁(1〜2px・明るい背景でも数字が沈まないように)。 */
export const WEAK_NUMBER_OUTLINE = 0x0b1220;

/** 守護霊の銃の弾の weaponKey(weaponUtils.GHOST_GUN_WEAPON_KEY と同じ値=一致は weaknessLab.test が止める)。 */
export const WEAK_GHOST_GUN_KEY = 'ghost-gun';

const GUN_PREFIX = /^(handgun|shotgun|rifle|glauncher|phill)-/;
/** 銃のキー(=銃の熟練度のキー)→ 弱点の種類。銃でないキー(サブウェポン・loadout・none 等)は null。 */
export const gunWeakKindOfKey = (key: string | null | undefined): GunWeakKind | null => {
  if (typeof key !== 'string') return null;
  const m = GUN_PREFIX.exec(key);
  return m ? (m[1] as GunWeakKind) : null;
};

/**
 * 弾の当たりの弱点の種類(§4-4)。プレイヤーが直接撃った銃の弾(熟練度のキーが銃のキー/PHILL 銃=熟練度は none の MAX 銃)と守護霊の銃
 * (ghostGunKey=ghostFiredGunKey で引いた実際の銃)だけ。敵の弾・打ち返した弾・タレット・味方・スキルの弾(熟練度のキーが銃でない)は null。
 */
export const projectileWeakKind = (
  p: { weaponKey?: string; masteryKey?: string; hostile?: boolean; reflected?: boolean } | undefined,
  ghostGunKey?: string,
): GunWeakKind | null => {
  if (!p || p.hostile || p.reflected) return null;
  if (p.weaponKey === WEAK_GHOST_GUN_KEY) return gunWeakKindOfKey(ghostGunKey);
  if (p.masteryKey !== undefined) {
    const k = gunWeakKindOfKey(p.masteryKey);
    if (k) return k;
    // PHILL 銃は熟練度が最初から MAX=弾の熟練度のキーは none(data/mastery の MASTERY_MAXED_GUNS)。
    return p.masteryKey === 'none' && gunWeakKindOfKey(p.weaponKey) === 'phill' ? 'phill' : null;
  }
  return gunWeakKindOfKey(p.weaponKey);
};

/** 1つの当たりの効き目(純関数・部屋かどうかは呼び手が渡す)。 */
export interface WeakHit {
  /** 弱点の仕組みが効く出撃の、弱点の対象になる当たり(銃 or 延焼)か。false なら全部今のまま(名前は実験室の頃のまま)。 */
  inLab: boolean;
  /** 弱点で当たったか。 */
  weak: boolean;
  /** 体勢値持ちか(弱点でもダメージ・会心は変えない)。 */
  posture: boolean;
  dmgMult: number;
  critMult: number;
  /** 銃の当たりの血の量・飛ぶ距離の割合。 */
  bloodScale: number;
}
export const NO_WEAK_HIT: WeakHit = { inLab: false, weak: false, posture: false, dmgMult: 1, critMult: 1, bloodScale: 1 };

/** 純関数: 部屋か・敵・ステージ・当たりの種類 → 効き目。 */
export const weakHitOf = (
  inRoom: boolean,
  enemy: { type: EnemyType; colorTier?: Enemy['colorTier']; isNamed?: Enemy['isNamed'] } | undefined,
  stageId: string,
  kind: GunWeakKind | null | undefined,
): WeakHit => {
  if (!inRoom || !enemy || kind == null) return NO_WEAK_HIT;
  const weak = isGunWeaknessHit(enemy.type, stageId, kind);
  const posture = usesPostureSystem(enemy as Pick<Enemy, 'type' | 'colorTier' | 'isNamed'>);
  return {
    inLab: true, weak, posture,
    dmgMult: posture || weak ? 1 : WEAK_CHAFF_NON_WEAK_DAMAGE_MULT, // 体勢値持ちはダメージを変えない
    critMult: weak && !posture ? WEAK_CHAFF_CRIT_MULT : 1,
    bloodScale: weak ? 1 : NON_WEAK_BLOOD_SCALE,
  };
};

/** 実行時: いまの出撃・ステージで引く(訓練=NO_WEAK_HIT)。 */
export const weakHit = (
  enemy: { type: EnemyType; colorTier?: Enemy['colorTier']; isNamed?: Enemy['isNamed'] } | undefined,
  kind: GunWeakKind | null | undefined,
): WeakHit => {
  if (kind == null) return NO_WEAK_HIT;
  const stageId = getSelectedStageId();
  return isWeaknessActiveFor(stageId) ? weakHitOf(true, enemy, stageId, kind) : NO_WEAK_HIT;
};

/** 数字へ渡す印: 弱点=跳ねる(weak)・弱点の対象だが弱点でない=グレー寄り(nonWeak)・対象外(近接・サブ・訓練 等)=何も付けない。 */
export const weakNumberOpts = (h: { inLab: boolean; weak: boolean }): { weak: true } | { nonWeak: true } | Record<string, never> =>
  h.weak ? { weak: true } : (h.inLab ? { nonWeak: true } : {});

// ---------------------------------------------------------------------------------------------
// damageEnemy へ「この当たりの弱点の種類」を渡す口(体勢の削りは damageEnemy の中で決まるため)。
// 呼び手が withWeakKind で包んだ間だけ立つ。包まれていない当たり(近接・サブ・味方・敵)は弱点の対象外。
// ---------------------------------------------------------------------------------------------
let currentKind: GunWeakKind | null = null;
export const withWeakKind = <T>(kind: GunWeakKind | null, fn: () => T): T => {
  const prev = currentKind;
  currentKind = kind;
  try { return fn(); } finally { currentKind = prev; }
};
export const currentWeakKind = (): GunWeakKind | null => currentKind;

/**
 * damageEnemy の体勢の削りへ弱点の削りを重ねる(§4-1/§4-2)。訓練・包まれていない当たり・削らない当たり(skip)・
 * 体勢値の無い敵・弱点でない当たりは existing をそのまま返す。
 */
export const weaknessLabPostureChip = (enemy: Enemy, existing: PostureChip | null, skip: boolean): PostureChip | null => {
  if (skip || currentKind === null) return existing;
  const stageId = getSelectedStageId();
  if (!isWeaknessActiveFor(stageId)) return existing;
  const h = weakHitOf(true, enemy, stageId, currentKind);
  return h.weak && h.posture ? weaknessPostureChip(existing, currentKind) : existing;
};
