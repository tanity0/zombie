// DPSシミュレーションモードの設定(research/DPS_SIM_PLAN.md「★DPSシミュレーションモード 発注書」「監査の反映」)。
//
// ★このモジュールは**設定の型・既定値・プリセット・検証と、出撃時に差し込む値への変換だけ**(純関数)。
// 倍率の式は持たない——熟練度の段→倍率は utils/mastery.masteryDamageMult、強化の段は utils/playerUpgrades の
// 正規化をそのまま通す(写さない=受け入れ条件1)。保存は sessionStorage だけ(開発用のプリセット・監査の反映 2)。
import type { CharacterClass, SkillKey, SubWeaponKey } from '../types/game';
import { CATALOG_GUN_KEYS, CATALOG_MELEE_KEYS } from './weaponUtils';
import { SUB_WEAPON_KEYS, CHARACTER_SUBWEAPON_KEYS, SKILL_KEYS, MAX_EQUIPPED_SKILLS, skillMaxLevel, classSubWeaponFor } from '../data/campaign';
import { GROWING_MASTERY_KEYS, MASTERY_MAX_LEVEL, MASTERY_MAX_MULT } from '../data/mastery';
import { masteryDamageMult } from './mastery';
import { PLAYER_UPGRADE_IDS, PLAYER_UPGRADE_MAX_LEVEL } from '../data/playerUpgrades';
import { normalizePlayerUpgrades } from './playerUpgrades';
import { equipmentById } from '../data/equipment';
import { DPS_SIM_EVENT_KINDS, type DpsSimEventKind, type DpsSimInjection, type DpsSimRuntime } from './dpsSimFlag';
import type { FixedGuardian } from '../data/fixedGuardians';

/** 対象のステージ(監査の反映 3: S0=訓練は対象外)。 */
export const DPS_SIM_STAGES: readonly string[] = ['stage-1', 'stage-2', 'stage-3', 'stage-4', 'stage-5', 'stage-6', 'stage-7', 'stage-ex1'];
/** 区域の欄が効かないステージ(その場の作りに置く=監査の反映 3)。S2=研究所 / S6・EX=洋館の通路。 */
export const DPS_SIM_AREA_FIXED_STAGES: readonly string[] = ['stage-2', 'stage-6', 'stage-ex1'];
export const DPS_SIM_CLASSES: readonly CharacterClass[] = ['warrior', 'mage', 'rogue', 'necromancer'];

export type DpsSimGrowthPreset = 'none' | 'seventy' | 'max';
export type DpsSimCritMode = 'roll' | 'always' | 'never';
export type DpsSimComboTarget = 'comboMaster' | 'brawler' | 'both';

export interface DpsSimConfig {
  stageId: string;
  /** 区域 0..4。 */
  area: number;
  /** ランク 1..7。 */
  rank: number;
  /** true=ランクは査定に任せる(推移を記録)。 */
  rankAssess: boolean;
  /** 強さに使う時刻(分・0..15)。 */
  strengthMin: number;
  characterClass: CharacterClass;
  gunKey: string;
  /** 近接武器(ナイフ系の CATALOG キー)。'' = なし。 */
  meleeKey: string;
  /** サブウェポン(刀・格闘・鞭もここ)と各Lv(1..3)。 */
  subs: { key: SubWeaponKey; level: number }[];
  /** スキルと各Lv。既定の枠は2(skillUncap=true で上限を外す・JSON に焼く)。 */
  skills: { key: SkillKey; level: number }[];
  skillUncap: boolean;
  /** 装備3枠(装備のid・''=なし)。 */
  equipment: { body: string; arms: string; accessory: string };
  /** 熟練度の段(1..10・全ての武器に同じ段)。 */
  masteryLevel: number;
  /** 強化の段(項目ごと 0..5)。 */
  upgrades: Partial<Record<string, number>>;
  playerLevel: number;
  /** ラン内の攻撃力カードの枚数。 */
  attackCards: number;
  /** 体力の割合の固定(0..1・既定1)。 */
  hpFrac: number;
  /** コンボの固定(0=実際に数える / N=Nで固定)と対象。 */
  comboFixed: number;
  comboTarget: DpsSimComboTarget;
  crit: DpsSimCritMode;
  /** 入れる事件(既定=空=全部止める)。 */
  events: DpsSimEventKind[];
  /** 特殊操作(一閃・格闘の技/気功)を自動で出すか。 */
  autoSpecials: boolean;
  /** 来た攻撃のうちカウンターを狙う割合(既定0.7)。 */
  counterRate: number;
  /** 守護霊の固定ビルドから読み込んだ時の印(JSON に残す)。 */
  fromGuardian?: string;
}

