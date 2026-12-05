// ★ヨルムンガルドの台本「潜行」(社長指示2026-11-30「半分切ると、地面に潜って裏にワープして、地面叩きつけ3連打を放つ」)。
// 潜る → 地中を進む → プレイヤーの裏に出る → 叩きつけ3連(既存の jslam-* をそのまま使う)。
// 判定=useGameLoop と 描画=pixiScene が同じ式を読むための**純関数の葉**(store / pixi 非依存)。
//
// 潜る・地中・出現の3州は**攻撃ではない**(判定を持たない)=赤い予告は出さない。
// その間は当たり判定・被弾判定を持たない(isUntouchable / 弾 / 接触 / damageEnemy が見る)。

/** 潜行の3州(この順に進み、出現の後は叩きつけ3連の1段目の溜め jslam-windup へ入る)。 */
export const JORM_BURROW_STATES = ['jburrow-sink', 'jburrow-under', 'jburrow-rise'] as const;
export type JormBurrowState = typeof JORM_BURROW_STATES[number];

/** 台本の並び(州の順)。最後の jslam-windup から先は既存の叩きつけ(jslam-hit/rewind/recover)の流れのまま。 */
export const JORM_BURROW_SEQUENCE: readonly string[] = [...JORM_BURROW_STATES, 'jslam-windup'];

/** 出現の直後に放つ叩きつけの段数(3連)。 */
export const JORM_BURROW_SLAM_COUNT = 3;

/** 各州の長さ(ms・壁時計系=実効ms)。 */
export const JORM_BURROW_SINK_MS = 750;
export const JORM_BURROW_UNDER_MS = 800;
export const JORM_BURROW_RISE_MS = 300;
/** 潜る州の中で地面を割る瞬間(進み)。ドン・地割れはここ。 */
export const JORM_BURROW_BREAK_AT = 0.65;
/** CD(ms)。潜り始めた時刻から数える(途中で切られても連発しない)。 */
export const JORM_BURROW_CD_MS = 10000; // 14→10秒(社長指示2026-11-30「ちゃんとバラして」)
/** 抽選に乗る体力の境(この割合**未満**の時だけ)。 */
export const JORM_BURROW_HP_THRESHOLD = 0.5;

/**
 * 出る位置の「体の縁からプレイヤーまで」の隙間=1段目の届き×この割合。
 * 1段目の判定(体の矩形を届きだけ広げた枠)の**内側**に確実に入る距離(半分=プレイヤーの体の半分ぶんの余裕を残す)。
 */
export const JORM_BURROW_GAP_FRAC = 0.5;

export const isJormBurrowState = (st: string | undefined | null): st is JormBurrowState =>
  st === 'jburrow-sink' || st === 'jburrow-under' || st === 'jburrow-rise';

/** 潜行の州の次(sink→under→rise→jslam-windup)。潜行の州でなければ null。 */
export const jormBurrowNextState = (st: string | undefined | null): string | null => {
  const i = JORM_BURROW_SEQUENCE.indexOf(st ?? '');
  if (i < 0 || i >= JORM_BURROW_SEQUENCE.length - 1) return null;
  return JORM_BURROW_SEQUENCE[i + 1];
};

/**
 * 帰巣(戦線離脱)の時計に渡す「範囲外か」。潜行の3州の間は範囲外と数えない(時計を進めない=予兆も取り消す)。
 * 地中は姿が無く、出口はプレイヤーの裏=出現が終わって叩きつけに入るまで帰巣(return)に乗っ取らせない。
 */
export const jormBurrowDisengageOutside = (outside: boolean, bossState: string | undefined | null): boolean =>
  isJormBurrowState(bossState) ? false : outside;

/** 出た直後に本体の接触ダメージを外しておく時間(ms・叩きつけの溜めの頭)。出口の上に戻られても赤の無い接触で当てない。 */
export const JORM_BURROW_CONTACT_GRACE_MS = 300;

/**
 * 本体の接触(体当たり)を外すか。潜行の3州の間と、出て叩きつけの溜めに入ってから JORM_BURROW_CONTACT_GRACE_MS の間。
 * emergedAt=出て溜めに入った時刻(gameTime・Enemy.jormBurrowEmergedAt)。gameTime を渡さない呼び手は州だけで見る。
 */
export const jormBurrowContactOff = (
  e: { bossState?: string | null; jormBurrowEmergedAt?: number }, gameTime?: number,
): boolean => isJormBurrowState(e.bossState)
  // 下限は置かない: 出現の時刻が判定の時刻より先(差が負=同じフレームで先に書かれた)でも猶予に入れる。
  || (gameTime !== undefined && e.jormBurrowEmergedAt !== undefined
    && gameTime - e.jormBurrowEmergedAt < JORM_BURROW_CONTACT_GRACE_MS);

/** 体力の割合から、潜行が抽選に乗れるか(50%未満だけ)。 */
export const jormBurrowUnlocked = (healthFrac: number): boolean => healthFrac < JORM_BURROW_HP_THRESHOLD;

