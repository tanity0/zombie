/**
 * 水面の逆さの映り(pixi/weatherWet の drawSlot)の置き方。描画のみ・判定には無関係。
 *
 * 映りは本体の絵(同じテクスチャ)を足元で上下に返し、縦に squash 倍で潰して置く。足場は本体の画面上の箱
 * (getBounds の左右・下端)。絵が下を切った物(湖の主の水面の切り取り=frame が orig より短い・trim つき)の時、
 * 箱は**見えている所(trim)だけ**の大きさになる。旧い置き方は「箱の高さ ÷ コマ全体の高さ」で倍率を出し、
 * コマ全体の下端を足元に置いていたため、切った分だけ①映りが縮み ②切り口(水面)から下へ離れて描かれた。
 * ここでは見えている所の寸法で倍率を出し、見えている所の下端(=水面)を足元へ合わせる。
 * 切っていない絵(trim 無し=ほとんどの物)では旧い置き方と1pxも変わらない。
 *
 * 映りの Sprite の anchor は (0.5, 1)=コマ全体の下端の中央。
 */
export interface MirrorSrc {
  /** 本体の画面上の箱(映りを置く入れ物の座標): 横の中心・下端・幅・高さ。 */
  x: number; foot: number; w: number; h: number;
  /** 本体が左右反転しているか。 */
  flip: boolean;
  /** テクスチャのコマ全体(orig)の寸法。 */
  origW: number; origH: number;
  /** 見えている所(trim)。無ければコマ全体。 */
  trim?: { x: number; y: number; width: number; height: number } | null;
}

export interface MirrorPose { x: number; y: number; sx: number; sy: number }

export const mirrorBelowFoot = (a: MirrorSrc, squash: number): MirrorPose => {
  const ow = a.origW || 1, oh = a.origH || 1;
  const t = a.trim ?? { x: 0, y: 0, width: ow, height: oh };
  const tw = t.width || ow, th = t.height || oh;
  const kx = a.w / tw, ky = a.h / th; // 本体の画面上の倍率(見えている所の寸法から)
  const sx = kx * (a.flip ? -1 : 1);
  const sy = -ky * squash;
  // 見えている所の下端(コマの上から t.y+th)を足元へ: anchor(コマの下端)から見えている所の下端までの距離ぶん上へ。
  const y = a.foot - (oh - (t.y + th)) * ky * squash;
  // 見えている所の横の中心を箱の中心へ(anchor はコマ全体の中心)。反転していれば向きも返す。
  const dx = (t.x + tw / 2 - ow / 2) * kx * (a.flip ? -1 : 1);
  return { x: a.x - dx, y, sx, sy };
};
