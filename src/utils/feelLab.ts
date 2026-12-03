// FEEL_LAB — 手触り実験室(変異体対策室「練習」の棚・消すかもしれない前提の試験部屋)。
// 社長指示2026-12-03「この(ゲームの手触りのガイドの)通り調整したテスト部屋を作ってみて。消すかもしれない前提で。案山子部屋をコピーが早いかも」。
//
// ここは**純関数と値の表だけ**(PixiJS・store・音に依存しない=単体テストの対象)。
// 実験室の外(本編・ほかの練習枠)では誰もこれを呼ばない/呼んでも結果を使わない。
// ★本編へ採用した6項目(1の重い/とどめ・2・5・7・9・11)の値と関数は utils/hitFeel.ts が正(ここは別名で引くだけ)。
// 消す時: `grep -rn "FEEL_LAB" src` で出る行と、src/utils/feelLab*.ts・src/pixi/feelLabOverlay.ts を消す。

import { HIT_FEEL_HEAVY_FRAC as FEEL_HEAVY_FRAC, HIT_FEEL_FINISH_PUNCH, HIT_FEEL_DUCK, HIT_FEEL_STOP_MS } from './hitFeel';

// ---- 1. 段つきヒットストップ(ガイド: 軽 2F / 重 6F / とどめ 8〜10F) ----------------------------------
export type FeelHitKind = 'light' | 'heavy' | 'finisher';
export const FEEL_HITSTOP_MS: Record<FeelHitKind, number> = { light: 33, heavy: HIT_FEEL_STOP_MS.heavy, finisher: HIT_FEEL_STOP_MS.finisher };
/** 重い一撃とみなす1発の量(その敵の最大体力に対する割合)。 */
export { HIT_FEEL_HEAVY_FRAC as FEEL_HEAVY_FRAC } from './hitFeel';
/** 軽い当たりの止めは、前の止めからこれだけ空いた時だけ入れる(連射で画面が止まり続けないための間引き)。 */
export const FEEL_LIGHT_STOP_GAP_MS = 120;
/** とどめのパンチズーム(寄り量・長さ・保持)。 */
export const FEEL_FINISH_PUNCH = HIT_FEEL_FINISH_PUNCH;

/** 1発を軽/重/とどめへ分ける。dmg=実ダメージ・maxHp=その敵の最大体力・killed=この当たりで倒れたか。 */
export const classifyFeelHit = (dmg: number, maxHp: number, killed: boolean): FeelHitKind => {
  if (killed) return 'finisher';
  if (maxHp > 0 && dmg >= maxHp * FEEL_HEAVY_FRAC) return 'heavy';
  return 'light';
};

/** この当たりで入れる止めの長さ(ms)。0=入れない(軽い当たりの間引き)。重い・とどめは毎回入れる。 */
export const feelHitstopMs = (kind: FeelHitKind, now: number, lastStopAt: number): number => {
  if (kind === 'light' && now - lastStopAt < FEEL_LIGHT_STOP_GAP_MS) return 0;
  return FEEL_HITSTOP_MS[kind];
};

/** 段の強さの順(同じフレームに複数当たった時は一番強い段だけを出す)。 */
export const feelHitRank = (k: FeelHitKind): number => (k === 'finisher' ? 2 : k === 'heavy' ? 1 : 0);

// ---- 2. 先行ダック(重い一撃・とどめで BGM を一瞬下げる) --------------------------------------------
export const FEEL_DUCK = HIT_FEEL_DUCK;
export const feelWantsDuck = (k: FeelHitKind): boolean => k !== 'light';

// ---- 3. 被弾の白(1〜2コマ) ----------------------------------------------------------------------------
export const FEEL_HIT_FLASH_MS = 33;
/** 被弾からの経過 ms → 白の濃さ(2コマだけ満の白、その後は無し)。 */
export const feelHitFlash = (ageMs: number): number => (ageMs >= 0 && ageMs < FEEL_HIT_FLASH_MS ? 1 : 0);

// ---- 4. 当てた向きへの小さな揺れ+破片 -----------------------------------------------------------------
export const FEEL_SHAKE: Record<FeelHitKind, { ms: number; mag: number }> = {
  light: { ms: 70, mag: 2.5 }, heavy: { ms: 110, mag: 5 }, finisher: { ms: 150, mag: 8 },
};
export const FEEL_DEBRIS_COUNT: Record<FeelHitKind, number> = { light: 3, heavy: 6, finisher: 10 };

// ---- 5. 拾うたびに上がる音程の梯子(本編へ採用=utils/hitFeel.ts が正) ----------------------------------
export {
  PITCH_WINDOW_MS as FEEL_PITCH_WINDOW_MS, PITCH_MAX_STEP as FEEL_PITCH_MAX_STEP, PITCH_SEMITONES as FEEL_PITCH_SEMITONES,
  PITCH_LADDER_INIT, advancePitchLadder, type PitchLadderState,
} from './hitFeel';

