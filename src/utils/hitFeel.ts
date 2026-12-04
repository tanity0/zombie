// 手触りの本編採用分(社長裁定2026-12-03「推薦の形で採用」・手触り実験室 v0.25.6048 から本編へ移した6項目)。
// ここは**純関数と値の表だけ**(PixiJS・store・音に依存しない=単体テストの対象)。
// 実験室(utils/feelLab.ts)も同じ値・同じ関数をここから引く(実験室だけの項目=白・こもり・連続ヒット・破片・当たりの四角は feelLab.ts に残る)。
//  1. 段つきの全体停止(本編は「重い」と「とどめ」だけ。軽い当たりの全体停止は無い)
//  2. 先行ダック(重い一撃・カウンター・強個体/ボス級へのとどめで BGM を一瞬下げる。間隔を空ける)
//  5. 拾うたびに上がる音程の梯子
//  7. 来た向きの赤い縁
//  9. 低体力(25%未満)で色が抜け、心音が速まる
// 11. 最後の一撃の保護(本編のストーリーの通常戦だけ)
import type { EnemyType } from '../types/game';
import { brawlerEnemyClass } from './brawlerCombo';

// ---- 1. 段つきの全体停止(重い / とどめ) ------------------------------------------------------------
/** 区分(CLAUDE.md「敵の仕様は種類で固める」・brawlerEnemyClass と同じ3つ)。 */
export type HitFeelClass = 'mob' | 'strong' | 'boss';
/** 本編の当たりの段。none=全体停止もダックも出さない(カウンターのダックだけは別に見る)。 */
export type MainHitKind = 'none' | 'heavy' | 'finisher';
/** 重い一撃とみなす1発の量(その敵の最大体力に対する割合)。 */
export const HIT_FEEL_HEAVY_FRAC = 0.34;
export const HIT_FEEL_STOP_MS: Readonly<Record<Exclude<MainHitKind, 'none'>, number>> = { heavy: 100, finisher: 150 };
/** 重い一撃の止めは、前の重い止めからこれだけ空いた時だけ(重い弾の連射で画面が止まり続けないための間引き。とどめは毎回)。 */
export const HIT_FEEL_HEAVY_STOP_GAP_MS = 250;
/** とどめのパンチズーム(寄り量・長さ・保持)。 */
export const HIT_FEEL_FINISH_PUNCH = { mag: 0.07, ms: 220, holdMs: 50 } as const;

export interface HitFeelObservation {
  /** この当たりのダメージ(のけぞりの量=lastHitDmg)。 */
  dmg: number;
  maxHp: number;
  /** この当たりで倒れたか。 */
  killed: boolean;
  cls: HitFeelClass;
  /** カウンター(赤い予告への切り返し)の当たりか。 */
  counter: boolean;
}

/**
 * 1発を本編の段へ。とどめ=強個体/ボス級を倒した・またはカウンターで倒した。重い=倒れずに最大体力の34%以上。
 * 雑魚を倒しただけの当たりは none(群れを撃ち抜くたびに止まらない)。
 */
export const classifyMainHit = (o: HitFeelObservation): MainHitKind => {
  if (o.killed) return o.cls !== 'mob' || o.counter ? 'finisher' : 'none';
  if (o.maxHp > 0 && o.dmg >= o.maxHp * HIT_FEEL_HEAVY_FRAC) return 'heavy';
  return 'none';
};

/** 段の強さの順(同じフレームに複数当たった時は一番強い段だけを出す)。 */
export const mainHitRank = (k: MainHitKind): number => (k === 'finisher' ? 2 : k === 'heavy' ? 1 : 0);

/**
 * 全体停止に使う段。銃の当たりの「重い」は全体停止から外す(社長指示2026-11-14「近接、銃、格闘のヒットストップについて、
 * 全体で止めるのではなく、個体の方に変更」)。とどめ(強個体/ボス級・カウンターで倒した)は銃でも残す。
 * ダック・パンチズームは classifyMainHit の段のまま(ここは止めだけ)。
 */
export const mainStopKind = (kind: MainHitKind, gun: boolean): MainHitKind => (gun && kind === 'heavy' ? 'none' : kind);

/** この当たりで入れる全体停止の長さ(ms)。0=入れない。 */
export const mainHitstopMs = (kind: MainHitKind, now: number, lastHeavyStopAt: number): number => {
  if (kind === 'finisher') return HIT_FEEL_STOP_MS.finisher;
  if (kind === 'heavy') return now - lastHeavyStopAt >= HIT_FEEL_HEAVY_STOP_GAP_MS ? HIT_FEEL_STOP_MS.heavy : 0;
  return 0;
};

/** 敵1体の区分(赤い個体・宿敵=強個体を含む)。 */
export const hitFeelClassOf = (e: { type: EnemyType; colorTier?: string; isNamed?: boolean }): HitFeelClass => brawlerEnemyClass(e);

// ---- 2. 先行ダック --------------------------------------------------------------------------------------
export const HIT_FEEL_DUCK = { depth: 0.3, attackMs: 15, holdMs: 150, releaseMs: 260 } as const;
/** 前のダックからこれだけ空くまで次を入れない(群れとの通常戦で曲が下がりっぱなしにならない)。 */
export const HIT_FEEL_DUCK_COOLDOWN_MS = 800;
/** このフレームの当たりでダックするか。重い・とどめ・カウンターの当たりで、前のダックから間が空いている時だけ。 */
export const mainWantsDuck = (kind: MainHitKind, counter: boolean, now: number, lastDuckAt: number): boolean =>
  (kind !== 'none' || counter) && now - lastDuckAt >= HIT_FEEL_DUCK_COOLDOWN_MS;

