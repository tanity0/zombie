// 武器の熟練度スキルの純関数(research/WEAPON_SKILLS.md 第2版)。台帳は src/data/weaponSkills.ts。
//
// ★ここには store も weaponUtils も import しない(純関数・循環 import 回避)。player は型だけ受ける。
// ★各経路は「スキルを持っているか」(weaponSkillOf / ownsWeaponSkill)と「倍率はいくつか」を、
//   下の小さな関数から引く(1つの大きな関数に詰めない)。
import {
  WEAPON_SKILLS, WEAPON_SKILL_TABLE, WEAPON_SKILL_UNLOCK_LEVELS, WS_AIR_SHOT_MULT, WS_AMMO_RECOVER_CHANCE, WS_BIG_MAG_BONUS,
  WS_BLAST_UP_MULT, WS_BREEDING_DOG_MULT, WS_BREEDING_SUMMON_MULT, WS_BROKEN_HUNT_MULT, WS_CRIT_UP, WS_FOCUS_NATIVE_GUNS,
  WS_FOCUS_SPREAD_MULT, WS_FUEL_FIRE_MULT, WS_HOLD_DOWN_SLOW_MULT, WS_LONG_RANGE_MULT, WS_PIERCE_CHAIN_STEP,
  WS_POINT_BLANK_MAX_MULT, WS_POINT_BLANK_NEAR_FRAC, WS_POSTURE_BREAK_MULT, WS_POSTURE_BREAK_SHOTGUN_ADD,
  WS_POWER_UP_MULT, WS_QUICK_DRAW_WAIT_MS, WS_QUICK_RELOAD_MULT, WS_RAPID_FIRE_COOLDOWN_MULT, WS_READ_SHOT_INTERVAL_MS,
  WS_REVENGE_MULT, WS_RICOCHET_CHAIN_ADD, WS_RICOCHET_CHAIN_MAX, WS_SCORCH_BURN_MULT, WS_SHATTER_MULT,
  WS_STILL_SHOT_CRIT, WS_STILL_SHOT_MIN_MS, WS_WEAK_SPOT_BOSS_DMG_MULT, WS_WEAK_SPOT_CHAFF_CRIT_MULT,
  type WeaponSkillKey, type WeaponSkillKind,
} from '../data/weaponSkills';
import type { Player, SummonKind, Weapon } from '../types/game';

/** 出撃に焼くスキルの表(銃キー→解放済みスキル)。 */
export type WeaponSkillTable = Partial<Record<string, readonly WeaponSkillKey[]>>;

type WithSkills = Pick<Player, 'weaponSkills'>;
type WithHeld = Pick<Player, 'weaponSkills' | 'weapons'>;

// ── 解放(§2) ───────────────────────────────────────────────────────────────

/** その銃の熟練度の段階で解放されているスキル(3以上で1段目・6以上で2段目)。台帳に無い銃は空。 */
export const unlockedWeaponSkills = (gunKey: string, level: number): WeaponSkillKey[] => {
  const row = WEAPON_SKILL_TABLE[gunKey];
  if (!row || !Number.isFinite(level)) return [];
  return row.filter((_, i) => level >= WEAPON_SKILL_UNLOCK_LEVELS[i]);
};

/** 出撃開始(resetGame)で焼く表。levels=銃キー→熟練度の段階。解放が無い銃は載せない。 */
export const weaponSkillsForRun = (levels: Partial<Record<string, number>>): Record<string, WeaponSkillKey[]> => {
  const out: Record<string, WeaponSkillKey[]> = {};
  for (const k of Object.keys(WEAPON_SKILL_TABLE)) {
    const s = unlockedWeaponSkills(k, levels[k] ?? 1);
    if (s.length > 0) out[k] = s;
  }
  return out;
};

/** DEV の ?wskill=all: 所持している全部の銃のスキルを2段とも解放した表。 */
export const weaponSkillsAllUnlocked = (gunKeys: readonly (string | undefined)[]): Record<string, WeaponSkillKey[]> => {
  const out: Record<string, WeaponSkillKey[]> = {};
  for (const k of gunKeys) if (k && WEAPON_SKILL_TABLE[k]) out[k] = [...WEAPON_SKILL_TABLE[k]];
  return out;
};

// ── 持っているか ─────────────────────────────────────────────────────────

