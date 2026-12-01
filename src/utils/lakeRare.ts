// ステージ4の湖のレアボス(徘徊の枠の4人目)と、その舞台になる湖(社長指示2026-12-01)。
// 社長の言葉「ステージ4 ランダムで突如、湖を出現させたい。素材はステージ1で使ってる水たまり(縁無し)を拡大して使って。
//   あとでこの湖専用のボスを準備します。なので広めに出現させる。レアボス」
// 裁定: ①湖は見た目だけ(判定・移動・湧き・弾は何も変えない) ②出す時期は徘徊と同じ抽選(作戦室で引く)。
// ★research/LAKE_LORD.md §8-8(2026-12-01)で①を更新: 湖の楕円は湖の主の行動範囲・交戦の範囲・メイルシュトロームの判定にも使う
//   (楕円の内外は world/lakeArea の純関数)。プレイヤー・雑魚の移動・湧き・弾は今までどおり湖を見ない(湖の上を歩ける)。
//   端末で判定が変わらないよう、湖の大きさは世界の固定値(横 LAKE_RADIUS_X・縦はその LAKE_ASPECT 倍)。
//
// ここは判定と曲線だけの純関数(React/PixiJS 非依存)。
// - 抽選の顔ぶれへの入り方: utils/sortiePatrolPlan(作戦室)・utils/phantomBrawlerSpawn.rollRunPatrolSlot(作戦室を通らない出撃)。
// - 出す所: hooks/useGameLoop(宇宙飛行群・亡霊と同じ時刻・同じウェルカム中の待ち)。store には湖の状態(LakeState)だけを書く。
// - 描く所: pixi/lakeLayer.ts(読むだけ・地面の層の一番下)。
// ボス本体(湖の主)は utils/lakeLordScript・lakeLordTick。湖が出た瞬間に useGameLoop の spawnLakeRareBoss が出す。
import { clampRectToPlayableArea, type PlayableAreaCtx } from '../world/playableArea';
import { LAKE_AREA_ASPECT } from '../world/lakeArea';

/** 出られるステージ(ステージ4だけ)。 */
export const LAKE_RARE_STAGES: readonly string[] = ['stage-4'];
/** 地図・台帳で照らすキー(encounterSlotKey の形)。出会いの記録は湖の主が初めて浮上した時か倒した時に付ける(LAKE_LORD §8-18)。 */
export const LAKE_RARE_ENCOUNTER_KEY = 'lake-rare';
/** 出る時刻(出撃からの ms)。宇宙飛行群・亡霊の徘徊の枠と同じ「出撃3秒」。 */
export const LAKE_RARE_SPAWN_AT_MS = 3000;

/** そのステージで湖のレアボスが抽選に入るか。 */
export const lakeRareStageEligible = (stageId: string): boolean => LAKE_RARE_STAGES.includes(stageId);

/** store が持つ湖の状態(出た/中心/半径/出た時刻)。null=出ていない。楕円は湖の主の行動範囲・メイルシュトロームの判定にも使う(world/lakeArea)。 */
export interface LakeState {
  /** 中心(世界座標)。 */
  cx: number;
  cy: number;
  /** 横の半径(世界 px)。縦の半径は LAKE_ASPECT を掛ける(楕円)。 */
  r: number;
  /** 出た時刻(gameTime・ms)。広がる途中の曲線の起点。 */
  at: number;
  /**
   * 干上がり始めた時刻(gameTime・ms・湖の主の死体が沈み切った時・社長指示2026-12-01「湖の主倒したら湖も干上がり」)。
   * 干上がり切った後も状態は残す(同じランで湖をもう一度出さない・跡のひび割れを描く)。描画は lakeDryPose が done なら水を出さない。
   */
  dryAt?: number;
}

