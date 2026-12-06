// PACING_PUZZLE.md §6.28-6 バッチM55: ジブリル(stage-3 ゲート2)の技選択=純関数。
// レンダラ非依存・store非依存(angelBossTick.ts からのみ import される。giantScript.tsと同じ流儀)。
// 数値の根拠は PACING_PUZZLE.md §6.28-6 を参照。
import { pickComboFollowup } from './bossScript';
import { newMovePreRoll, newMoveForced, NEW_MOVE_HISTORY_NONE, type NewMoveHistory } from './newMovePreRoll';

export type JibrilMove = 'volley' | 'lantern' | 'consecrate' | 'lance' | 'trinity';
export type JibrilVolleyMode = 'close' | 'snipe';

export const JIBRIL_HANDGUN_DIST = 300;      // ≤300=近接射(close) / >300=狙撃(snipe)
export const JIBRIL_LANTERN_CHANCE = 0.25;   // v0.25.3199(社長指示): 0.3→0.25(ランタンを少し下げる)
export const JIBRIL_LANCE_CHANCE = 0.35;     // v0.25.3199(社長指示): 0.3→0.35(下げた分をランスへ)。射撃40%は維持
export const JIBRIL_CONSECRATE_RANGE = 200;  // 聖別が撃てる密着帯(§6.28-6 #4)
export const JIBRIL_PHASE_HP_THRESHOLD = 0.6;
export const JIBRIL_COMBO_CHANCE = 0.4;      // ランタン→狙撃 / 聖別→近接射(共通・§6.28-6フェーズ表)
// §6.28-6 #5追補: アリーナ縁に張り付いた状態が続いたら強制転移(縁ハメ潰し)。
export const JIBRIL_EDGE_STICK_MS = 3000;

// ---- 三位の槍(trinity・2026-11-30 社長指示「三体に分身…対角線へ同時にランスを1本ずつ」) ----------
// 抽選: 体力100%から(フェーズを問わない)・全帯・CD10秒(CDはテーブル ANGEL_JIBRIL_TUNING.trinity.cdMs)。
// 出せる時は先に振る(newMovePreRoll=全新技共通の確率・社長指示2026-11-30「ちゃんとバラして」。旧: 近12%/中遠22%)。

export interface TrinityPoint { x: number; y: number }
/** 正三角形の3頂点(中心からの距離 radius・1つ目の頂点の角 rotation)。 */
export const trinityVertices = (cx: number, cy: number, radius: number, rotation: number): TrinityPoint[] =>
  [0, 1, 2].map(i => {
    const a = rotation + (i * Math.PI * 2) / 3;
    return { x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius };
  });
/** 収まらない時に試す回転のずらし(正三角形は120°で一巡するので、その中を12刻み)と縮める倍率の順。 */
export const TRINITY_ROTATE_STEPS = 12;
// 0.05 刻み(スマホ縦の画面=幅約405px・横の余白=箱の1.8倍だと、入る半径は約109px。粗い刻みだと88pxまで落ちていた=撮った画で確認)。
export const TRINITY_SHRINK_STEPS: readonly number[] = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5, 0.45, 0.4];
/** 回す前に試す「少しだけ縮める」段(160→136px)。向きはランダムのまま保つ方を優先する(品質監査 #9)。 */
export const TRINITY_PRE_SHRINK = 0.85;
/** 押し込みに落ちた時も、頂点は中心からこれだけは離す(px・品質監査 #9)。 */
export const TRINITY_MIN_CENTER_PX = 100;
/**
 * 三角形の置き方を決める(純関数)。①まず渡された回転・大きさ ②回転をずらす ③それでもだめなら縮めて①②をやり直す。
 * (①の後、②として向きを変えずに TRINITY_PRE_SHRINK 倍を試す。③で①②と同じ大きさの時は回転 i=1 から=試した向きは繰り返さない)
 * どれも収まらない時は一番小さい形を返し fitted=false(呼び手が頂点ごとに帯へ押し込む)。
 * `fits` は「その点に本体を置けるか」(行ける帯・アリーナ・可視域)。判定は呼び手(store側)が持つ。
 */
