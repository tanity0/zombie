// 敵は湖を怖がる(社長指示2026-12-01「拾える物や敵も湖の中には湧かないようにして。敵は湖を怖がる」・「ボスも湖には入れないでOK」)。
// 湖の主以外の全ての敵(雑魚・強個体・徘徊ボス・ステージボス・宿敵)の足元を、毎フレームの動きのあとに world/lakeArea.lakeFearStep で直す。
// 敵の動きの経路は型ごとに何十本もあるので、個別の経路ではなく「動いた後の位置」を1か所で見る(前のフレームの足元と比べる)。
//   突進・跳びかかりの着地・ワープの先が湖の中なら、その瞬間に縁の外(中心から見た向き)へ寄る。湖を飛び越える瞬間移動はそのまま。
// 純関数(React/PixiJS/store 非依存)。呼ぶのは useGameLoop(敵の更新の後)。
import { lakeFearStep, LAKE_FEAR_MARGIN_PX, LAKE_FEAR_ESCAPE_PX_S, type LakeEllipse } from '../world/lakeArea';

export interface LakeFearActor { id: string; type: string; x: number; y: number; width: number; height: number; health: number }

/** 湖を怖がらない敵(湖の主だけ)。 */
export const lakeFearExempt = (type: string): boolean => type === 'lake-lord';

/**
 * 敵の並びに「湖を怖がる」を掛ける。prev=前のフレームの足元(id→点・この関数が書き直す)。
 * 戻り値: 動かした敵の id → 新しい左上(動かした敵が無ければ空)。
 */
export const applyLakeFear = (
  enemies: readonly LakeFearActor[], lake: LakeEllipse | null, prev: Map<string, { x: number; y: number }>, dtS: number,
): Map<string, { x: number; y: number }> => {
  const out = new Map<string, { x: number; y: number }>();
  if (!lake) { prev.clear(); return out; }
  const seen = new Set<string>();
  const esc = LAKE_FEAR_ESCAPE_PX_S * Math.max(0, Math.min(0.1, dtS));
  for (const e of enemies) {
    if (lakeFearExempt(e.type) || !(e.health > 0)) continue;
    seen.add(e.id);
    const fx = e.x + e.width / 2, fy = e.y + e.height;
    const p = prev.get(e.id) ?? { x: fx, y: fy };
    const q = lakeFearStep(lake, p.x, p.y, fx, fy, LAKE_FEAR_MARGIN_PX, esc);
    if (Math.abs(q.x - fx) > 1e-6 || Math.abs(q.y - fy) > 1e-6) out.set(e.id, { x: q.x - e.width / 2, y: q.y - e.height });
    prev.set(e.id, q);
  }
  if (prev.size > seen.size) for (const id of [...prev.keys()]) if (!seen.has(id)) prev.delete(id);
  return out;
};