/** その銃(銃キー)に、そのスキルが解放されているか(銃の性能のスキル=その銃の攻撃にだけ効く)。 */
export const weaponSkillOf = (p: WithSkills | undefined, weaponKey: string | undefined | null, skill: WeaponSkillKey): boolean =>
  !!p && typeof weaponKey === 'string' && (p.weaponSkills?.[weaponKey]?.includes(skill) ?? false);

/** 所持している銃のどれかに、そのスキルが解放されているか(持っているだけで効く効果。2丁でも1つ分)。 */
export const ownsWeaponSkill = (p: WithHeld | undefined, skill: WeaponSkillKey): boolean =>
  !!p && !!p.weaponSkills && p.weapons.some(w => !w.isMelee && weaponSkillOf(p, w.key, skill));

/** 所持している銃のうち、そのスキルを持つ銃(並びは所持の順)。 */
export const ownedGunsWithSkill = (p: WithHeld, skill: WeaponSkillKey): Weapon[] =>
  p.weapons.filter(w => !w.isMelee && weaponSkillOf(p, w.key, skill));

// ── 銃の性能(その銃の攻撃にだけ) ───────────────────────────────────────

/** 速射: 撃つ間隔 ×0.9。 */
export const wsFireCooldownMult = (p: WithSkills | undefined, key: string | undefined): number =>
  weaponSkillOf(p, key, 'rapid-fire') ? WS_RAPID_FIRE_COOLDOWN_MULT : 1;
/** 大容量弾倉: 弾倉 +1。 */
export const wsMagBonus = (p: WithSkills | undefined, key: string | undefined): number =>
  weaponSkillOf(p, key, 'big-mag') ? WS_BIG_MAG_BONUS : 0;
/** 早業装填: 装填の時間 ×0.75。 */
export const wsReloadMult = (p: WithSkills | undefined, key: string | undefined): number =>
  weaponSkillOf(p, key, 'quick-reload') ? WS_QUICK_RELOAD_MULT : 1;
/** 射程延長: 届く距離 ×1.2。 */
export const wsRangeMult = (p: WithSkills | undefined, key: string | undefined): number =>
  weaponSkillOf(p, key, 'long-range') ? WS_LONG_RANGE_MULT : 1;
/** 威力アップ: ×1.15。 */
export const wsDamageMult = (p: WithSkills | undefined, key: string | undefined): number =>
  weaponSkillOf(p, key, 'power-up') ? WS_POWER_UP_MULT : 1;

/**
 * 収束: 散弾の広がりに掛ける倍率。収束が売りの3丁は素の広がりを ×(1/0.7) にして、スキルありで今と同じ(=1)。
 * 疑似プレイヤー・ボット・DPS計測(`weaponSkillsNeutral`)は「収束あり」扱い=今の値のまま。
 */
export const wsSpreadMult = (p: Pick<Player, 'weaponSkills' | 'weaponSkillsNeutral' | 'pseudoActor'> | undefined, key: string | undefined): number => {
  const has = weaponSkillOf(p, key, 'focus');
  if (typeof key === 'string' && WS_FOCUS_NATIVE_GUNS.includes(key)) {
    if (has || !p || p.weaponSkillsNeutral || p.pseudoActor) return 1;
    return 1 / WS_FOCUS_SPREAD_MULT;
  }
  return has ? WS_FOCUS_SPREAD_MULT : 1;
};

/** 止め撃ち(立ち止まって0.3秒以上)+会心率アップ の会心率の上乗せ(0..1)。 */
export const wsCritBonus = (p: (WithSkills & Partial<Pick<Player, 'heavySniperStillMs'>>) | undefined, key: string | undefined): number =>
  (weaponSkillOf(p, key, 'still-shot') && (p?.heavySniperStillMs ?? 0) >= WS_STILL_SHOT_MIN_MS ? WS_STILL_SHOT_CRIT : 0)
  + (weaponSkillOf(p, key, 'crit-up') ? WS_CRIT_UP : 0);

/**
 * 崩し弾: 体勢値の削りが出た当たりの削り(%)。0 以下はそのまま(削れる条件は変えない)。
 * 散弾は 1射撃の最初の削りに +1 だけ(firstOfShot=この射撃でまだ足していない)。
 */