export const planTrinityTriangle = (
  center: TrinityPoint, radius: number, rotation: number, fits: (p: TrinityPoint) => boolean,
): { verts: TrinityPoint[]; rotation: number; radius: number; fitted: boolean } => {
  // ①そのまま ②向きは変えずに少しだけ縮める ③回す(大きい順に縮めながら)。
  for (const k of [1, TRINITY_PRE_SHRINK]) {
    const verts = trinityVertices(center.x, center.y, radius * k, rotation);
    if (verts.every(fits)) return { verts, rotation, radius: radius * k, fitted: true };
  }
  for (const k of TRINITY_SHRINK_STEPS) {
    for (let i = k === 1 || k === TRINITY_PRE_SHRINK ? 1 : 0; i < TRINITY_ROTATE_STEPS; i++) {
      const rot = rotation + (i * (Math.PI * 2) / 3) / TRINITY_ROTATE_STEPS;
      const verts = trinityVertices(center.x, center.y, radius * k, rot);
      if (verts.every(fits)) return { verts, rotation: rot, radius: radius * k, fitted: true };
    }
  }
  const k = TRINITY_SHRINK_STEPS[TRINITY_SHRINK_STEPS.length - 1];
  return { verts: trinityVertices(center.x, center.y, radius * k, rotation), rotation, radius: radius * k, fitted: false };
};
/** 三角形の向き(毎回ランダム・0〜2π)。 */
export const pickTrinityRotation = (rand: () => number = Math.random): number => rand() * Math.PI * 2;
/** 本体が出る頂点(毎回ランダム・0/1/2)。 */
export const pickTrinityBodyIndex = (rand: () => number = Math.random): number =>
  Math.max(0, Math.min(2, Math.floor(rand() * 3)));
/**
 * ランスの終点=頂点から三角形の中心を通る向きへ進み、アリーナの円(中心 home・半径 arenaR)の縁に出た所
 * (既存のランスが「縁まで」なのと同じ)。頂点が円の外なら中心を越えて 2×arenaR 先。
 */
export const trinityLanceEnd = (
  v: TrinityPoint, center: TrinityPoint, home: TrinityPoint, arenaR: number,
): TrinityPoint => {
  let dx = center.x - v.x, dy = center.y - v.y;
  const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
  const px = v.x - home.x, py = v.y - home.y;
  const b = px * dx + py * dy;
  const c = px * px + py * py - arenaR * arenaR;
  const disc = b * b - c;
  const t = c <= 0 && disc >= 0 ? -b + Math.sqrt(disc) : dl + arenaR * 2;
  return { x: v.x + dx * Math.max(t, dl), y: v.y + dy * Math.max(t, dl) };
};
/** 技の時刻(全て gameTime)。消え始め→消え切り→現れ始め→現れ切り(=ランタンを放つ)→3本同時に撃つ。 */
export interface TrinityTimes { startAt: number; hideAt: number; appearAt: number; shownAt: number; fireAt: number }
export const planTrinityTimes = (
  startAt: number, T: { vanishMs: number; hiddenMs: number; appearMs: number }, flightMs: number,
): TrinityTimes => {
  const hideAt = startAt + T.vanishMs;
  const appearAt = hideAt + T.hiddenMs;
  const shownAt = appearAt + T.appearMs;
  return { startAt, hideAt, appearAt, shownAt, fireAt: shownAt + Math.max(0, flightMs) };
};
/** ランタンの飛ぶ時間=一番長い線を既存のランタンの速さで飛ぶ時間(既存の最短の溜め未満にはしない)。3本とも同じ時刻に着く。 */
export const trinityFlightMs = (lengths: readonly number[], lanternSpeed: number, minWindup: number): number =>
  Math.max(minWindup, (Math.max(0, ...lengths) / Math.max(1, lanternSpeed)) * 1000);

