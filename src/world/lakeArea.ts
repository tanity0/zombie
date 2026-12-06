// ステージ4の湖(utils/lakeRare の LakeState)の楕円の内外=湖の主の行動範囲とメイルシュトロームの判定(research/LAKE_LORD.md §8-8)。
// renderer-agnostic(PixiJS を読まない)。湖の主の制御(utils/lakeLordTick)と描画(pixiScene)が同じ関数を読む。
// ★湖の大きさは世界の固定値(横 LAKE_RADIUS_X・縦はその LAKE_ASPECT 倍)=端末で判定が変わらない。

/** 湖の楕円(中心と横の半径)。縦の半径は横 × LAKE_AREA_ASPECT。 */
export interface LakeEllipse { cx: number; cy: number; r: number }

/** 縦の半径 / 横の半径(utils/lakeRare の LAKE_ASPECT と同じ値。world が utils を読まないよう写しにせず、lakeRare がこれを読む)。 */
export const LAKE_AREA_ASPECT = 0.5;

/** 楕円の正規化距離(1=縁・1未満=中)。margin=縁から外へ足す幅(px・縦横とも同じ幅)。 */
export const lakeEllipseK = (lake: LakeEllipse, x: number, y: number, margin = 0): number => {
  const rx = Math.max(1, lake.r + margin), ry = Math.max(1, lake.r * LAKE_AREA_ASPECT + margin);
  const dx = (x - lake.cx) / rx, dy = (y - lake.cy) / ry;
  return dx * dx + dy * dy;
};

/**
 * 点から湖の縁までの距離(px・中なら0)。research/ROAMING_PRESENCE.md §1: 中心から点への向き θ の楕円の半径
 * rθ = 1 / √((cosθ/rx)² + (sinθ/ry)²) を引く=縦と横で同じ物差し(楕円の潰れで縦だけ近く/遠く測らない)。
 */
export const lakeEdgeDistance = (lake: LakeEllipse, x: number, y: number): number => {
  const rx = Math.max(1, lake.r), ry = Math.max(1, lake.r * LAKE_AREA_ASPECT);
  const dx = x - lake.cx, dy = y - lake.cy;
  const d = Math.hypot(dx, dy);
  if (d < 1e-9) return 0;
  const c = dx / d, s = dy / d;
  const rTheta = 1 / Math.sqrt((c / rx) ** 2 + (s / ry) ** 2);
  return Math.max(0, d - rTheta);
};

/** 点が湖の中か(margin=縁から外へ広げる幅・負なら内側へ狭める)。 */
export const lakeContains = (lake: LakeEllipse, x: number, y: number, margin = 0): boolean =>
  lakeEllipseK(lake, x, y, margin) <= 1;

/** 点を湖の中(縁から inset だけ内側の楕円)へ寄せる。中ならそのまま。中心から点への向きで縁へ縮める。 */
export const clampIntoLake = (lake: LakeEllipse, x: number, y: number, inset = 0): { x: number; y: number } => {
  const k = lakeEllipseK(lake, x, y, -inset);
  if (k <= 1) return { x, y };
  const s = 1 / Math.sqrt(k);
  return { x: lake.cx + (x - lake.cx) * s, y: lake.cy + (y - lake.cy) * s };
};

/**
 * 点 (x,y)(湖の中)から向き (ux,uy) へ進んで、縁から inset 内側の楕円にぶつかる点(突進の走りの終点)。
 * 点が外にある時は、まず中へ寄せてから進む。向きが 0 の時はその点。
 */
export const lakeRayExit = (lake: LakeEllipse, x: number, y: number, ux: number, uy: number, inset = 0): { x: number; y: number } => {
  const p = clampIntoLake(lake, x, y, inset);
  const l = Math.hypot(ux, uy);
  if (l < 1e-9) return p;
  const dx = ux / l, dy = uy / l;
  const rx = Math.max(1, lake.r - inset), ry = Math.max(1, lake.r * LAKE_AREA_ASPECT - inset);
  // ((px + t dx - cx)/rx)^2 + ((py + t dy - cy)/ry)^2 = 1 の正の解
  const ox = (p.x - lake.cx) / rx, oy = (p.y - lake.cy) / ry;
  const vx = dx / rx, vy = dy / ry;
  const a = vx * vx + vy * vy;
  const b = 2 * (ox * vx + oy * vy);
  const c = ox * ox + oy * oy - 1;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return p;
  const t = Math.max(0, (-b + Math.sqrt(disc)) / (2 * a));
  return { x: p.x + dx * t, y: p.y + dy * t };
};