export const DPS_SIM_SKILL_RATE = 0.7; // 「最適の7割」(★社長の回答 4)

export const defaultDpsSimConfig = (): DpsSimConfig => ({
  stageId: 'stage-1', area: 0, rank: 4, rankAssess: false, strengthMin: 0,
  characterClass: 'warrior', gunKey: 'handgun-t1', meleeKey: 'knife-t1',
  subs: [{ key: classSubWeaponFor('warrior'), level: 1 }],
  skills: [], skillUncap: false,
  equipment: { body: '', arms: '', accessory: '' },
  masteryLevel: 1, upgrades: {}, playerLevel: 1, attackCards: 0,
  hpFrac: 1, comboFixed: 0, comboTarget: 'both', crit: 'roll',
  events: [], autoSpecials: true, counterRate: DPS_SIM_SKILL_RATE,
});

/** 育成の段のプリセット(熟練度・強化)。7割=上限の7割を四捨五入(熟練度 Lv7 / 強化 4段)。 */
export const growthPresetValues = (p: DpsSimGrowthPreset): { masteryLevel: number; upgradeLevel: number } => {
  if (p === 'max') return { masteryLevel: MASTERY_MAX_LEVEL, upgradeLevel: PLAYER_UPGRADE_MAX_LEVEL };
  if (p === 'seventy') return { masteryLevel: Math.round(MASTERY_MAX_LEVEL * 0.7), upgradeLevel: Math.round(PLAYER_UPGRADE_MAX_LEVEL * 0.7) };
  return { masteryLevel: 1, upgradeLevel: 0 };
};

export const applyGrowthPreset = (c: DpsSimConfig, p: DpsSimGrowthPreset): DpsSimConfig => {
  const v = growthPresetValues(p);
  return { ...c, masteryLevel: v.masteryLevel, upgrades: Object.fromEntries(PLAYER_UPGRADE_IDS.map(id => [id, v.upgradeLevel])) };
};

const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : dflt;
  return Math.max(lo, Math.min(hi, n));
};
const clampNum = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : dflt;
  return Math.max(lo, Math.min(hi, n));
};

