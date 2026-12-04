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
import { LAKE_AREA_ASPECT, lakeContains, lakeEdgeDistance } from '../world/lakeArea';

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
/**
 * 横幅 = 縦持ちの画面の幅 × これ(社長指示「広めに」→ 2026-12-01「湖2倍くらい大きくして」で 1.75 → 3.5
 * →「湖はあと1.5倍広く」で 3.5 → 5.25)。横の半径 LAKE_RADIUS_X の出どころ(430幅の時の値)。
 */
export const LAKE_WIDTH_SCREEN_MUL = 5.25;
/**
 * 湖の横の半径(世界 px・固定値)。research/LAKE_LORD.md §8-8: 判定にも使うので端末で変えない(縦持ち430幅の時の値 430×5.25÷2≒1128)。
 * 縦の半径は × LAKE_ASPECT=564。社長指示2026-12-01「湖2倍くらい大きくして」で 376 → 752、「湖はあと1.5倍広く」で 752 → 1128。
 * ★湖全体は ZOOM_MIN_ABS(0.40)の引きでも横に入らない(見える幅 430÷0.4=1075 < 湖の幅 2256)。縦(1128)は入る(見える高さ 932÷0.4=2330)。
 */
export const LAKE_RADIUS_X = 1128;
/** 縦持ちの画面の縦横比(幅/高さ)。横長(PC・タブレットの横持ち)の時は高さからこの比で「縦持ちの幅」を出す。 */
export const LAKE_PORTRAIT_ASPECT = 430 / 932;
/** プレイヤーの足元と湖の縁の間(画面の高さに対する割合)。 */
export const LAKE_GAP_VIEW_H = 0.02;
/**
 * 中心を横へ寄せる量(画面の幅に対する割合)。進んでいる向きへ・止まっていれば左右をランダムに。
 * 交戦の引き(0.40)で反対側の楕円の端が画面の中に入る所へ寄せる(湖を2倍にした時に 0.45 → 0.9、1.5倍にした時に 0.9 → 1.8)。
 * 1.5倍の時は割合を揃える(0.9×1.5=1.35)と端が 0.40 の画面(半幅537)の外(−547)へ出るので、端の位置を2倍の時と
 * ほぼ同じ所(−365 → −354)に保つ 1.8 にした。等倍の縦画面では手前の岸の弧が左右で約220px違って見える。
 */
export const LAKE_SIDE_VIEW_W = 1.8;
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
  /**
   * 湖の中に入れてはいけない物(足元の点と横の半幅)。ステージのボス城(沈めない=ボス戦の場所)など。
   * 湖がこれを含む時は反対側へ置き直し、それでも含むなら横へずらして外へ出す(社長指示2026-12-01「湖にはオブジェクトを置かないでください」)。
   */
  avoid?: readonly { x: number; y: number; halfW: number }[];
  /**
   * research/ROAMING_PRESENCE.md §2-2(a)(社長裁定「画面外で湖が現れておいてほしい」): 本番の徘徊の湖だけ渡す。
   * 渡すと、縁までの距離が minEdgePx 以上・楕円の縁の16点がどれも seen で見えない所へ置く(北へは置かない)。
   * 置けなければ今の置き方(プレイヤーの隣)に戻す。対策室・ボスメーカー・?lakenow=1 は渡さない(今の置き方のまま)。
   */
  offscreen?: {
    /** プレイヤーの中心から湖の縁までの最小(world px)。 */
    minEdgePx: number;
    /** 点が画面に映るか(投影込み・その時のズーム)。呼ぶ側が projSeen 等で作って渡す(ここは純関数のまま)。 */
    seen: (x: number, y: number) => boolean;
    /** その時の可視の world 矩形(楕円の外接矩形がこれと交わる所には置かない)。 */
    viewRect: { left: number; top: number; right: number; bottom: number };
  };
}
/** 避ける物の周りに空ける余白(world px・縁のぼかしと絵の張り出しぶん)。 */
export const LAKE_AVOID_PAD = 220;

/**
 * 湖を置く所(純関数)。横の半径=LAKE_RADIUS_X(世界の固定値・LAKE_LORD §8-8)。
 * 縦: プレイヤーの手前側(画面の下側)へ、縦の半径+間だけ離す(=湖がプレイヤーに重ならない・中心は画面の中)。
 * ★上(奥)へは置かない: 湖が縦に大きいので、上に置くと奥の縁が地平線を越えて遠景の上に乗り、地平線のフェードで湖ごと透ける
 *   (CLAUDE.md「Y方向に何かを動かす時の必須チェック」=地平線フェード)。
 * 横: 進んでいる向きへ画面の幅×LAKE_SIDE_VIEW_W 寄せる(止まっていれば左右をランダムに)=反対側の端の弧が画面に入る。
 * 最後に上下左右の端を移動可能帯の中へ寄せる(clampRectToPlayableArea)。
 */
