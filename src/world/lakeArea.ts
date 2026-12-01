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