/** 入力(画面・__dpsSim・sessionStorage)を正しい形へ畳む。知らないキー・範囲外は既定へ寄せる。 */
export const normalizeDpsSimConfig = (raw: unknown): DpsSimConfig => {
  const d = defaultDpsSimConfig();
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<DpsSimConfig>;
  const characterClass = DPS_SIM_CLASSES.includes(r.characterClass as CharacterClass) ? r.characterClass as CharacterClass : d.characterClass;
  const subsIn = Array.isArray(r.subs) ? r.subs : [{ key: classSubWeaponFor(characterClass), level: 1 }];
  const validSub = (k: unknown): k is SubWeaponKey => typeof k === 'string'
    && ((SUB_WEAPON_KEYS as readonly string[]).includes(k) || (CHARACTER_SUBWEAPON_KEYS as readonly string[]).includes(k));
  const subs = subsIn.filter(s => s && validSub(s.key))
    .map(s => ({ key: s.key, level: clampInt(s.level, 1, 3, 1) }))
    .filter((s, i, a) => a.findIndex(x => x.key === s.key) === i);
  const skillUncap = r.skillUncap === true;
  const skills = (Array.isArray(r.skills) ? r.skills : [])
    .filter(s => s && (SKILL_KEYS as readonly string[]).includes(s.key))
    .map(s => ({ key: s.key, level: clampInt(s.level, 1, skillMaxLevel(s.key), 1) }))
    .filter((s, i, a) => a.findIndex(x => x.key === s.key) === i)
    .slice(0, skillUncap ? 99 : MAX_EQUIPPED_SKILLS);
  const eq = (r.equipment ?? {}) as Partial<DpsSimConfig['equipment']>;
  const eqOk = (slot: 'body' | 'arms' | 'accessory', id: unknown): string => {
    if (typeof id !== 'string' || !id) return '';
    const def = equipmentById(id);
    return def && def.slot === slot ? def.id : '';
  };
  const upgrades: Partial<Record<string, number>> = {};
  for (const id of PLAYER_UPGRADE_IDS) upgrades[id] = clampInt(r.upgrades?.[id], 0, PLAYER_UPGRADE_MAX_LEVEL, 0);
  return {
    stageId: DPS_SIM_STAGES.includes(r.stageId as string) ? r.stageId as string : d.stageId,
    area: clampInt(r.area, 0, 4, d.area),
    rank: clampInt(r.rank, 1, 7, d.rank),
    rankAssess: r.rankAssess === true,
    strengthMin: clampNum(r.strengthMin, 0, 15, d.strengthMin),
    characterClass,
    gunKey: CATALOG_GUN_KEYS.includes(r.gunKey as string) ? r.gunKey as string : d.gunKey,
    meleeKey: r.meleeKey === '' ? '' : CATALOG_MELEE_KEYS.includes(r.meleeKey as string) ? r.meleeKey as string : d.meleeKey,
    subs,
    skills,
    skillUncap,
    equipment: { body: eqOk('body', eq.body), arms: eqOk('arms', eq.arms), accessory: eqOk('accessory', eq.accessory) },
    masteryLevel: clampInt(r.masteryLevel, 1, MASTERY_MAX_LEVEL, d.masteryLevel),
    upgrades,
    playerLevel: clampInt(r.playerLevel, 1, 99, d.playerLevel),
    attackCards: clampInt(r.attackCards, 0, 99, d.attackCards),
    hpFrac: clampNum(r.hpFrac, 0.01, 1, d.hpFrac),
    comboFixed: clampInt(r.comboFixed, 0, 99, d.comboFixed),
    comboTarget: r.comboTarget === 'comboMaster' || r.comboTarget === 'brawler' ? r.comboTarget : 'both',
    crit: r.crit === 'always' || r.crit === 'never' ? r.crit : 'roll',
    events: (Array.isArray(r.events) ? r.events : []).filter((k): k is DpsSimEventKind => DPS_SIM_EVENT_KINDS.includes(k as DpsSimEventKind)),
    autoSpecials: r.autoSpecials !== false,
    counterRate: clampNum(r.counterRate, 0, 1, d.counterRate),
    ...(typeof r.fromGuardian === 'string' ? { fromGuardian: r.fromGuardian } : {}),
  };
};

/** 熟練度の焼き値(player.masteryMult と同じ形)。utils/mastery.masteryMultTable と同じ組み方(`max` は固定の×1.9・Lv1=1 は載せない)。 */
export const dpsSimMasteryTable = (level: number): Record<string, number> => {
  const out: Record<string, number> = { max: MASTERY_MAX_MULT };
  const m = masteryDamageMult(level);
  if (m !== 1) for (const k of GROWING_MASTERY_KEYS) out[k] = m;
  return out;
};