export const wsPostureChipPct = (pct: number, has: boolean, isShotgun: boolean, firstOfShot: boolean): number => {
  if (!has || !(pct > 0)) return pct;
  if (isShotgun) return firstOfShot ? pct + WS_POSTURE_BREAK_SHOTGUN_ADD : pct;
  return pct * WS_POSTURE_BREAK_MULT;
};

/** 至近の一撃: 撃った位置から敵まで。射程の1/4以内で ×1.3、射程で ×1.0、間は直線。 */
export const wsPointBlankMult = (dist: number, rangePx: number): number => {
  if (!(rangePx > 0) || !Number.isFinite(dist)) return 1;
  const near = rangePx * WS_POINT_BLANK_NEAR_FRAC;
  if (dist <= near) return WS_POINT_BLANK_MAX_MULT;
  if (dist >= rangePx) return 1;
  const t = (dist - near) / (rangePx - near);
  return WS_POINT_BLANK_MAX_MULT + (1 - WS_POINT_BLANK_MAX_MULT) * t;
};

/** 貫通の倍率(pierceIndex=この敵より前に貫いた数)。群れ抜き=1体ごと ×1.15(シャープシューター覚醒と重ねても ×1.15)。 */
export const wsPierceMult = (pierceIndex: number, sharpshooterAwaken: boolean, pierceChain: boolean): number => {
  if (!(pierceIndex > 0)) return 1;
  if (pierceChain) return Math.pow(WS_PIERCE_CHAIN_STEP, pierceIndex);
  return sharpshooterAwaken ? 1 : Math.pow(0.8, pierceIndex);
};

/** 当たった敵の状態(当たる所で集める)。 */
export interface WsHitTarget {
  /** 体勢が崩れたボスか(isBossPostureBroken)。 */
  broken?: boolean;
  /** 燃えているか。 */
  burning?: boolean;
  /** 遅くなっているか(アイスショット・重力・ボスの鈍足)。 */
  slowed?: boolean;
  /** 宙に浮いているか(brawlerAirborne)。 */
  airborne?: boolean;
  /** 撃った位置から敵までの距離と、その銃の射程(至近の一撃)。 */
  dist?: number;
  rangePx?: number;
}

/** 当たった時の倍率(至近の一撃・崩れ狙い・火に油・凍砕・撃ち落とし)。その銃の攻撃にだけ掛ける。 */
export const wsHitDamageMult = (p: WithSkills | undefined, key: string | undefined, t: WsHitTarget): number => {
  let m = 1;
  if (t.dist !== undefined && t.rangePx !== undefined && weaponSkillOf(p, key, 'point-blank')) m *= wsPointBlankMult(t.dist, t.rangePx);
  if (t.broken && weaponSkillOf(p, key, 'broken-hunt')) m *= WS_BROKEN_HUNT_MULT;
  if (t.burning && weaponSkillOf(p, key, 'fuel-fire')) m *= WS_FUEL_FIRE_MULT;
  if (t.slowed && weaponSkillOf(p, key, 'shatter')) m *= WS_SHATTER_MULT;
  if (t.airborne && weaponSkillOf(p, key, 'air-shot')) m *= WS_AIR_SHOT_MULT;
  return m;
};

/** 敵が遅くなっているか(アイスショット・重力・ボスの鈍足)。時計は gameTime。 */
export const isEnemySlowedForSkill = (
  e: { iceSlowUntil?: number; gravitySlowUntil?: number; bossSlowUntil?: number }, gameTime: number,
): boolean =>
  (e.iceSlowUntil ?? -Infinity) > gameTime || (e.gravitySlowUntil ?? -Infinity) > gameTime || (e.bossSlowUntil ?? -Infinity) > gameTime;

/** 敵が燃えているか。時計は gameTime。 */
export const isEnemyBurningForSkill = (e: { burnUntil?: number }, gameTime: number): boolean =>
  (e.burnUntil ?? -Infinity) > gameTime;

/** 弱点の当たりの効き目(weakHit の返り)を弱点特化で上書きする。雑魚=会心の倍率1.5→1.8、ボス=ダメージ×1.3。弱点でない時は変えない。 */
export const wsWeakHit = <T extends { weak: boolean; posture: boolean; dmgMult: number; critMult: number }>(h: T, has: boolean): T => {
  if (!has || !h.weak) return h;
  return h.posture
    ? { ...h, dmgMult: h.dmgMult * WS_WEAK_SPOT_BOSS_DMG_MULT }
    : { ...h, critMult: WS_WEAK_SPOT_CHAFF_CRIT_MULT };
};