/** 縦の半径 / 横の半径(楕円の潰れ・地面に寝た水面)。値の正本は world/lakeArea(判定と同じ1本)。 */
export const LAKE_ASPECT = LAKE_AREA_ASPECT;
/** 横幅 = 縦持ちの画面の幅 × これ(社長指示「広めに」→ 2026-12-01「湖2倍くらい大きくして」で 1.75 → 3.5)。横の半径 LAKE_RADIUS_X の出どころ(430幅の時の値)。 */
export const LAKE_WIDTH_SCREEN_MUL = 3.5;
/**
 * 湖の横の半径(世界 px・固定値)。research/LAKE_LORD.md §8-8: 判定にも使うので端末で変えない(縦持ち430幅の時の値 430×3.5÷2≒752)。
 * 縦の半径は × LAKE_ASPECT=376。社長指示2026-12-01「湖2倍くらい大きくして」で 376 → 752。
 * ★湖全体は ZOOM_MIN_ABS(0.40)の引きでも横に入らない(見える幅 430÷0.4=1075 < 湖の幅 1504)。縦(752)は入る。
 */
export const LAKE_RADIUS_X = 752;
/** 縦持ちの画面の縦横比(幅/高さ)。横長(PC・タブレットの横持ち)の時は高さからこの比で「縦持ちの幅」を出す。 */
export const LAKE_PORTRAIT_ASPECT = 430 / 932;
/** プレイヤーの足元と湖の縁の間(画面の高さに対する割合)。 */
export const LAKE_GAP_VIEW_H = 0.02;
/**
 * 中心を横へ寄せる量(画面の幅に対する割合)。進んでいる向きへ・止まっていれば左右をランダムに。
 * 横の半径(画面の幅×1.75)に対して同じ割合(約0.51)だけ寄せる=手前の岸の弧が縦画面の幅の中で約140px曲がって見え、
 * 交戦の引き(0.40)では反対側の楕円の端が画面の中に入る(湖を2倍にした時に 0.45 → 0.9)。
 */
export const LAKE_SIDE_VIEW_W = 0.9;
/** 広がり切るまで(ms)。 */
export const LAKE_APPEAR_MS = 1400;
/** 縦の広がりは横より遅れて始まる(経過の割合)。t' = max(0, t − これ) / (1 − これ)。 */
export const LAKE_APPEAR_Y_LAG = 0.12;
/** 出る瞬間の弱い画面の揺れ(描画だけ・store の triggerShake)。 */
export const LAKE_APPEAR_SHAKE_MS = 400;
export const LAKE_APPEAR_SHAKE_MAG = 3; // 既定の揺れ幅(SHAKE_MAG=16)よりずっと弱く
/** 広がり始めの大きさ(最終に対する倍率)。地面からにじみ出る=点からではなく小さな水面から。 */
export const LAKE_APPEAR_SCALE0 = 0.12;

/** 縦横の半径。 */
export const lakeRadii = (r: number): { rx: number; ry: number } => ({ rx: r, ry: r * LAKE_ASPECT });

/** 縦持ちの画面の幅(世界 px)。縦持ち=そのままの幅・横長=高さから縦持ちの比で出す(スマホの寸法では幅そのまま)。 */
export const lakePortraitViewW = (viewW: number, viewH: number): number =>
  (viewW <= viewH ? viewW : viewH * LAKE_PORTRAIT_ASPECT);

export interface LakePlacementInput {
  /** プレイヤーの中心(世界座標)。 */
  px: number;
  py: number;
  /** 画面の論理寸法(ズーム1で見える世界の幅・高さ)。湖の大きさには使わない(固定値)。置く所の横寄せ・手前の間にだけ使う。 */
  viewW: number;
  viewH: number;
  /** プレイヤーの速度(横の向きだけ使う)。 */
  vx: number;
  vy: number;
  /** 移動可能帯(world/playableArea)。湖の上下左右の端がこの外へ出ないよう中心を寄せる。 */
  ctx: PlayableAreaCtx;
  /** 止まっている時に左右を選ぶ乱数(注入)。 */
  rng: () => number;
}