/**
 * 半分を切った後の**最初の1回は確定**(抽選を通さず潜行を選ぶ)か。
 * 50%未満・CD明け・まだ1度も潜っていない(firstDone=false)の3つが揃った時だけ true。以後は今どおりの抽選。
 */
export const jormBurrowForced = (healthFrac: number, cdReady: boolean, firstDone: boolean): boolean =>
  jormBurrowUnlocked(healthFrac) && cdReady && !firstDone;

/**
 * プレイヤーが向いている方(単位ベクトル)。①移動中なら移動の向き ②無ければ照準の向き(aimX/aimY)
 * ③それも無ければ最後に動いた向き(lastDirection) ④何も無ければ右。
 */
export const jormBurrowFacing = (p: {
  isMoving?: boolean; vx?: number; vy?: number; aimX?: number; aimY?: number;
  lastDirection?: { x: number; y: number } | null;
}): { x: number; y: number } => {
  const EPS = 1e-3;
  const vl = Math.hypot(p.vx ?? 0, p.vy ?? 0);
  if (p.isMoving && vl > EPS) return { x: (p.vx ?? 0) / vl, y: (p.vy ?? 0) / vl };
  const al = Math.hypot(p.aimX ?? 0, p.aimY ?? 0);
  if (al > EPS) return { x: (p.aimX ?? 0) / al, y: (p.aimY ?? 0) / al };
  const ld = p.lastDirection;
  const ll = ld ? Math.hypot(ld.x, ld.y) : 0;
  if (ld && ll > EPS) return { x: ld.x / ll, y: ld.y / ll };
  return { x: 1, y: 0 };
};

/** 出た体の縁とプレイヤーの中心の最小の隙間=1段目の隙間の半分(体の上に出て、赤の無い接触で当てない)。 */
export const jormBurrowMinSeparation = (reach1: number): number => reach1 * JORM_BURROW_GAP_FRAC * 0.5;

/** 出た体の矩形のうち、画面に入っていなければならない割合(面積)。 */
export const JORM_BURROW_VIEW_FRAC = 0.7;

/** 点(px,py)から矩形(左上x,y・幅w・高さh)までの距離(中なら0)。 */
const rectDist = (px: number, py: number, x: number, y: number, w: number, h: number): number =>
  Math.hypot(px - Math.max(x, Math.min(x + w, px)), py - Math.max(y, Math.min(y + h, py)));

/** 画面の矩形(ワールド座標の左右上下)。cameraZoom.zoomedViewportBounds と同じ形。 */
export interface JormView { left: number; top: number; right: number; bottom: number }

/** 矩形(左上x,y・幅w・高さh)の面積のうち、画面に入っている割合(0..1)。 */
export const jormRectViewFrac = (x: number, y: number, w: number, h: number, v: JormView): number => {
  const ox = Math.max(0, Math.min(x + w, v.right) - Math.max(x, v.left));
  const oy = Math.max(0, Math.min(y + h, v.bottom) - Math.max(y, v.top));
  return (ox * oy) / Math.max(1e-6, w * h);
};

/**
 * 裏に出る位置(体の左上)。**狙いは常にプレイヤー**(社長の言葉「プレイヤーの裏」=ヘイトの相手・軍人には向けない)。
 * 候補の向きを「真裏 → 斜め後ろ(左右±45°)→ 横(±90°)→ 正面」の順に試す。各候補は、体の縁とプレイヤーの隙間が
 * `reach1 × JORM_BURROW_GAP_FRAC`(斜めは最大その√2倍)になる距離に置き(=1段目の枠の内側)、`view` があれば体の矩形が画面に
 * 収まる側へ寄せ、`clamp`(useGameLoop は clampRectToPlayableArea=行ける帯)を通す。
 * 合格=①体の矩形の JORM_BURROW_VIEW_FRAC 以上が画面に入る ②体がプレイヤーに重ならない(隙間 ≥ jormBurrowMinSeparation)。
 * 合格が無ければ、重ならない候補のうち画面に一番入るもの(それも無ければ真裏)。
 */