export const lakePlacement = (i: LakePlacementInput): { cx: number; cy: number; r: number; offscreen: boolean } => {
  const r = LAKE_RADIUS_X;
  const { rx, ry } = lakeRadii(r);
  const side = Math.abs(i.vx) > 1 ? Math.sign(i.vx) : (i.rng() < 0.5 ? -1 : 1);
  // 楕円の上下左右の端(4点)を「行ける帯」へ寄せる(clampCircleToPlayableArea の楕円版)。
  const clampIn = (x0: number, y0: number): { cx: number; cy: number } => {
    let cx = x0, cy = y0;
    for (const [ux, uy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
      const ex = cx + ux * rx, ey = cy + uy * ry;
      const c = clampRectToPlayableArea(ex, ey, 0, 0, i.ctx);
      cx += c.x - ex;
      cy += c.y - ey;
    }
    return { cx, cy };
  };
  const cy0 = i.py + ry + i.viewH * LAKE_GAP_VIEW_H;
  const at = (sd: number) => clampIn(i.px + sd * lakePortraitViewW(i.viewW, i.viewH) * LAKE_SIDE_VIEW_W, cy0);
  const hit = (c: { cx: number; cy: number }) => (i.avoid ?? []).find(a => lakeContains({ cx: c.cx, cy: c.cy, r }, a.x, a.y, a.halfW + LAKE_AVOID_PAD));
  if (i.offscreen) {
    const off = lakeOffscreenPlacement(i, side, cy0, clampIn, c => !!hit(c));
    if (off) return { cx: off.cx, cy: off.cy, r, offscreen: true };
  }
  let c = at(side);
  if (hit(c)) {
    const c2 = at(-side); // 反対側
    if (!hit(c2)) c = c2;
    else {
      // 両側とも含む: 含んでいる物から横へ、楕円の横の半径+余白だけ離す(縦の位置に関わらず外へ出る)。
      const a = hit(c)!;
      const dir = c.cx >= a.x ? 1 : -1;
      c = clampIn(a.x + dir * (rx + a.halfW + LAKE_AVOID_PAD + 1), c.cy);
    }
  }
  return { cx: c.cx, cy: c.cy, r, offscreen: false };
};

/** 画面外に置く時、縁の点を数える数(楕円の縁を等分)。 */
export const LAKE_OFFSCREEN_EDGE_POINTS = 16;
/** 縁までの距離を満たす所から、「映らない」を満たすまで遠くする刻み(world px)と上限(足す量)。それでも無理なら今の置き方へ戻す。 */
export const LAKE_OFFSCREEN_STEP_PX = 100;
export const LAKE_OFFSCREEN_EXTRA_MAX_PX = 1500;
/** 縁までの距離を満たす所を探す細かい刻みと、探す一番遠い押し出し(world px)。 */
const LAKE_OFFSCREEN_SEEK_STEP_PX = 10;
const LAKE_OFFSCREEN_SEEK_MAX_PX = 12000;
/** 楕円の縁の16点がどれも見えないか。 */
export const lakeEdgeUnseen = (cx: number, cy: number, r: number, seen: (x: number, y: number) => boolean): boolean => {
  const { rx, ry } = lakeRadii(r);
  for (let k = 0; k < LAKE_OFFSCREEN_EDGE_POINTS; k++) {
    const a = (k / LAKE_OFFSCREEN_EDGE_POINTS) * Math.PI * 2;
    if (seen(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry)) return false;
  }
  return true;
};
/** 楕円の外接矩形が矩形と交わるか。 */
const lakeBoxHits = (cx: number, cy: number, r: number, v: { left: number; top: number; right: number; bottom: number }): boolean => {
  const { rx, ry } = lakeRadii(r);
  return cx + rx >= v.left && cx - rx <= v.right && cy + ry >= v.top && cy - ry <= v.bottom;
};
/**
 * 画面外の置き場所(§2-2 a)。候補の向きは「横移動の向き」「その逆」「南」の順。横の候補は今と同じ縦の位置(手前=cy0)のまま
 * 横へ押し出し、南の候補は真下へ押し出す(=北(奥)へは置かない・Y方向の5つの副作用は今と同じ範囲)。
 * 各候補で、まず縁までの距離が minEdgePx を満たす一番近い押し出しを探し、そこから「映らない」(縁の16点が見えない・
 * 外接矩形が可視矩形と交わらない)を満たすまで 100px 刻みで最大 +1500px 遠くする。遊べる範囲へ寄せ(clampIn)、城を避ける。無ければ null。
 */
const lakeOffscreenPlacement = (
  i: LakePlacementInput, side: number, cy0: number,
  clampIn: (x: number, y: number) => { cx: number; cy: number }, hits: (c: { cx: number; cy: number }) => boolean,
): { cx: number; cy: number } | null => {
  const off = i.offscreen!;
  const r = LAKE_RADIUS_X;
  const cands: ((t: number) => { x: number; y: number })[] = [
    t => ({ x: i.px + side * t, y: cy0 }),
    t => ({ x: i.px - side * t, y: cy0 }),
    t => ({ x: i.px, y: cy0 + t }),
  ];
  for (const at of cands) {
    let t0 = -1;
    for (let t = 0; t <= LAKE_OFFSCREEN_SEEK_MAX_PX; t += LAKE_OFFSCREEN_SEEK_STEP_PX) {
      const q = at(t);
      const c = clampIn(q.x, q.y);
      if (lakeEdgeDistance({ cx: c.cx, cy: c.cy, r }, i.px, i.py) >= off.minEdgePx) { t0 = t; break; }
    }
    if (t0 < 0) continue;
    for (let t = t0; t <= t0 + LAKE_OFFSCREEN_EXTRA_MAX_PX; t += LAKE_OFFSCREEN_STEP_PX) {
      const q = at(t);
      const c = clampIn(q.x, q.y);
      if (c.cy < cy0 - 1e-6) continue; // 寄せで北へ上がった所は使わない
      if (hits(c)) continue;
      if (lakeEdgeDistance({ cx: c.cx, cy: c.cy, r }, i.px, i.py) < off.minEdgePx) continue;
      if (lakeBoxHits(c.cx, c.cy, r, off.viewRect)) continue;
      if (!lakeEdgeUnseen(c.cx, c.cy, r, off.seen)) continue;
      return c;
    }
  }
  return null;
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
/**
 * 見える水面の絵の置き方(world px・アンカーは絵の中心)。絵の四角=判定の楕円(world/lakeArea)の外接矩形そのもの
 * (中心=湖の中心・幅=横の半径×2・高さ=縦の半径×2)。sx/sy=広がる途中・干上がりの倍率。描画は pixi/weatherWet の placeLake。
 * ★縦の潰れ(LAKE_ASPECT)は ry に1回だけ入っている=ここで掛け直さない(二重にしない)。奥行きの倍率も掛けない(地面に寝た楕円そのもの)。
 */
export const lakeWaterBox = (cx: number, cy: number, rx: number, ry: number, sx = 1, sy = 1): { x: number; y: number; w: number; h: number } =>
  ({ x: cx, y: cy, w: 2 * rx * sx, h: 2 * ry * sy });
/**
 * 焼いた水面の絵(W×H)の画素 (px,py) の濃さ。絵の中の正規化距離(中心0・四角に内接する楕円の上で1)を lakeEdgeAlpha に通す
 * =lakeWaterBox で置くと、判定の楕円の上でちょうど0になる。
 */
export const lakeWaterTexAlpha = (px: number, py: number, W: number, H: number): number =>
  lakeEdgeAlpha(Math.hypot((px + 0.5 - W / 2) / (W / 2), (py + 0.5 - H / 2) / (H / 2)));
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
 * さらに1.5倍にした時に14 → 31か所(面積2.25倍ぶん)へ増やし、大きさ(割合)を2/3にした(1つのひびの px は2倍の時と同じ・約70〜150px)。
 */
export const LAKE_DRY_CRACKS: readonly { u: number; v: number; size: number }[] = [
  { u: -0.62, v: 0.18, size: 0.11 },
  { u: 0.58, v: -0.22, size: 0.1 },
  { u: -0.18, v: -0.48, size: 0.09 },
  { u: 0.24, v: 0.52, size: 0.1 },
  { u: 0.74, v: 0.3, size: 0.07 },
  { u: -0.8, v: -0.28, size: 0.07 },
  { u: 0.06, v: 0.04, size: 0.13 },
  { u: -0.38, v: -0.1, size: 0.09 },
  { u: 0.36, v: 0.12, size: 0.09 },
  { u: -0.46, v: 0.58, size: 0.07 },
  { u: 0.5, v: -0.66, size: 0.07 },
  { u: -0.02, v: 0.72, size: 0.07 },
  { u: 0.86, v: -0.08, size: 0.06 },
  { u: -0.2, v: 0.32, size: 0.08 },
  { u: -0.37, v: -0.51, size: 0.1 },
  { u: 0.06, v: -0.3, size: 0.1 },
  { u: -0.61, v: -0.36, size: 0.08 },
  { u: 0.16, v: -0.64, size: 0.11 },
  { u: 0.33, v: -0.46, size: 0.1 },
  { u: 0.4, v: 0.67, size: 0.08 },
  { u: -0.4, v: 0.26, size: 0.09 },
  { u: 0.53, v: 0.28, size: 0.09 },
  { u: -0.11, v: -0.02, size: 0.11 },
  { u: -0.79, v: 0.34, size: 0.08 },
  { u: -0.01, v: -0.67, size: 0.06 },
  { u: 0.24, v: -0.17, size: 0.08 },
  { u: -0.22, v: -0.83, size: 0.06 },
  { u: -0.28, v: 0.63, size: 0.06 },
  { u: 0.72, v: -0.45, size: 0.09 },
  { u: -0.65, v: 0.54, size: 0.11 },
  { u: 0.15, v: 0.83, size: 0.07 },
];
/** 干上がる間の湯気(水の縁から立つ・間隔 ms と1回の数)。 */
export const LAKE_DRY_STEAM_GAP_MS = 90;
export const LAKE_DRY_STEAM_PER = 3;
