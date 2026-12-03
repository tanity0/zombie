// FEEL_LAB — 手触り実験室(変異体対策室「練習」の棚・消すかもしれない前提の試験部屋)。
// 社長指示2026-12-03「この(ゲームの手触りのガイドの)通り調整したテスト部屋を作ってみて。消すかもしれない前提で。案山子部屋をコピーが早いかも」。
//
// ここは**純関数と値の表だけ**(PixiJS・store・音に依存しない=単体テストの対象)。
// 実験室の外(本編・ほかの練習枠)では誰もこれを呼ばない/呼んでも結果を使わない。
// 消す時: `grep -rn "FEEL_LAB" src` で出る行と、src/utils/feelLab*.ts・src/pixi/feelLabOverlay.ts を消す。

// ---- 1. 段つきヒットストップ(ガイド: 軽 2F / 重 6F / とどめ 8〜10F) ----------------------------------
export type FeelHitKind = 'light' | 'heavy' | 'finisher';
export const FEEL_HITSTOP_MS: Record<FeelHitKind, number> = { light: 33, heavy: 100, finisher: 150 };
/** 重い一撃とみなす1発の量(その敵の最大体力に対する割合)。 */
export const FEEL_HEAVY_FRAC = 0.34;
/** 軽い当たりの止めは、前の止めからこれだけ空いた時だけ入れる(連射で画面が止まり続けないための間引き)。 */
export const FEEL_LIGHT_STOP_GAP_MS = 120;
/** とどめのパンチズーム(寄り量・長さ・保持)。 */
export const FEEL_FINISH_PUNCH = { mag: 0.07, ms: 220, holdMs: 50 } as const;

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
export const FEEL_DUCK = { depth: 0.3, attackMs: 15, holdMs: 150, releaseMs: 260 } as const;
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

// ---- 5. 拾うたびに上がる音程の梯子 ----------------------------------------------------------------------
export const FEEL_PITCH_WINDOW_MS = 600;
export const FEEL_PITCH_MAX_STEP = 8;
/** 段ごとの半音(長音階を上る=ド レ ミ ファ ソ ラ シ ド レ)。 */
export const FEEL_PITCH_SEMITONES: readonly number[] = [0, 2, 4, 5, 7, 9, 11, 12, 14];
export interface PitchLadderState { step: number; lastAt: number }
export const PITCH_LADDER_INIT: PitchLadderState = { step: 0, lastAt: -Infinity };
/** 1回拾った時の次の状態と再生速度。前の拾いから 0.6秒以内なら1段上がる(上限8段)、空いたら0段へ戻る。 */
export const advancePitchLadder = (st: PitchLadderState, now: number): { state: PitchLadderState; rate: number } => {
  const step = now - st.lastAt <= FEEL_PITCH_WINDOW_MS ? Math.min(FEEL_PITCH_MAX_STEP, st.step + 1) : 0;
  return { state: { step, lastAt: now }, rate: Math.pow(2, FEEL_PITCH_SEMITONES[step] / 12) };
};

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

// ---- 7. 来た向きの赤い縁 ---------------------------------------------------------------------------------
export const FEEL_VIGNETTE_MS = 400;
/** 被弾からの経過 ms → 赤い縁の濃さ(立ち上がり40msで満、その後二次で引く)。 */
export const feelVignetteAlpha = (ageMs: number): number => {
  if (!(ageMs >= 0) || ageMs >= FEEL_VIGNETTE_MS) return 0;
  if (ageMs < 40) return ageMs / 40;
  const t = (ageMs - 40) / (FEEL_VIGNETTE_MS - 40);
  return (1 - t) * (1 - t);
};
/** 来た向き(プレイヤー→攻撃元の単位ベクトル)を上下左右の4辺の重みへ。向きが無ければ全辺を薄く。 */
export const feelVignetteSides = (dx: number, dy: number): { left: number; right: number; top: number; bottom: number } => {
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-6)) return { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5 };
  const x = dx / len, y = dy / len;
  return { left: Math.max(0, -x), right: Math.max(0, x), top: Math.max(0, -y), bottom: Math.max(0, y) };
};