/** 出撃時に resetGame へ差し込む値(保存へは書かない)。 */
export const buildDpsSimInjection = (c: DpsSimConfig): DpsSimInjection => {
  const subs = c.subs.map(s => s.key as string);
  return {
    gunKey: c.gunKey,
    meleeKey: c.meleeKey || null,
    subs,
    subLevels: Object.fromEntries(c.subs.map(s => [s.key, s.level])),
    skills: c.skills.map(s => s.key as string),
    skillLevels: Object.fromEntries(c.skills.map(s => [s.key, s.level])),
    equipment: {
      ...(c.equipment.body ? { body: c.equipment.body } : {}),
      ...(c.equipment.arms ? { arms: c.equipment.arms } : {}),
      ...(c.equipment.accessory ? { accessory: c.equipment.accessory } : {}),
    },
    playerLevel: c.playerLevel,
    masteryMult: dpsSimMasteryTable(c.masteryLevel),
    upgrades: normalizePlayerUpgrades(Object.fromEntries(PLAYER_UPGRADE_IDS.map(id => {
      const lv = c.upgrades[id] ?? 0;
      return [id, { bought: lv, active: lv }];
    }))),
    attackCards: c.attackCards,
  };
};

/** 実行時の上書き値(出撃先・強さの時刻・ランク・事件)。 */
export const buildDpsSimRuntime = (c: DpsSimConfig): DpsSimRuntime => ({
  stageId: c.stageId,
  strengthTimeMs: Math.round(c.strengthMin * 60_000),
  fixedRank: c.rankAssess ? null : c.rank,
  events: new Set(c.events),
  crit: c.crit,
  comboFixed: c.comboFixed,
  comboTarget: c.comboTarget,
});

/** 守護霊の固定ビルド(data/fixedGuardians)を設定へ読み込む(ステージ・区域・育成などの場の設定は変えない)。 */
export const dpsSimConfigFromGuardian = (base: DpsSimConfig, g: FixedGuardian): DpsSimConfig => {
  const snap = g.profile.snapshot;
  if (!snap) return base;
  const subLv = snap.subWeaponLevels ?? {};
  return normalizeDpsSimConfig({
    ...base,
    characterClass: g.classId,
    gunKey: snap.activeGunKey ?? snap.gunKeys?.[0] ?? base.gunKey,
    meleeKey: snap.meleeKey ?? base.meleeKey,
    subs: (snap.subWeapons ?? []).map(k => ({ key: k, level: subLv[k] ?? 1 })),
    skills: (snap.skills ?? []).map(k => ({ key: k, level: snap.skillLevels?.[k] ?? 1 })),
    equipment: {
      body: snap.equipment?.body ?? '', arms: snap.equipment?.arms ?? '', accessory: snap.equipment?.accessory ?? '',
    },
    playerLevel: snap.level ?? base.playerLevel,
    fromGuardian: g.id,
  });
};

// ── プリセット(sessionStorage・開発用。保存=localStorage には書かない) ──────────────────────────────
export const DPS_SIM_PRESET_KEY = 'zombie:dpssim:presets';
export const DPS_SIM_LAST_KEY = 'zombie:dpssim:last';

const ss = (): Storage | null => {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; }
};
export const loadDpsSimPresets = (): Record<string, DpsSimConfig> => {
  try {
    const raw = ss()?.getItem(DPS_SIM_PRESET_KEY);
    const obj = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, normalizeDpsSimConfig(v)]));
  } catch { return {}; }
};
export const saveDpsSimPreset = (name: string, c: DpsSimConfig): void => {
  try { ss()?.setItem(DPS_SIM_PRESET_KEY, JSON.stringify({ ...loadDpsSimPresets(), [name]: c })); } catch { /* ignore */ }
};
export const loadDpsSimLast = (): DpsSimConfig => {
  try { const raw = ss()?.getItem(DPS_SIM_LAST_KEY); return normalizeDpsSimConfig(raw ? JSON.parse(raw) : {}); } catch { return defaultDpsSimConfig(); }
};
export const saveDpsSimLast = (c: DpsSimConfig): void => {
  try { ss()?.setItem(DPS_SIM_LAST_KEY, JSON.stringify(c)); } catch { /* ignore */ }
};