// ---- 6. 連続ヒットの段(50 / 100 / 200) ------------------------------------------------------------------
export const FEEL_COMBO_WINDOW_MS = 2000;
export const FEEL_COMBO_TIERS: readonly number[] = [50, 100, 200];
/** 連続ヒット数 → 段(0..3)。 */
export const feelComboTier = (count: number): number => FEEL_COMBO_TIERS.filter(t => count >= t).length;
export interface ComboState { count: number; lastAt: number }
export const COMBO_INIT: ComboState = { count: 0, lastAt: -Infinity };
/** n 回の当たりを足す。前の当たりから 2秒空いていたら数え直し。tierUp=この足しで段が上がったら新しい段(上がらなければ 0)。 */
export const advanceCombo = (st: ComboState, hits: number, now: number): { state: ComboState; tierUp: number } => {
  const base = now - st.lastAt <= FEEL_COMBO_WINDOW_MS ? st.count : 0;
  const count = base + Math.max(0, hits);
  const before = feelComboTier(base), after = feelComboTier(count);
  return { state: { count, lastAt: hits > 0 ? now : st.lastAt }, tierUp: after > before ? after : 0 };
};
/** 段ごとの全画面の脈の色(段1=連続の語彙のライム/段2=琥珀/段3=白熱)と長さ。 */
export const FEEL_COMBO_PULSE: readonly { color: string; ms: number }[] = [
  { color: 'rgba(190,242,100,0.28)', ms: 260 },
  { color: 'rgba(251,191,36,0.34)', ms: 320 },
  { color: 'rgba(255,250,235,0.45)', ms: 420 },
];
/** 数字の基準の大きさ(段ごとに大きくなる)と、段が上がった瞬間の膨らみ(経過 ms → 倍率)。慣性: 一気に膨らみ、減速して戻る。 */
export const feelComboTextScale = (tier: number, msSinceTierUp: number): number => {
  const base = 1 + 0.25 * tier;
  const PULSE_MS = 420;
  if (!(msSinceTierUp >= 0) || msSinceTierUp >= PULSE_MS) return base;
  const t = msSinceTierUp / PULSE_MS;
  const rise = t < 0.18 ? t / 0.18 : 1 - Math.pow((t - 0.18) / 0.82, 0.6); // 速く膨らみ、ゆっくり戻る
  return base * (1 + 0.45 * Math.max(0, rise)); // 段3の山でも縦持ちの画面幅に収まる大きさ
};

// ---- 7. 来た向きの赤い縁(本編へ採用=utils/hitFeel.ts が正) ------------------------------------------
export { VIGNETTE_MS as FEEL_VIGNETTE_MS, hitVignetteAlpha as feelVignetteAlpha, hitVignetteSides as feelVignetteSides } from './hitFeel';

// ---- 8. 被弾のこもり(ローパス) ----------------------------------------------------------------------------
export const FEEL_HURT_LOWPASS = { hz: 800, holdMs: 200, releaseMs: 260, openHz: 20000 } as const;

// ---- 9. 低体力(本編へ採用=utils/hitFeel.ts が正) -------------------------------------------------------
export { LOW_HP_DESAT_FRAC as FEEL_LOW_HP_FRAC, lowHpDesatAmount as feelDesatAmount, lowHpHeartRate as feelHeartRate } from './hitFeel';

// ---- 10. プレイヤーに優しい当たり ------------------------------------------------------------------------
export const FEEL_HURTBOX_K = 0.8;
export const FEEL_MELEE_REACH_K = 1.2;
/** 体の四角を k 倍へ縮める(足元=下辺の中央を据え置く)。 */
export const shrinkHurtbox = <R extends { x: number; y: number; width: number; height: number }>(r: R, k = FEEL_HURTBOX_K): R => {
  const w = r.width * k, h = r.height * k;
  return { ...r, x: r.x + (r.width - w) / 2, y: r.y + (r.height - h), width: w, height: h };
};

// ---- 11. 最後の一撃の保護(本編へ採用=utils/hitFeel.ts が正。実験室では無条件に効く) ----------------------
export { LAST_HIT as FEEL_LAST_HIT, lastHitProtect as feelLastHitProtect } from './hitFeel';

// ---- 部屋の雑魚の流れ ---------------------------------------------------------------------------------------
export const FEEL_ZOMBIE_TARGET = 5;
export const FEEL_ZOMBIE_SPAWN_GAP_MS = 700;
/** 「近くに居る」とみなす距離(これより遠い雑魚は数に入れない=画面外の遠くへ置き去りの分は補充する)。 */
export const FEEL_ZOMBIE_NEAR_PX = 1100;
/** 足りない数(湧かせる間隔が空いていれば1体だけ)。 */
export const feelZombiesToSpawn = (nearAlive: number, now: number, lastSpawnAt: number): number =>
  nearAlive < FEEL_ZOMBIE_TARGET && now - lastSpawnAt >= FEEL_ZOMBIE_SPAWN_GAP_MS ? 1 : 0;
