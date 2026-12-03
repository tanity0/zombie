// FEEL_LAB — 手触り実験室のカメラワークのうち、実験室だけに残す C. 傾き(ダッチ・ロール)の純関数と値。
// 社長 2026-12-03: A 漂い/B 見せ場/D ピント送りは本編へ採用(utils/battleCamera・pixi/battleCamRig)、C 傾きは不採用=実験室だけ。
//  C. 傾き(B・とどめ・体勢崩しで 2〜3° を慣性つきで倒し、わずかに行き過ぎて戻る)
// 描画だけ(判定・座標・AIは1つも変えない)。消す時: `grep -rn "FEEL_LAB" src` と src/utils/feelLab*.ts・src/pixi/feelLabOverlay.ts。
import { BATTLE_CAM, clamp01, easeInOutCubic } from './battleCamera';

export const FEEL_ROLL = {
  rollPeakDeg: 2.5,
  rollInMs: 120, rollOutMs: 500,
  rollOvershoot: 0.08,     // 山で 8% 行き過ぎる(静止から立ち上がるばねの1回目の山=加速→行き過ぎ→戻り)
  rollMinGapMs: 350,       // 倒している最中(前半)に次の合図が来ても始め直さない
} as const;
/** 実験室で使う値の全部(本編へ採用した A/B/D の値+傾き)。 */
export const FEEL_CAM = { ...BATTLE_CAM, ...FEEL_ROLL } as const;

/**
 * 静止から立ち上がるばね(減衰振動)の、最初の山まで。u=0 で値0・速さ0(加速から始まる)、u=1 で山 1+overshoot・速さ0。
 * 減衰比は行き過ぎ量から逆算(行き過ぎ = exp(−ζπ/√(1−ζ²)))。
 */
export const springToPeak = (u: number, overshoot: number = FEEL_ROLL.rollOvershoot): number => {
  const L = -Math.log(Math.max(1e-6, Math.min(0.99, overshoot)));
  const zeta = L / Math.sqrt(Math.PI * Math.PI + L * L);
  const wd = Math.PI, wn = wd / Math.sqrt(1 - zeta * zeta); // 時間を u(0..1)で測る=山が u=1
  const t = clamp01(u);
  return 1 - Math.exp(-zeta * wn * t) * (Math.cos(wd * t) + (zeta * wn / wd) * Math.sin(wd * t));
};

// ---- C. 傾き ------------------------------------------------------------------------------------------
export const ROLL_TOTAL_MS = FEEL_ROLL.rollInMs + FEEL_ROLL.rollOutMs;
/** 傾きの包絡線(静止から rollInMs で山 1+行き過ぎ へ、そこから rollOutMs で 0 へ。つなぎ目の速さは 0=慣性)。 */
export const rollEnv = (ageMs: number): number => {
  const { rollInMs: i, rollOutMs: o, rollOvershoot: ov } = FEEL_ROLL;
  if (!(ageMs >= 0) || ageMs >= i + o) return 0;
  if (ageMs < i) return springToPeak(ageMs / i);
  return (1 + ov) * (1 - easeInOutCubic((ageMs - i) / o));
};
/** 新しい合図で傾きを始め直すか(倒している前半は始め直さない=がたつかない)。 */
export const rollRestartOk = (now: number, lastRollAt: number): boolean => now - lastRollAt >= FEEL_ROLL.rollMinGapMs;
export const degToRad = (d: number): number => d * Math.PI / 180;