/** 爆風拡大: その銃の爆発の半径 ×1.25。 */
export const wsBlastRadiusMult = (p: WithSkills | undefined, key: string | undefined): number =>
  weaponSkillOf(p, key, 'blast-up') ? WS_BLAST_UP_MULT : 1;

/** 弾薬回収: その銃で倒した時に弾倉へ1発戻す確率(持っていなければ0)。 */
export const wsAmmoRecoverChance = (p: WithSkills | undefined, key: string | undefined): number => {
  let c = 0;
  for (const s of ['ammo-recover-20', 'ammo-recover-50'] as const) if (weaponSkillOf(p, key, s)) c = Math.max(c, WS_AMMO_RECOVER_CHANCE[s] ?? 0);
  return c;
};

/**
 * 弾倉に1発戻す(会心の返し・弾薬回収・見切り・抜き撃ち)。上限=effectiveMagSize(cap)。予備弾は減らさない。
 * 無限弾・弾を持たない銃は戻さない。戻せない時は null。
 */
export const refundOneRound = (w: Pick<Weapon, 'magazine' | 'noAmmo' | 'infiniteAmmo' | 'isMelee'>, cap: number): number | null => {
  if (w.isMelee || w.noAmmo || w.infiniteAmmo) return null;
  const cur = w.magazine ?? 0;
  if (!(cur < cap)) return null;
  return cur + 1;
};

// ── 持っているだけで効く効果 ─────────────────────────────────────────────

/** 焦がし弾: 燃える時間(ms)。所持中は ×2。 */
export const wsBurnMs = (p: WithHeld | undefined, ms: number): number => (ownsWeaponSkill(p, 'scorch') ? ms * WS_SCORCH_BURN_MULT : ms);
/** 足止め: 遅くなる時間(ms)。所持中は ×2。 */
export const wsSlowMs = (p: WithHeld | undefined, ms: number): number => (ownsWeaponSkill(p, 'hold-down') ? ms * WS_HOLD_DOWN_SLOW_MULT : ms);
/** 跳弾がつながる段の上限(跳弾の冴え: +1段・覚醒の2段と重ねて最大3)。 */
export const wsRicochetMaxChain = (awakened: boolean, has: boolean): number =>
  Math.min(WS_RICOCHET_CHAIN_MAX, (awakened ? 2 : 1) + (has ? WS_RICOCHET_CHAIN_ADD : 0));
/** 見切り: 前回(lastAt・gameTime)から0.3秒経っているか。 */
export const wsReadShotReady = (lastAt: number | undefined, gameTime: number): boolean =>
  lastAt === undefined || gameTime - lastAt >= WS_READ_SHOT_INTERVAL_MS;
/** 飼育: 召喚の体力・攻撃の倍率(ドッグ=英雄の犬・サブの犬 ×2 / ほかの召喚 ×1.5)。守護霊は対象外。 */
export const wsBreedingMult = (p: WithHeld | undefined, kind: SummonKind | 'sub-dog' | 'clone'): number => {
  if (kind === 'ghost-ally' || !ownsWeaponSkill(p, 'breeding')) return 1;
  return kind === 'hero-dog' || kind === 'sub-dog' ? WS_BREEDING_DOG_MULT : WS_BREEDING_SUMMON_MULT;
};
/** 復讐: 赤のカウンターの威力 ×1.5。 */
export const wsRevengeMult = (p: WithHeld | undefined): number => (ownsWeaponSkill(p, 'revenge') ? WS_REVENGE_MULT : 1);

/**
 * 飼育の体力の掛け直し(割合を保って上下)。applied=今掛かっている倍率(未設定=1)、want=掛けたい倍率。
 * 変わらなければ null。
 */
export const rescaleSummonHp = (
  s: { health: number; maxHealth: number; breedingMult?: number }, want: number,
): { health: number; maxHealth: number; breedingMult: number } | null => {
  const applied = s.breedingMult ?? 1;
  if (applied === want || !(s.maxHealth > 0)) return null;
  const baseMax = s.maxHealth / applied;
  const frac = s.health / s.maxHealth;
  const maxHealth = baseMax * want;
  return { maxHealth, health: Math.max(0, frac * maxHealth), breedingMult: want };
};