const clamp01 = (u: number): number => Math.max(0, Math.min(1, u));
/** 消えの ease-in(指数4=最後に一気に抜ける)。 */
const TRINITY_VANISH_POW = 4;
const easeOutCubic = (u: number): number => 1 - Math.pow(1 - u, 3);
/** 行き過ぎて収まる(出現の慣性)。0→1、途中で1を少し越える。 */
const easeOutBack = (u: number): number => { const c = 1.6; const v = u - 1; return 1 + (c + 1) * v * v * v + c * v * v; };
export interface TrinityFxState extends TrinityTimes { fadeOutAt?: number }
/** 消える/現れるの絵(濃さ・縮み)。消えは加速しながら縮み(ease-in 指数4)、現れは行き過ぎて収まる。 */
const vanishPose = (t: number, at: number, ms: number, shrink = 0.4): { alpha: number; scale: number } => {
  const e = Math.pow(clamp01((t - at) / Math.max(1, ms)), TRINITY_VANISH_POW);
  return { alpha: 1 - e, scale: 1 - shrink * e };
};
/** 偽物の消え: 0.85まで縮み、中心と反対へ流れる(drift=0→1・px は描画側が TRINITY_CLONE_DRIFT_PX を掛ける)。 */
export const TRINITY_CLONE_DRIFT_PX = 15;
/**
 * 本体に当たりが無い間(gameTime の区間)。**絵の濃さが0.5を切ってから、現れて0.5を超えるまで**
 * =「見えているのに当たらない」「見えないのに当たる」を作らない(品質監査 #8)。式は vanishPose/appearPose の逆。
 */
export const trinityPhasedWindow = (
  tr: TrinityTimes, T: { vanishMs: number; appearMs: number },
): { from: number; to: number } => ({
  from: tr.startAt + Math.pow(0.5, 1 / TRINITY_VANISH_POW) * T.vanishMs,   // 1 - u^4 = 0.5
  to: tr.appearAt + (1 - Math.pow(0.5, 1 / 3)) * T.appearMs,               // 1 - (1-u)^3 = 0.5
});
const appearPose = (t: number, at: number, ms: number): { alpha: number; scale: number } => {
  const u = clamp01((t - at) / Math.max(1, ms));
  return { alpha: easeOutCubic(u), scale: 0.6 + 0.4 * easeOutBack(u) };
};
/**
 * 本体の絵の濃さと大きさ(描画用の純関数)。fadeOutAt が現れる前に立った(=途中で崩れた/中断)時は、その時刻から現れ直す。
 */
export const trinityBodyPose = (tr: TrinityFxState, t: number, T: { vanishMs: number; appearMs: number }): { alpha: number; scale: number } => {
  if (tr.fadeOutAt !== undefined && tr.fadeOutAt < tr.appearAt) {
    if (t < tr.fadeOutAt) return vanishPose(t, tr.startAt, T.vanishMs);
    return appearPose(t, tr.fadeOutAt, T.appearMs);
  }
  if (t < tr.startAt) return { alpha: 1, scale: 1 };
  if (t < tr.hideAt) return vanishPose(t, tr.startAt, T.vanishMs);
  if (t < tr.appearAt) return { alpha: 0, scale: 0.6 };
  return appearPose(t, tr.appearAt, T.appearMs);
};
/** 偽物の絵の濃さと大きさ(濃さは cloneAlpha を上限に掛けて返す)。現れる前と消え切った後は 0。 */
export const trinityClonePose = (
  tr: TrinityFxState, t: number, T: { appearMs: number; cloneAlpha: number; cloneFadeMs: number },
): { alpha: number; scale: number; drift: number } => {
  if (t < tr.appearAt) return { alpha: 0, scale: 0.6, drift: 0 };
  if (tr.fadeOutAt !== undefined && tr.fadeOutAt < tr.appearAt) return { alpha: 0, scale: 0.6, drift: 0 };
  const a = appearPose(t, tr.appearAt, T.appearMs);
  if (tr.fadeOutAt !== undefined && t >= tr.fadeOutAt) {
    const v = vanishPose(t, tr.fadeOutAt, T.cloneFadeMs, 0.15);
    const drift = clamp01((t - tr.fadeOutAt) / Math.max(1, T.cloneFadeMs));
    return { alpha: a.alpha * v.alpha * T.cloneAlpha, scale: a.scale * v.scale, drift: drift * (2 - drift) };
  }
  return { alpha: a.alpha * T.cloneAlpha, scale: a.scale, drift: 0 };
};
/**
 * 飛んでいるランタンの位置(描画用)。現れ切った時刻に頂点から放ち、撃つ時刻ちょうどに終点(縁)へ着く。
 * 放った勢いで出て、着く前に減速する(慣性)。放つ前は null。
 */