// ---- 8. 被弾のこもり(ローパス) ----------------------------------------------------------------------------
export const FEEL_HURT_LOWPASS = { hz: 800, holdMs: 200, releaseMs: 260, openHz: 20000 } as const;

// ---- 9. 低体力(25%未満): 色が抜け、心音が速まる ---------------------------------------------------------
export const FEEL_LOW_HP_FRAC = 0.25;
/** 体力の割合 → 彩度を抜く量(0..0.85)。25%で0、0%で最大。 */
export const feelDesatAmount = (hpFrac: number): number => {
  if (!(hpFrac < FEEL_LOW_HP_FRAC)) return 0;
  const t = 1 - Math.max(0, hpFrac) / FEEL_LOW_HP_FRAC;
  return 0.85 * Math.min(1, Math.max(0, t));
};
/** 体力の割合 → 心音の再生速度(25%で1.0・0%で1.8。0.05刻み=毎フレーム揺らさない)。 */
export const feelHeartRate = (hpFrac: number): number => {
  const t = 1 - Math.min(1, Math.max(0, hpFrac) / FEEL_LOW_HP_FRAC);
  return Math.round((1 + 0.8 * t) * 20) / 20;
};

// ---- 10. プレイヤーに優しい当たり ------------------------------------------------------------------------
export const FEEL_HURTBOX_K = 0.8;
export const FEEL_MELEE_REACH_K = 1.2;
/** 体の四角を k 倍へ縮める(足元=下辺の中央を据え置く)。 */
export const shrinkHurtbox = <R extends { x: number; y: number; width: number; height: number }>(r: R, k = FEEL_HURTBOX_K): R => {
  const w = r.width * k, h = r.height * k;
  return { ...r, x: r.x + (r.width - w) / 2, y: r.y + (r.height - h), width: w, height: h };
};

// ---- 11. 最後の一撃の保護 -----------------------------------------------------------------------------------
export const FEEL_LAST_HIT = { belowFrac: 0.1, mult: 0.6, cooldownMs: 8000 } as const;
/**
 * 受けるダメージの調整。体力が最大の10%未満なら ×0.6。それでも倒れる一撃は、8秒に1度だけ体力1で踏みとどまる。
 * saved=踏みとどまりを使ったか(使った時刻を呼び手が覚える)。
 */
export const feelLastHitProtect = (
  amount: number, hp: number, maxHp: number, now: number, lastSaveAt: number,
): { amount: number; saved: boolean } => {
  if (!(amount > 0)) return { amount, saved: false };
  let a = amount;
  if (maxHp > 0 && hp < maxHp * FEEL_LAST_HIT.belowFrac) a = a * FEEL_LAST_HIT.mult;
  if (hp - a <= 0 && hp > 1 && now - lastSaveAt >= FEEL_LAST_HIT.cooldownMs) {
    return { amount: hp - 1, saved: true };
  }
  return { amount: a, saved: false };
};

// ---- 部屋の雑魚の流れ ---------------------------------------------------------------------------------------
export const FEEL_ZOMBIE_TARGET = 5;
export const FEEL_ZOMBIE_SPAWN_GAP_MS = 700;
/** 「近くに居る」とみなす距離(これより遠い雑魚は数に入れない=画面外の遠くへ置き去りの分は補充する)。 */
export const FEEL_ZOMBIE_NEAR_PX = 1100;
/** 足りない数(湧かせる間隔が空いていれば1体だけ)。 */
export const feelZombiesToSpawn = (nearAlive: number, now: number, lastSpawnAt: number): number =>
  nearAlive < FEEL_ZOMBIE_TARGET && now - lastSpawnAt >= FEEL_ZOMBIE_SPAWN_GAP_MS ? 1 : 0;
