// ステージ4の湖が湧いた所の置き物を沈める(社長指示2026-12-01「湖にはオブジェクトを置かないでください。沈めてください。」)。
//
// 方式は glenClearing と同じ「world 層のモジュール状態」: 湖が湧いた瞬間に湖の楕円と時刻をここへ入れる。
// treesInRegion / cityPropsInRegion / torchesInRegion / minesInRegion が、足元が楕円の中の物を欠番にする
// =**描画・当たり判定(壁)・湧き回避が同じ1点で同時に消える**(見えない壁を残さない)。後から区画を作り直しても湖の中には置かれない。
// 沈む見た目(下へずらしながら水面で切る・慣性つき)は描画が lakeSinkK で引く。消える物はその間だけ描画が足して描く
// (trees.treesSunkByLake / cityProps.cityPropsSunkByLake=当たりは湧いた瞬間に消えている)。
// そのランの間ずっと残す。resetGame が clearLakeClearing で消す(次のランで湖が出なければ普通に置かれる)。
//
// RENDERER-AGNOSTIC: PixiJS を import しない。木・置物の生成(trees.ts / cityProps.ts)はここを読む側=ここからは import しない。
import { lakeContains, lakeEllipseK, type LakeEllipse } from './lakeArea';

/** 1つの置き物が沈み切るまで(ms・gameTime)。 */
export const LAKE_SINK_MS = 500;
/** 湖の広がりに対して沈み始める時刻の割合: 湖の中心からの正規化距離 d(0..1)の物は d × これ × 広がる時間 で沈み始める。 */
export const LAKE_SINK_START_FRAC = 0.55;

/** 足元 (x,y) の置き物が、湖の楕円の中か(=沈める)。縁ぎりぎりの物も沈める(少しだけ外へ広げる)。 */
export const isInLake = (lake: LakeEllipse, x: number, y: number): boolean => lakeContains(lake, x, y, 4);

/** 楕円の中の置き物を選ぶ(純関数)。 */
export const pickLakeSunk = <T extends { footX: number; footY: number }>(items: readonly T[], lake: LakeEllipse): T[] =>
  items.filter(p => isInLake(lake, p.footX, p.footY));

/** その置き物が沈み始める時刻(湖が湧いてからの ms)。湖は中心から外へ広がるので、中心に近い物ほど早い。 */
export const lakeSinkStartMs = (lake: LakeEllipse, x: number, y: number, appearMs: number): number =>
  Math.sqrt(Math.max(0, Math.min(1, lakeEllipseK(lake, x, y)))) * LAKE_SINK_START_FRAC * appearMs;

/** 沈んだ割合(0=立っている・1=沈み切った)。加速→減速(慣性)。 */
export const lakeSinkK = (elapsedMs: number, startMs: number): number => {
  const t = Math.max(0, Math.min(1, (elapsedMs - startMs) / LAKE_SINK_MS));
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
};

// ---- モジュール状態(その出撃の湖) ----
let cleared: { lake: LakeEllipse; at: number } | null = null;
let dried = false;

/** 湖が湧いた(at=湧いた gameTime)。 */
export const setLakeClearing = (lake: LakeEllipse, at: number): void => { cleared = { lake: { cx: lake.cx, cy: lake.cy, r: lake.r }, at }; dried = false; };
/** 新しいランで消す。 */
export const clearLakeClearing = (): void => { cleared = null; dried = false; };
/** 今の湖(無ければ null)。 */
export const lakeClearingNow = (): { lake: LakeEllipse; at: number } | null => cleared;
/** 足元 (x,y) の物が湖に沈んで欠番か。 */
export const isLakeCleared = (x: number, y: number): boolean => cleared !== null && isInLake(cleared.lake, x, y);

// ---- 湖を怖がる・湖の中に湧かない(社長指示2026-12-01)。干上がり始めたら通常へ戻す ----
/** 干上がり始めた(湖の主が倒れて死体が沈み切った)。以後は敵の動き・湧き・ドロップが湖を見ない。 */
export const setLakeClearingDry = (): void => { dried = true; };
/** 敵が避ける・湧き/ドロップが除ける湖(出ていて、干上がる前)。無ければ null。 */
export const lakeFearNow = (): LakeEllipse | null => (cleared && !dried ? cleared.lake : null);