export const trinityLanternPos = (
  v: TrinityPoint, end: TrinityPoint, launchAt: number, fireAt: number, t: number,
): TrinityPoint | null => {
  if (t < launchAt) return null;
  const u = clamp01((t - launchAt) / Math.max(1, fireAt - launchAt));
  // 放って加速し、前寄りで最高速→後半はしっかり減速して縁で止まる(時間を前へ寄せた smoothstep)。
  const w = 1 - Math.pow(1 - u, 1.6);
  const e = w * w * (3 - 2 * w);
  return { x: v.x + (end.x - v.x) * e, y: v.y + (end.y - v.y) * e };
};

export const jibrilVolleyMode = (distance: number): JibrilVolleyMode =>
  distance <= JIBRIL_HANDGUN_DIST ? 'close' : 'snipe';

// 聖別(密着帯限定・Phase2のみ)が選べるか。
export const jibrilConsecrateEligible = (phase: 1 | 2, distance: number, ready: boolean): boolean =>
  phase === 2 && distance <= JIBRIL_CONSECRATE_RANGE && ready;

// chase中の技選択。聖別が選べる時は最優先(密着帯を埋める専用技=他技と競合させない。
// §6.28-14に「聖別と既存2択の優先順位/確率配分は設計書に無い」旨を記録した叩き台)。
// それ以外は既存の踏襲(40%ランタン/60%射撃)。
export const pickJibrilMove = (
  phase: 1 | 2,
  distance: number,
  consecrateReady: boolean,
  rand: () => number = Math.random,
  trinityReady = false,
  history: NewMoveHistory = NEW_MOVE_HISTORY_NONE,
): JibrilMove => {
  // 三位の槍が18秒出ていなければ、聖別の優先より先に必ず出す(newMoveForced)。
  if (newMoveForced(trinityReady, history.sinceLastUseMs)) return 'trinity';
  if (jibrilConsecrateEligible(phase, distance, consecrateReady)) return 'consecrate';
  // 三位の槍: CD明けなら先に1回だけ振る(外れたら既存の配分そのまま=既存技どうしの比は変えない)。
  if (newMovePreRoll({ ready: trinityReady, ...history, rand })) return 'trinity';
  const r = rand();
  if (r < JIBRIL_LANTERN_CHANCE) return 'lantern';
  if (r < JIBRIL_LANTERN_CHANCE + JIBRIL_LANCE_CHANCE) return 'lance';
  return 'volley';
};

// §6.28-6 Phase2連携: 「ランタン→狙撃」「聖別→近接射」(共通確率40%)。狙撃/近接射のどちらを
// 撃つかは距離ではなく直前の技で決め打つ(火で足止め後は"狙撃"・密着後は"近接射")ため、
// pickComboFollowupが返す値をそのまま呼び出し側(angelBossTick.ts)がvolleyModeへ反映する。
export const JIBRIL_COMBO_FOLLOWUP: Partial<Record<JibrilMove, JibrilMove>> = { lantern: 'volley', consecrate: 'volley' };

export const pickJibrilCombo = (
  justFinished: JibrilMove,
  phase: 1 | 2,
  rand: () => number = Math.random,
): JibrilMove | null => {
  if (phase !== 2) return null;
  return pickComboFollowup(justFinished, JIBRIL_COMBO_FOLLOWUP, JIBRIL_COMBO_CHANCE, () => true, rand);
};