export const jormBurrowExitPos = (args: {
  playerCx: number; playerCy: number;
  facing: { x: number; y: number };
  bodyW: number; bodyH: number;
  reach1: number;
  view?: JormView;
  clamp?: (x: number, y: number, w: number, h: number) => { x: number; y: number };
}): { x: number; y: number } => {
  const { playerCx, playerCy, bodyW, bodyH, reach1, view } = args;
  const fl = Math.hypot(args.facing.x, args.facing.y) || 1;
  const ux = args.facing.x / fl, uy = args.facing.y / fl;
  const hw = bodyW / 2, hh = bodyH / 2;
  const minSep = jormBurrowMinSeparation(reach1);
  // 体の矩形を画面へ寄せる時、軸ごとに入れる割合(√0.7≈0.84 を少し上回る=面積で7割以上)。
  const AXIS_K = 0.86;
  const fitAxis = (lo: number, size: number, vLo: number, vHi: number): number => {
    const need = Math.min(size, vHi - vLo) * AXIS_K;
    return Math.max(vLo - (size - need), Math.min(vHi - need, lo));
  };
  const placeAt = (bx: number, by: number): { x: number; y: number } => {
    // 体の矩形を隙間 g だけ広げた矩形の縁まで=縦横どちらかの軸で体の縁がプレイヤーから g 離れる
    // (矩形までの距離は g〜g√2 =1段目の届きの内側)。
    const g = reach1 * JORM_BURROW_GAP_FRAC;
    const tx = Math.abs(bx) > 1e-6 ? (hw + g) / Math.abs(bx) : Infinity;
    const ty = Math.abs(by) > 1e-6 ? (hh + g) / Math.abs(by) : Infinity;
    const d = Math.min(tx, ty);
    let x = playerCx + bx * d - hw;
    let y = playerCy + by * d - hh;
    if (view) {
      x = fitAxis(x, bodyW, view.left, view.right);
      y = fitAxis(y, bodyH, view.top, view.bottom);
    }
    return args.clamp ? args.clamp(x, y, bodyW, bodyH) : { x, y };
  };
  const sepOk = (p: { x: number; y: number }) => rectDist(playerCx, playerCy, p.x, p.y, bodyW, bodyH) >= minSep;
  const frac = (p: { x: number; y: number }) => (view ? jormRectViewFrac(p.x, p.y, bodyW, bodyH, view) : 1);
  const R = Math.SQRT1_2;
  const rot = (a: number, b: number, c: number, s: number): [number, number] => [a * c - b * s, a * s + b * c];
  const bx0 = -ux, by0 = -uy; // 真裏
  const dirs: [number, number][] = [
    [bx0, by0],
    rot(bx0, by0, R, R), rot(bx0, by0, R, -R), // 斜め後ろ ±45°
    rot(bx0, by0, 0, 1), rot(bx0, by0, 0, -1), // 横 ±90°
    [ux, uy],                                  // 正面
  ];
  let best: { p: { x: number; y: number }; f: number } | null = null;
  for (const [bx, by] of dirs) {
    const p = placeAt(bx, by);
    if (!sepOk(p)) continue;
    const f = frac(p);
    if (f >= JORM_BURROW_VIEW_FRAC) return p;
    if (!best || f > best.f) best = { p, f };
  }
  return best ? best.p : placeAt(bx0, by0);
};

/** 地中の移動の進み(0..1→0..1)。加速→減速(慣性)。 */
export const jormBurrowTunnelEase = (t: number): number => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/**
 * 地中の跡の点(見た目だけ)。from→to の直線の s(0..1)の位置に、進む向きと直角の蛇行(振幅 amp・waves 波)を足す。
 * 蛇行は両端で0(出入りの位置は判定の位置と一致)。
 */
export const jormBurrowTrailPoint = (
  fx: number, fy: number, tx: number, ty: number, s: number, amp: number, waves: number,
): { x: number; y: number } => {
  const dx = tx - fx, dy = ty - fy;
  const l = Math.hypot(dx, dy) || 1;
  const nx = -dy / l, ny = dx / l;
  const w = amp * Math.sin(2 * Math.PI * waves * s) * Math.sin(Math.PI * s);
  return { x: fx + dx * s + nx * w, y: fy + dy * s + ny * w };
};

/** 体の見た目: offset=下へのずれ(絵の高さ比・負=上)/ cut=足元から下を欠く量(絵の高さ比)/ alpha=濃さ。 */
export interface JormBurrowLook { offset: number; cut: number; alpha: number }

/**
 * 潜る州の見た目(t=0..1)。0〜30% で上へ絵の高さ0.1ほど伸び上がり(溜め)、そこから加速して突っ込む。
 * 突っ込む間は足元の線から下を欠きながら下へ最大0.2(絵の高さ比)ずれる。濃さは進み0.7から落ちる。
 */
export const jormBurrowSinkLook = (t: number): JormBurrowLook => {
  const u = Math.max(0, Math.min(1, t));
  if (u < 0.3) {
    const v = u / 0.3;
    return { offset: -0.1 * Math.sin(v * Math.PI / 2), cut: 0, alpha: 1 };
  }
  const s = (u - 0.3) / 0.7;
  const e = s ** 2.5; // ゆっくり→加速
  const alpha = u < 0.7 ? 1 : Math.max(0, 1 - (u - 0.7) / 0.3);
  return { offset: -0.1 + 0.3 * e, cut: e, alpha };
};

/**
 * 出現の州の見た目(t=0..1)。地面から飛び出して地上へ0.12ほど行き過ぎ(減速して頂点)、戻って止まる。
 * 欠けは前半で0へ。濃さは最初の15%で1に戻る。
 */
export const jormBurrowRiseLook = (t: number): JormBurrowLook => {
  const u = Math.max(0, Math.min(1, t));
  let offset: number;
  if (u < 0.55) {
    const a = u / 0.55;
    const eo = 1 - (1 - a) * (1 - a); // 減速
    offset = 0.2 + (-0.12 - 0.2) * eo;
  } else {
    const b = (u - 0.55) / 0.45;
    offset = -0.12 * (1 - b * b * (3 - 2 * b));
  }
  const c = Math.max(0, 1 - u / 0.5);
  return { offset, cut: 0.85 * c * c, alpha: Math.min(1, u / 0.15) };
};