// ---- 湖の外へ(社長指示2026-12-01「拾える物や敵も湖の中には湧かないようにして。敵は湖を怖がる」「ボスも湖には入れないでOK」) ----
/** 敵が足を止める所=見える水の縁からこれだけ外(足元の点で測る)。 */
export const LAKE_FEAR_MARGIN_PX = 14;
/** 湖が出た時に中に居た敵が、岸へ向かって押し出される速さの下限(px/s・その場に立っていても少しずつ岸へ)。 */
export const LAKE_FEAR_ESCAPE_PX_S = 70;
/** 拾える物を置く所=縁からこれだけ外。 */
export const LAKE_PICKUP_MARGIN_PX = 12;

/**
 * 点が湖(margin で外へ広げた楕円)の中なら、中心から点への向きで縁の外へ出した点。外ならそのまま。
 * 湧き・ドロップの置き場所(移動ではなく配置=寄せてよい)。中心ちょうどなら右の縁。
 */
export const pushOutOfLake = (lake: LakeEllipse, x: number, y: number, margin = 0): { x: number; y: number } => {
  const k = lakeEllipseK(lake, x, y, margin);
  if (k > 1) return { x, y };
  if (k < 1e-12) return { x: lake.cx + lake.r + margin + 0.5, y: lake.cy };
  const s = (1 / Math.sqrt(k)) * (1 + 1e-6) + 0.5 / Math.max(1, Math.hypot(x - lake.cx, y - lake.cy));
  return { x: lake.cx + (x - lake.cx) * s, y: lake.cy + (y - lake.cy) * s };
};

/**
 * 敵の足元の1フレームの動き(prev → next)を「湖を怖がる」動きに直す(純関数・壁のように押し返すのではなく縁で止まる)。
 * - 外 → 外: そのまま(湖を飛び越える瞬間移動も通す)。
 * - 外 → 中: 縁(margin の楕円)の上へ寄せる。進みたい向きの縁に沿う成分は残る=縁に沿って回り込む。湖の中心へ真っ直ぐ向かう敵は縁で足踏み。
 * - 中 → どこでも(湖が足元に湧いた・湧いた瞬間に中だった): 湖の中へ深く入る動きは止め、岸へ escapePx だけ押し出す(少しずつ岸へ上がる)。
 */
export const lakeFearStep = (
  lake: LakeEllipse, prevX: number, prevY: number, x: number, y: number, margin = LAKE_FEAR_MARGIN_PX, escapePx = 0,
): { x: number; y: number } => {
  const kn = lakeEllipseK(lake, x, y, margin);
  if (kn > 1) return { x, y };
  const kp = lakeEllipseK(lake, prevX, prevY, margin);
  if (kp > 1) return pushOutOfLake(lake, x, y, margin);
  // 中に居た: 深くは入らない(正規化距離は前より小さくしない)+岸へ escapePx。
  const dx = x - lake.cx, dy = y - lake.cy;
  const d = Math.hypot(dx, dy);
  if (d < 1e-9) return { x: x + escapePx, y };
  const s = Math.sqrt(Math.max(kn, kp) / Math.max(1e-12, kn));
  const ux = dx / d, uy = dy / d;
  const nx = lake.cx + dx * s + ux * escapePx, ny = lake.cy + dy * s + uy * escapePx;
  // 押し出しで縁を越えたら縁の上で止める(行き過ぎない)。
  return lakeEllipseK(lake, nx, ny, margin) > 1 ? pushOutOfLake(lake, x, y, margin) : { x: nx, y: ny };
};