/**
 * 湖を置く所(純関数)。横の半径=LAKE_RADIUS_X(世界の固定値・LAKE_LORD §8-8)。
 * 縦: プレイヤーの手前側(画面の下側)へ、縦の半径+間だけ離す(=湖がプレイヤーに重ならない・中心は画面の中)。
 * ★上(奥)へは置かない: 湖が縦に大きいので、上に置くと奥の縁が地平線を越えて遠景の上に乗り、地平線のフェードで湖ごと透ける
 *   (CLAUDE.md「Y方向に何かを動かす時の必須チェック」=地平線フェード)。
 * 横: 進んでいる向きへ画面の幅×LAKE_SIDE_VIEW_W 寄せる(止まっていれば左右をランダムに)=反対側の端の弧が画面に入る。
 * 最後に上下左右の端を移動可能帯の中へ寄せる(clampRectToPlayableArea)。
 */
export const lakePlacement = (i: LakePlacementInput): { cx: number; cy: number; r: number } => {
  const r = LAKE_RADIUS_X;
  const { rx, ry } = lakeRadii(r);
  const side = Math.abs(i.vx) > 1 ? Math.sign(i.vx) : (i.rng() < 0.5 ? -1 : 1);
  let cx = i.px + side * lakePortraitViewW(i.viewW, i.viewH) * LAKE_SIDE_VIEW_W;
  let cy = i.py + ry + i.viewH * LAKE_GAP_VIEW_H;
  // 楕円の上下左右の端(4点)を「行ける帯」へ寄せる(clampCircleToPlayableArea の楕円版)。
  for (const [ux, uy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
    const ex = cx + ux * rx, ey = cy + uy * ry;
    const c = clampRectToPlayableArea(ex, ey, 0, 0, i.ctx);
    cx += c.x - ex;
    cy += c.y - ey;
  }
  return { cx, cy, r };
};

const easeInOutCubic = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
/** 立ち上がりは easeInQuad、終わりは easeOutQuart に寄る曲線(両者を経過で混ぜる・単調増加)。 */
export const lakeGrowCurve = (u: number): number => {
  const t = Math.max(0, Math.min(1, u));
  return (1 - t) * t * t + t * (1 - (1 - t) ** 4);
};

/**
 * 出てからの経過(ms)→ 横・縦の大きさ(最終に対する倍率)と濃さ(0..1)。加速して減速する(慣性)。
 * 縦は横より少し遅れて広がる(地面を横へ走って染み出す)。濃さは大きさより少し先に乗る。
 */
export const lakeAppearPose = (elapsedMs: number): { scaleX: number; scaleY: number; alpha: number; done: boolean } => {
  const t = Math.max(0, Math.min(1, elapsedMs / LAKE_APPEAR_MS));
  const ty = Math.max(0, t - LAKE_APPEAR_Y_LAG) / (1 - LAKE_APPEAR_Y_LAG);
  const k = 1 - LAKE_APPEAR_SCALE0;
  const ta = Math.min(1, t / 0.75);
  return {
    scaleX: LAKE_APPEAR_SCALE0 + k * lakeGrowCurve(t),
    scaleY: LAKE_APPEAR_SCALE0 + k * lakeGrowCurve(ty),
    alpha: easeInOutCubic(ta), done: t >= 1,
  };
};

/** 出る瞬間の水しぶき(波紋)を置く所: 湖の中の決まった数か所(最終の半径に対する割合)と出る遅れ(ms)。 */
export const LAKE_SPLASHES: readonly { u: number; v: number; delay: number; size: number }[] = [
  { u: 0, v: 0, delay: 0, size: 1.6 },
  { u: -0.32, v: 0.18, delay: 60, size: 1.15 },
  { u: 0.36, v: -0.12, delay: 260, size: 1.3 },
  { u: -0.12, v: -0.42, delay: 300, size: 0.95 },
  { u: 0.2, v: 0.46, delay: 520, size: 1.05 },
  { u: -0.58, v: -0.1, delay: 610, size: 0.85 },
  { u: 0.62, v: 0.2, delay: 900, size: 0.9 },
];
/** 1つの水しぶきが広がって消えるまで(ms)。 */
export const LAKE_SPLASH_MS = 900;

/** 水しぶき1つの形(経過 ms → 広がり 0..1 と濃さ)。広がりは減速・濃さは立ち上がってから抜ける。出ていない/消えた=null。 */
export const lakeSplashPose = (elapsedMs: number): { grow: number; alpha: number } | null => {
  if (elapsedMs < 0 || elapsedMs >= LAKE_SPLASH_MS) return null;
  const t = elapsedMs / LAKE_SPLASH_MS;
  const grow = 1 - (1 - t) ** 3;
  const alpha = t < 0.15 ? easeInOutCubic(t / 0.15) : 1 - easeInOutCubic((t - 0.15) / 0.85);
  return { grow, alpha };
};

// ---- 出切った後の水面(クリエイティブ監査: 水だと分かる手がかり) ----
/** 出切った後の波紋: 次の1個までの間(ms・不規則)。 */
export const LAKE_IDLE_RIPPLE_GAP_MS: readonly [number, number] = [1600, 3200];
/** 出切った後の波紋の大きさ(水しぶきの size と同じ単位)と濃さの上限。 */
export const LAKE_IDLE_RIPPLE_SIZE: readonly [number, number] = [0.6, 0.9];
export const LAKE_IDLE_RIPPLE_ALPHA = 0.35;

/** 出切った後の波紋1個(乱数は注入)。u,v=湖の半径に対する位置(楕円の中)。 */
export const lakeIdleRipple = (rng: () => number): { u: number; v: number; size: number; gap: number } => {
  const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * 0.8;
  const [s0, s1] = LAKE_IDLE_RIPPLE_SIZE, [g0, g1] = LAKE_IDLE_RIPPLE_GAP_MS;
  return { u: Math.cos(a) * d, v: Math.sin(a) * d, size: s0 + (s1 - s0) * rng(), gap: g0 + (g1 - g0) * rng() };
};

/** 空の映りの揺れ(7秒と11秒の周期を重ねる・±LAKE_SKY_SWAY)。 */
export const LAKE_SKY_SWAY = 0.06;
export const lakeSkySway = (gameTimeMs: number): number =>
  (LAKE_SKY_SWAY / 2) * (Math.sin((gameTimeMs / 7000) * Math.PI * 2) + Math.sin((gameTimeMs / 11000) * Math.PI * 2 + 1.3));

/** 空の映りの濃さ(湖の水面に重ねる加算の空の色・揺れの中心)。描画は pixi/weatherWet の湖(LAKE_SKY_TINT)。 */
export const LAKE_SKY_ALPHA = 0.38;
/** 引いた時(ズームがこれ未満)は空の映りを足す(小さく見える湖でも水と読めるように)。 */
export const LAKE_SKY_ZOOM_OUT = 0.6;
export const LAKE_SKY_ZOOM_OUT_ADD = 0.1;

// ---- 見える水面の縁(品質監査 A-1: 見える水と判定を同じ楕円1本に揃える) ----
/**
 * 水面の縁のぼかしが始まる所(湖の楕円の正規化距離 k・0=中心 1=判定の楕円)。ここから k=1 へ向けて濃さが 1→0 へ落ちる。
 * 見える水の外縁=判定の楕円(world/lakeArea の lakeEllipseK と同じ k)。
 */
export const LAKE_EDGE_SOFT_FROM = 0.8;
/** 正規化距離 k → 水面の濃さ(0..1)。k≤LAKE_EDGE_SOFT_FROM は1、k≥1 は0、間は smoothstep で落ちる(柔らかい縁)。 */
export const lakeEdgeAlpha = (k: number): number => {
  if (!(k > LAKE_EDGE_SOFT_FROM)) return 1;
  if (k >= 1) return 0;
  const t = (k - LAKE_EDGE_SOFT_FROM) / (1 - LAKE_EDGE_SOFT_FROM);
  return 1 - t * t * (3 - 2 * t);
};
/** 水の下を泳ぐ姿を切る楕円(縁のぼかしの真ん中=見える水の縁が半分の濃さの所・品質監査 A-2)。 */
export const LAKE_SWIM_CLIP_K = (1 + LAKE_EDGE_SOFT_FROM) / 2;

// ---- 干上がり(社長指示2026-12-01「湖の主倒したら湖も干上がり」) ----
/** 干上がり切るまで(ms・叩き台)。 */
export const LAKE_DRY_MS = 2500;
/** 干上がり切る瞬間の大きさ(最初に対する倍率・ここで濃さも0になる)。 */
export const LAKE_DRY_SCALE_END = 0.06;
const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;
/**
 * 干上がり始めてからの経過(ms)→ 水面の大きさ(倍率)と濃さ。縁から内へ・最初が速く最後がゆっくり(ease-out-cubic)。
 * 濃さは ease-in(終わりへ向けて薄れて消える)。done=干上がり切った(水を出さない)。
 */
export const lakeDryPose = (elapsedMs: number): { scale: number; alpha: number; done: boolean } => {
  const u = Math.max(0, Math.min(1, elapsedMs / LAKE_DRY_MS));
  return { scale: 1 - (1 - LAKE_DRY_SCALE_END) * easeOutCubic(u), alpha: 1 - u * u, done: u >= 1 };
};
/** 縮む水の縁が正規化距離 k の所を通り過ぎる時刻(干上がり始めからの ms)。k が水の外なら0、最後まで水の中なら LAKE_DRY_MS。 */
export const lakeDryReachMs = (k: number): number => {
  if (k >= 1) return 0;
  if (k <= LAKE_DRY_SCALE_END) return LAKE_DRY_MS;
  const eo = (1 - k) / (1 - LAKE_DRY_SCALE_END); // easeOutCubic(u) = eo
  return (1 - Math.cbrt(1 - eo)) * LAKE_DRY_MS;
};
/**
 * 干上がった跡のひび割れ(湖の楕円の単位座標 u,v と大きさ=横の半径に対する割合)。水の縁が通り過ぎた所から順に割れる。
 * 湖を2倍にした時(2026-12-01)に7 → 14か所へ増やし、1つの大きさ(割合)を約0.6倍にした(1つのひびの px は約1.2倍・絵が粗く伸びない)。
 */
export const LAKE_DRY_CRACKS: readonly { u: number; v: number; size: number }[] = [
  { u: -0.62, v: 0.18, size: 0.16 },
  { u: 0.58, v: -0.22, size: 0.15 },
  { u: -0.18, v: -0.48, size: 0.13 },
  { u: 0.24, v: 0.52, size: 0.15 },
  { u: 0.74, v: 0.3, size: 0.11 },
  { u: -0.8, v: -0.28, size: 0.1 },
  { u: 0.06, v: 0.04, size: 0.2 },
  { u: -0.38, v: -0.1, size: 0.13 },
  { u: 0.36, v: 0.12, size: 0.14 },
  { u: -0.46, v: 0.58, size: 0.1 },
  { u: 0.5, v: -0.66, size: 0.1 },
  { u: -0.02, v: 0.72, size: 0.11 },
  { u: 0.86, v: -0.08, size: 0.09 },
  { u: -0.2, v: 0.32, size: 0.12 },
];
/** 干上がる間の湯気(水の縁から立つ・間隔 ms と1回の数)。 */
export const LAKE_DRY_STEAM_GAP_MS = 90;
export const LAKE_DRY_STEAM_PER = 3;