// ---- 5. 拾うたびに上がる音程の梯子 ----------------------------------------------------------------------
export const PITCH_WINDOW_MS = 600;
export const PITCH_MAX_STEP = 8;
/** 段ごとの半音(長音階を上る=ド レ ミ ファ ソ ラ シ ド レ)。 */
export const PITCH_SEMITONES: readonly number[] = [0, 2, 4, 5, 7, 9, 11, 12, 14];
export interface PitchLadderState { step: number; lastAt: number }
export const PITCH_LADDER_INIT: PitchLadderState = { step: 0, lastAt: -Infinity };
/** 1回拾った時の次の状態と再生速度。前の拾いから 0.6秒以内なら1段上がる(上限8段)、空いたら0段へ戻る。 */
export const advancePitchLadder = (st: PitchLadderState, now: number): { state: PitchLadderState; rate: number } => {
  const step = now - st.lastAt <= PITCH_WINDOW_MS ? Math.min(PITCH_MAX_STEP, st.step + 1) : 0;
  return { state: { step, lastAt: now }, rate: Math.pow(2, PITCH_SEMITONES[step] / 12) };
};

// ---- 7. 来た向きの赤い縁 ---------------------------------------------------------------------------------
export const VIGNETTE_MS = 400;
/** 被弾からの経過 ms → 赤い縁の濃さ(立ち上がり40msで満、その後二次で引く)。 */
export const hitVignetteAlpha = (ageMs: number): number => {
  if (!(ageMs >= 0) || ageMs >= VIGNETTE_MS) return 0;
  if (ageMs < 40) return ageMs / 40;
  const t = (ageMs - 40) / (VIGNETTE_MS - 40);
  return (1 - t) * (1 - t);
};
/** 来た向き(プレイヤー→攻撃元)を上下左右の4辺の重みへ。向きが無ければ全辺を薄く。 */
export const hitVignetteSides = (dx: number, dy: number): { left: number; right: number; top: number; bottom: number } => {
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-6)) return { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5 };
  const x = dx / len, y = dy / len;
  return { left: Math.max(0, -x), right: Math.max(0, x), top: Math.max(0, -y), bottom: Math.max(0, y) };
};

// ---- 9. 低体力(25%未満): 色が抜け、心音が速まる ---------------------------------------------------------
export const LOW_HP_DESAT_FRAC = 0.25;
/** 体力の割合 → 彩度を抜く量(0..0.85)。25%で0、0%で最大。 */
export const lowHpDesatAmount = (hpFrac: number): number => {
  if (!(hpFrac < LOW_HP_DESAT_FRAC)) return 0;
  const t = 1 - Math.max(0, hpFrac) / LOW_HP_DESAT_FRAC;
  return 0.85 * Math.min(1, Math.max(0, t));
};
/** 体力の割合 → 心音の再生速度(25%以上で1.0・0%で1.8。0.05刻み=毎フレーム揺らさない)。 */
export const lowHpHeartRate = (hpFrac: number): number => {
  const t = 1 - Math.min(1, Math.max(0, hpFrac) / LOW_HP_DESAT_FRAC);
  return Math.round((1 + 0.8 * t) * 20) / 20;
};

// ---- 11. 最後の一撃の保護 -----------------------------------------------------------------------------------
export const LAST_HIT = { belowFrac: 0.1, mult: 0.6, cooldownMs: 8000 } as const;
/**
 * 受けるダメージの調整。体力が最大の10%未満なら ×0.6。それでも倒れる一撃は、8秒に1度だけ体力1で踏みとどまる。
 * saved=踏みとどまりを使ったか(使った時刻を呼び手が覚える)。
 */
export const lastHitProtect = (
  amount: number, hp: number, maxHp: number, now: number, lastSaveAt: number,
): { amount: number; saved: boolean } => {
  if (!(amount > 0)) return { amount, saved: false };
  let a = amount;
  if (maxHp > 0 && hp < maxHp * LAST_HIT.belowFrac) a = a * LAST_HIT.mult;
  if (hp - a <= 0 && hp > 1 && now - lastSaveAt >= LAST_HIT.cooldownMs) {
    return { amount: hp - 1, saved: true };
  }
  return { amount: a, saved: false };
};

/** 本編で最後の一撃の保護を効かせてよいかの材料(呼び手が今のランの旗と戦況から組む)。 */
export interface LastHitGate {
  /** 変異体対策室(練習ラン・手触り実験室を含む)。 */
  practice: boolean;
  /** ストーリー以外の出撃(フリー周回・DPSシミュ等=記録を残さない出撃)。 */
  noProgress: boolean;
  /** 開発用のボス戦テスト(bossnow 等の直リンク)。 */
  bossTest: boolean;
  bossMaker: boolean;
  gauntlet: boolean;
  /** ボス級/終端の敵が戦闘に居る(ボス戦の最中・または生きたボス級が場に居る)。 */
  bossEngaged: boolean;
}
/** 最後の一撃の保護はストーリー本編の通常戦だけ(練習・開発の部屋・ガントレット・ボス戦では効かない)。 */
export const lastHitProtectAllowed = (g: LastHitGate): boolean =>
  !(g.practice || g.noProgress || g.bossTest || g.bossMaker || g.gauntlet || g.bossEngaged);

/** 生きているボス級/終端の敵が居るか(死体・倒れた個体は数えない)。 */
export const anyBossClassAlive = (
  enemies: readonly { type: EnemyType; colorTier?: string; isNamed?: boolean; health: number; corpseUntil?: number }[],
): boolean => {
  for (const e of enemies) {
    if (e.health > 0 && e.corpseUntil === undefined && hitFeelClassOf(e) === 'boss') return true;
  }
  return false;
};