/**
 * 抜き撃ち: 持ち替えた時に詰める発数。その銃が抜き撃ちを持ち・弾倉0・待ち(10秒・銃ごと)が明けていれば1。
 * 弁慶と重なったら多い方(benkeiRounds=弁慶が詰める発数・発動しない時0)。
 */
export const wsQuickDrawRounds = (has: boolean, magazine: number, readyAt: number | undefined, gameTime: number): number =>
  has && magazine <= 0 && (readyAt === undefined || gameTime >= readyAt) ? 1 : 0;
export const wsQuickDrawNextReadyAt = (gameTime: number): number => gameTime + WS_QUICK_DRAW_WAIT_MS;

/**
 * 1射撃に1度だけ(崩し弾の散弾・会心の返し): その射撃の番号を初めて見たら true を返して覚える。
 * 覚える数は上限つき(古い順に捨てる=有界)。
 */
export const WS_SHOT_ONCE_CAP = 256;
export const wsShotOnce = (seen: Set<string>, shotId: string): boolean => {
  if (!shotId || seen.has(shotId)) return false;
  seen.add(shotId);
  if (seen.size > WS_SHOT_ONCE_CAP) {
    const first = seen.values().next().value;
    if (first !== undefined) seen.delete(first);
  }
  return true;
};

// ── 見せ方(§4) ─────────────────────────────────────────────────────────────

/** 装備画面・ポーズ・リザルトに出す1行(名前・説明・解放済みか・解放の熟練度)。 */
export interface WeaponSkillLabel {
  key: WeaponSkillKey;
  name: string;
  desc: string;
  /** 効き方(gun=その銃の攻撃にだけ / held=持っているだけで効く)。見せ方で印を分ける。 */
  kind: WeaponSkillKind;
  unlocked: boolean;
  unlockLevel: number;
}

const labelsOf = (gunKey: string | undefined, unlocked: (i: number, k: WeaponSkillKey) => boolean): WeaponSkillLabel[] => {
  const row = gunKey ? WEAPON_SKILL_TABLE[gunKey] : undefined;
  if (!row) return [];
  return row.map((k, i) => ({
    key: k, name: WEAPON_SKILLS[k].name, desc: WEAPON_SKILLS[k].desc, kind: WEAPON_SKILLS[k].kind,
    unlocked: unlocked(i, k), unlockLevel: WEAPON_SKILL_UNLOCK_LEVELS[i],
  }));
};

/** 熟練度の段階から(装備画面)。台帳に無い銃(PHILL)は空。 */
export const weaponSkillLabelsForLevel = (gunKey: string | undefined, level: number | undefined): WeaponSkillLabel[] =>
  labelsOf(gunKey, i => (level ?? 0) >= WEAPON_SKILL_UNLOCK_LEVELS[i]);

/** この出撃で効いているかどうかから(ポーズ=焼いた player.weaponSkills を読む)。 */
export const weaponSkillLabelsForRun = (gunKey: string | undefined, p: WithSkills): WeaponSkillLabel[] =>
  labelsOf(gunKey, (_, k) => weaponSkillOf(p, gunKey, k));

/** 熟練度が before → after へ上がった時に解放されたスキルの名前(3・6 をまたいだ分)。 */
export const weaponSkillsUnlockedBetween = (gunKey: string | undefined, before: number, after: number): string[] => {
  const row = gunKey ? WEAPON_SKILL_TABLE[gunKey] : undefined;
  if (!row) return [];
  return row.filter((_, i) => before < WEAPON_SKILL_UNLOCK_LEVELS[i] && after >= WEAPON_SKILL_UNLOCK_LEVELS[i]).map(k => WEAPON_SKILLS[k].name);
};

/** 熟練度が before → after へ上がった時に解放されたスキル(名前と解放の熟練度=3か6)。リザルトの「会得」を段階が上がる瞬間に合わせて出すため。 */
export const weaponSkillUnlocksBetween = (gunKey: string | undefined, before: number, after: number): { name: string; level: number }[] => {
  const row = gunKey ? WEAPON_SKILL_TABLE[gunKey] : undefined;
  if (!row) return [];
  return row
    .map((k, i) => ({ name: WEAPON_SKILLS[k].name, level: WEAPON_SKILL_UNLOCK_LEVELS[i] as number }))
    .filter(u => before < u.level && after >= u.level);
};
