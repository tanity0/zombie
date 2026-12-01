// Stage-3 (廃都・正午) のランダム散布オブジェクト。社長提供のオブジェクトシートから抽出した
// 瓦礫/石柱/樽/荷車/バリケード/フェンス/消火栓…等を、木と同じく「世界座標の純粋関数」として
// 区画ごとに決定的散布する(エンティティとして保持しない=描画と当たり判定が必ず一致)。
//
// RENDERER-AGNOSTIC: PixiJS を import しない。描画は pixi 側が CITY_PROPS / cityPropsInRegion を
// 読んで Sprite を並べるだけ。当たり判定は store が cityPropRect / resolveCityPropCollision を使う。
// 当たり判定は「大きい物だけ」(社長指示)。decal(血痕/草/小石)は素通り。
import { isLakeCleared, pickLakeSunk } from './lakeClearing'; // ステージ4の湖に沈んだ置き物は欠番
import type { LakeEllipse } from './lakeArea';
import { Rect, footRect, resolveAabb } from './obstacles';
import { isObstacleDestroyed } from './destructibles';
import { isInPoiClearing, isClearOfHandPlaced } from './poiClearings';
import { treeFootprintsNear } from './trees';
import { propArtRect, propTexAspect } from './artRects';
import {
  CellMemo, MAX_REROLLS, MIN_COLLISION_GAP, bumpPropPlacementVersion, cachedCheck, footprintsConflict, resolveCellLayer, validFirsts,
  type Footprint, type Individual, type NeighborFirst,
} from './propPlacement';

export interface CityPropDef {
  tex: string;       // テクスチャ名(sprites/<tex>.png)
  displayH: number;  // 描画の基準高さ(world px・scale 1)。実スケール = displayH*scale / texHeight
  collide: boolean;  // 当たり判定あり(大きい物)
  decal: boolean;    // true=地面デカール(地面レイヤー・Y-sortなし・当たり無し)
  colW: number;      // 足元当たり矩形の幅(world px・collide時のみ)
  colH: number;      // 同 高さ(=奥行きの薄い帯。底辺が足元)
  weight: number;    // 散布の出やすさ
  // 個体ごとのランダム回転範囲(度)。散らばりの銃など「拾えるアイテム(横向き表示)と見分ける」用途
  // (社長指示2026-07-17)。指定時は cityPropsInRegion が決定的に回転角を振る。当たり判定なし前提
  // (decal/素通り)の見た目専用。未指定=回転なし(0)。
  rotateDeg?: [number, number];
}

// シートから抽出した素材(木 r0-c0/r0-c2 は tree システム側なので除外)。
export const CITY_PROPS: CityPropDef[] = [
  { tex: 'props/prop2-r0-c1', displayH: 50,  collide: false, decal: false, colW: 0,   colH: 0,  weight: 5 },  // 低木
  { tex: 'props/prop2-r0-c3', displayH: 198, collide: true,  decal: false, colW: 144, colH: 31, weight: 2 },  // 廃墟(角) 132*1.5 / 足元 横96*1.5 縦26*1.2
  { tex: 'props/prop2-r0-c4', displayH: 183, collide: true,  decal: false, colW: 180, colH: 31, weight: 2 },  // 廃墟(壁) 122*1.5 / 足元 横120*1.5 縦26*1.2
  { tex: 'props/prop2-r1-c0', displayH: 80,  collide: true,  decal: false, colW: 108, colH: 22, weight: 5 },  // 瓦礫(横長)
  { tex: 'props/prop2-r1-c1', displayH: 82,  collide: true,  decal: false, colW: 94,  colH: 22, weight: 5 },  // 瓦礫2
  { tex: 'props/prop2-r1-c2', displayH: 96,  collide: true,  decal: false, colW: 40,  colH: 20, weight: 4 },  // 石柱
  { tex: 'props/prop2-r1-c3', displayH: 96,  collide: true,  decal: false, colW: 26,  colH: 14, weight: 2 },  // 旗竿
  { tex: 'props/prop2-r1-c4', displayH: 86,  collide: true,  decal: false, colW: 26,  colH: 14, weight: 2 },  // 標識
  { tex: 'props/prop2-r1-c5', displayH: 60,  collide: true,  decal: false, colW: 34,  colH: 20, weight: 5 },  // 木樽
  { tex: 'props/prop2-r1-c6', displayH: 62,  collide: true,  decal: false, colW: 34,  colH: 20, weight: 5 },  // 金属ドラム
  { tex: 'props/prop2-r2-c0', displayH: 92,  collide: true,  decal: false, colW: 128, colH: 26, weight: 3 },  // 荷車
  { tex: 'props/prop2-r2-c1', displayH: 58,  collide: true,  decal: false, colW: 30,  colH: 18, weight: 3 },  // 車輪
  { tex: 'props/prop2-r2-c2', displayH: 82,  collide: true,  decal: false, colW: 94,  colH: 22, weight: 4 },  // 壊れた荷車
  { tex: 'props/prop2-r2-c3', displayH: 36,  collide: false, decal: true,  colW: 0,   colH: 0,  weight: 7 },  // 瓦礫(小・デカール)
  { tex: 'props/prop2-r2-c4', displayH: 92,  collide: true,  decal: false, colW: 118, colH: 24, weight: 3 },  // バリケード
  { tex: 'props/prop2-r2-c5', displayH: 92,  collide: true,  decal: false, colW: 130, colH: 18, weight: 3 },  // 木柵
  { tex: 'props/prop2-r3-c0', displayH: 82,  collide: true,  decal: false, colW: 70,  colH: 22, weight: 3 },  // ポンプ
  { tex: 'props/prop2-r3-c1', displayH: 98,  collide: true,  decal: false, colW: 24,  colH: 14, weight: 3 },  // 街灯
  { tex: 'props/prop2-r3-c2', displayH: 84,  collide: true,  decal: false, colW: 130, colH: 18, weight: 3 },  // 石の手すり
  { tex: 'props/prop2-r3-c3', displayH: 64,  collide: true,  decal: false, colW: 94,  colH: 22, weight: 4 },  // 土嚢
  { tex: 'props/prop2-r3-c4', displayH: 70,  collide: true,  decal: false, colW: 94,  colH: 22, weight: 3 },  // コンクリ防護壁
  { tex: 'props/prop2-r3-c5', displayH: 92,  collide: true,  decal: false, colW: 130, colH: 16, weight: 3 },  // 金網フェンス
  { tex: 'props/prop2-r4-c0', displayH: 58,  collide: true,  decal: false, colW: 26,  colH: 16, weight: 3 },  // 消火栓
  { tex: 'props/prop2-r4-c1', displayH: 56,  collide: true,  decal: false, colW: 38,  colH: 22, weight: 4 },  // 石ブロック
  { tex: 'props/prop2-r4-c2', displayH: 48,  collide: true,  decal: false, colW: 50,  colH: 20, weight: 4 },  // ブロック群
  { tex: 'props/prop2-r4-c3', displayH: 40,  collide: true,  decal: false, colW: 32,  colH: 18, weight: 4 },  // 小ブロック
  { tex: 'props/prop2-r4-c4', displayH: 34,  collide: true,  decal: false, colW: 30,  colH: 16, weight: 4 },  // 小ブロック2
  { tex: 'props/prop2-r4-c5', displayH: 26,  collide: false, decal: true,  colW: 0,   colH: 0,  weight: 7 },  // 小石(デカール)
  { tex: 'props/prop2-r4-c6', displayH: 22,  collide: false, decal: true,  colW: 0,   colH: 0,  weight: 7 },  // 小石2(デカール)
  { tex: 'props/prop2-r4-c7', displayH: 40,  collide: false, decal: true,  colW: 0,   colH: 0,  weight: 6 },  // 血痕(デカール)
  { tex: 'props/prop2-r4-c8', displayH: 42,  collide: false, decal: false, colW: 0,   colH: 0,  weight: 6 },  // 枯れ草(立ち・素通り)
];

// ステージ4(雪原)の散布オブジェクト(社長提供: 監視塔/廃バス/テント)。焚き火は torch 置き換えなので別管理。
export const SNOW_PROPS: CityPropDef[] = [
  { tex: 'props/stage4-tower', displayH: 150, collide: true, decal: false, colW: 54,  colH: 26, weight: 2 }, // 監視塔(高い)
  { tex: 'props/stage4-bus',   displayH: 96,  collide: true, decal: false, colW: 140, colH: 32, weight: 3 }, // 廃バス(横長)
  { tex: 'props/stage4-tent',  displayH: 86,  collide: true, decal: false, colW: 104, colH: 28, weight: 3 }, // テント
];

// farBackdropキー別の散布カタログ。'' / forest は散布なし(木システムが担当)。
// ステージ5(対変異体防衛本部)の散布オブジェクト(社長提供シート2026-07-16の2行目・3行目=
// 「木の代わりのオブジェクト(当たり判定有り)」)。ステージ5は木を出さない(trees.setTreesDisabled)ため、
// これらが唯一の散布障害物。displayH/当たり寸は叩き台(実機調整前提)。全て当たり判定あり(社長指示)。
export const STAGE5_PROPS: CityPropDef[] = [
  { tex: 'stage5-props/prop-r2-c1',  displayH: 64,  collide: true, decal: false, colW: 100, colH: 22, weight: 4 }, // 瓦礫の山(横長)
  { tex: 'stage5-props/prop-r2-c2',  displayH: 88,  collide: true, decal: false, colW: 88,  colH: 24, weight: 4 }, // 大岩塊
  { tex: 'stage5-props/prop-r2-c3',  displayH: 96,  collide: true, decal: false, colW: 40,  colH: 18, weight: 3 }, // 石柱
  { tex: 'stage5-props/prop-r2-c4',  displayH: 66,  collide: true, decal: false, colW: 44,  colH: 18, weight: 4 }, // 崩れた石柱
  { tex: 'stage5-props/prop-r2-c5',  displayH: 96,  collide: true, decal: false, colW: 48,  colH: 18, weight: 3 }, // 石アーチ(窓)
  { tex: 'stage5-props/prop-r2-c6',  displayH: 98,  collide: true, decal: false, colW: 78,  colH: 24, weight: 3 }, // 石壁ブロック
  { tex: 'stage5-props/prop-r2-c7',  displayH: 82,  collide: true, decal: false, colW: 66,  colH: 22, weight: 3 }, // 崩れ城壁
  { tex: 'stage5-props/prop-r2-c8',  displayH: 92,  collide: true, decal: false, colW: 26,  colH: 14, weight: 3 }, // 砲身柱(縦長)
  { tex: 'stage5-props/prop-r2-c9',  displayH: 84,  collide: true, decal: false, colW: 52,  colH: 20, weight: 3 }, // パイプ塔
  { tex: 'stage5-props/prop-r2-c10', displayH: 62,  collide: true, decal: false, colW: 70,  colH: 20, weight: 4 }, // 対戦車杭
  { tex: 'stage5-props/prop-r3-c1',  displayH: 84,  collide: true, decal: false, colW: 130, colH: 26, weight: 3 }, // 大砲
  { tex: 'stage5-props/prop-r3-c2',  displayH: 84,  collide: true, decal: false, colW: 100, colH: 24, weight: 3 }, // 壊れた臼砲
  { tex: 'stage5-props/prop-r3-c3',  displayH: 84,  collide: true, decal: false, colW: 140, colH: 26, weight: 2 }, // 荷車の残骸
  { tex: 'stage5-props/prop-r3-c4',  displayH: 56,  collide: true, decal: false, colW: 100, colH: 22, weight: 4 }, // 残骸の山
  { tex: 'stage5-props/prop-r3-c5',  displayH: 78,  collide: true, decal: false, colW: 100, colH: 22, weight: 3 }, // 血染めの防壁
  { tex: 'stage5-props/prop-r3-c6',  displayH: 82,  collide: true, decal: false, colW: 92,  colH: 24, weight: 3 }, // 機材ボックス
  { tex: 'stage5-props/prop-r3-c7',  displayH: 100, collide: true, decal: false, colW: 140, colH: 30, weight: 2 }, // 破れテント
  // ── 以下、戦場の散らばり物(社長指示2026-07-17「その他のオブジェクトも適切な大きさでばら撒く。
  //    当たり判定は無くていい(大きなものでなければ)。旗はいらない」)。
  //    寝かせ物(武器/防具/衣類/小物)=デカール(地面レイヤー・当たりなし)、
  //    立ち物(木箱/鉄条網/杭柵)=Y-sortビルボード・当たりなし。旗(r7-c1/c2)は除外。
  // 武器(r1)
  { tex: 'stage5-props/prop-r1-c1',  displayH: 32, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 , rotateDeg: [10, 150] }, // ライフル
  { tex: 'stage5-props/prop-r1-c2',  displayH: 30, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 , rotateDeg: [10, 150] }, // ライフル2
  { tex: 'stage5-props/prop-r1-c3',  displayH: 28, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 , rotateDeg: [10, 150] }, // 短機関銃
  { tex: 'stage5-props/prop-r1-c4',  displayH: 22, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 , rotateDeg: [10, 150] }, // 拳銃
  { tex: 'stage5-props/prop-r1-c5',  displayH: 22, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 , rotateDeg: [10, 150] }, // 散弾銃
  { tex: 'stage5-props/prop-r1-c6',  displayH: 20, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 , rotateDeg: [10, 150] }, // リボルバー
  { tex: 'stage5-props/prop-r1-c7',  displayH: 24, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 , rotateDeg: [10, 150] }, // 大型拳銃
  { tex: 'stage5-props/prop-r1-c8',  displayH: 16, collide: false, decal: true,  colW: 0, colH: 0, weight: 4, rotateDeg: [10, 150] }, // 血染めナイフ(社長指示2026-07-17「ナイフもお願い」)
  // 防具(r4)
  { tex: 'stage5-props/prop-r4-c1',  displayH: 26, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // ヘルメット
  { tex: 'stage5-props/prop-r4-c2',  displayH: 28, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // トゲ付き兜
  { tex: 'stage5-props/prop-r4-c3',  displayH: 24, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // ヘルメット2
  { tex: 'stage5-props/prop-r4-c4',  displayH: 24, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // ガスマスク
  { tex: 'stage5-props/prop-r4-c5',  displayH: 24, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // ガスマスク2
  { tex: 'stage5-props/prop-r4-c6',  displayH: 30, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 肩当て鎧
  { tex: 'stage5-props/prop-r4-c7',  displayH: 30, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 胸甲
  { tex: 'stage5-props/prop-r4-c8',  displayH: 30, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 翼章の甲板
  { tex: 'stage5-props/prop-r4-c9',  displayH: 26, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 装甲板
  { tex: 'stage5-props/prop-r4-c10', displayH: 28, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 装甲板2
  // 衣類・鞄(r5)
  { tex: 'stage5-props/prop-r5-c1',  displayH: 36, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 , rotateDeg: [0, 90] }, // コート
  { tex: 'stage5-props/prop-r5-c2',  displayH: 34, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 , rotateDeg: [0, 90] }, // 軍服
  { tex: 'stage5-props/prop-r5-c3',  displayH: 32, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 , rotateDeg: [0, 90] }, // ズボン
  { tex: 'stage5-props/prop-r5-c4',  displayH: 26, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // ブーツ
  { tex: 'stage5-props/prop-r5-c5',  displayH: 34, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // 背嚢
  { tex: 'stage5-props/prop-r5-c6',  displayH: 30, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // 鞄
  { tex: 'stage5-props/prop-r5-c7',  displayH: 28, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // 雑嚢
  { tex: 'stage5-props/prop-r5-c8',  displayH: 32, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // トランク
  // 木箱・弾薬(r6)。木箱は立ち物(Y-sort・当たりなし)、弾薬類は地面デカール。
  { tex: 'stage5-props/prop-r6-c1',  displayH: 36, collide: false, decal: false, colW: 0, colH: 0, weight: 4 }, // 木箱
  { tex: 'stage5-props/prop-r6-c2',  displayH: 36, collide: false, decal: false, colW: 0, colH: 0, weight: 4 }, // 木箱2
  { tex: 'stage5-props/prop-r6-c3',  displayH: 36, collide: false, decal: false, colW: 0, colH: 0, weight: 4 }, // 木箱3
  { tex: 'stage5-props/prop-r6-c4',  displayH: 30, collide: false, decal: false, colW: 0, colH: 0, weight: 4 }, // 小箱
  { tex: 'stage5-props/prop-r6-c5',  displayH: 36, collide: false, decal: false, colW: 0, colH: 0, weight: 2 }, // 赤木箱
  { tex: 'stage5-props/prop-r6-c6',  displayH: 36, collide: false, decal: false, colW: 0, colH: 0, weight: 4 }, // 弾薬箱(開)
  { tex: 'stage5-props/prop-r6-c7',  displayH: 14, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 弾倉
  { tex: 'stage5-props/prop-r6-c8',  displayH: 14, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 弾倉2
  { tex: 'stage5-props/prop-r6-c9',  displayH: 14, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 弾倉3
  { tex: 'stage5-props/prop-r6-c10', displayH: 10, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 弾丸
  { tex: 'stage5-props/prop-r6-c11', displayH: 10, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 弾丸2
  { tex: 'stage5-props/prop-r6-c12', displayH: 12, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 大口径弾
  { tex: 'stage5-props/prop-r6-c13', displayH: 16, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // 弾帯
  // 鉄条網・杭柵(r7・旗のr7-c1/c2は除外)。立ち物・当たりなし(社長指示: 大きくなければ判定不要)。
  { tex: 'stage5-props/prop-r7-c3',  displayH: 40, collide: false, decal: false, colW: 0, colH: 0, weight: 4 }, // 鉄条網コイル
  { tex: 'stage5-props/prop-r7-c4',  displayH: 48, collide: false, decal: false, colW: 0, colH: 0, weight: 4 }, // 木枠バリケード
  { tex: 'stage5-props/prop-r7-c5',  displayH: 46, collide: false, decal: false, colW: 0, colH: 0, weight: 4 }, // X字杭
  { tex: 'stage5-props/prop-r7-c6',  displayH: 40, collide: false, decal: false, colW: 0, colH: 0, weight: 4 }, // 尖杭
  { tex: 'stage5-props/prop-r7-c7',  displayH: 34, collide: false, decal: false, colW: 0, colH: 0, weight: 4 }, // 杭と骨の山
  // 小物(r8)
  { tex: 'stage5-props/prop-r8-c1',  displayH: 22, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 黒い本
  { tex: 'stage5-props/prop-r8-c2',  displayH: 18, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // ロザリオ
  { tex: 'stage5-props/prop-r8-c3',  displayH: 14, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 血の刃
  { tex: 'stage5-props/prop-r8-c4',  displayH: 16, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 短剣
  { tex: 'stage5-props/prop-r8-c5',  displayH: 16, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 軍刀
  // 地面の細かい遺留品(r9)
  { tex: 'stage5-props/prop-r9-c1',  displayH: 12, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // 薬莢
  { tex: 'stage5-props/prop-r9-c2',  displayH: 12, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 認識票プレート
  { tex: 'stage5-props/prop-r9-c3',  displayH: 14, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 歯車
  { tex: 'stage5-props/prop-r9-c4',  displayH: 12, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 鍵と部品
  { tex: 'stage5-props/prop-r9-c5',  displayH: 16, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // 頭蓋骨
  { tex: 'stage5-props/prop-r9-c6',  displayH: 14, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // 骨片
  { tex: 'stage5-props/prop-r9-c7',  displayH: 16, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 書類
  { tex: 'stage5-props/prop-r9-c8',  displayH: 16, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 書類2
  { tex: 'stage5-props/prop-r9-c9',  displayH: 22, collide: false, decal: true,  colW: 0, colH: 0, weight: 4 }, // 血染めの布
  { tex: 'stage5-props/prop-r9-c10', displayH: 12, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // マグカップ
  { tex: 'stage5-props/prop-r9-c11', displayH: 20, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 小弾薬箱
  { tex: 'stage5-props/prop-r9-c12', displayH: 12, collide: false, decal: true,  colW: 0, colH: 0, weight: 2 }, // 認識票
];

export const STAGE_PROPS: Record<string, CityPropDef[]> = {
  city: CITY_PROPS,
  snow: SNOW_PROPS,
  stage5: STAGE5_PROPS,
};
// 区画あたりの散布数 [min, 追加レンジ]。大きい物が多いステージは控えめに。
const STAGE_PROP_COUNT: Record<string, [number, number]> = {
  city: [3, 4], // 3〜6
  snow: [1, 2], // 1〜2(塔/バス/テントは大きいのでまばら)
  stage5: [12, 6], // 12〜18(社長指示2026-07-17「もっと散らばってる方が雰囲気出る」。散らばり物の
                   // weightも2倍化済み=障害物(判定あり)は約3個/区画でv1788の3〜7個より減、
                   // 判定なしの遺留品が約10〜15個/区画。デカール中心なので描画負荷は軽い)
};

const totalWeightFor = (defs: CityPropDef[]) => defs.reduce((s, d) => s + d.weight, 0);
const pickVariant = (defs: CityPropDef[], h: number): number => {
  let t = h * totalWeightFor(defs);
  for (let i = 0; i < defs.length; i++) { t -= defs[i].weight; if (t <= 0) return i; }
  return defs.length - 1;
};

// 1区画(セル)のサイズ。木(220)より広め=構造物がまばらに点在。
export const CITY_ZONE = 680;
// スタート地点(原点)付近は空ける安全半径。
export const CITY_SAFE_RADIUS = 240;

export interface CityProp {
  id: string;
  footX: number; // 足元(=Y-sortキー / 当たり矩形の中心X・底辺)
  footY: number;
  scale: number;
  variant: number; // 該当カタログ(STAGE_PROPS[farKey])のインデックス
  rotation: number; // 描画回転(rad)。def.rotateDeg 指定時のみ非0(見た目専用・判定に不使用)
}

const hash2 = (x: number, y: number): number => {
  const s = Math.sin(x * 91.73 + y * 47.31) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * ★散布オブジェクトを一切出さない一括ゲート(`trees.setTreesDisabled` /
 * `torches.setTorchesDisabled` / `mines.setMinesDisabled` / `forestDecor.setFlowersDisabled` と同じ流儀)。
 *
 * ★何のために要ったか(社長「はい」2026-09-25・v0.25.4640): ボスメーカーの部屋は
 * **「壁なし・障害物なし・ボス1体だけ」**(BOSS_MAKER.md §1-1)で、木・松明・地雷・花は既に消していた。
 * ところが**城ボスの部屋はそのボスのステージで立つ**ようになった(v0.25.4639)ので、
 * 森ではないステージの**散布オブジェクト(当たり判定あり)**が初めて部屋に入ってきた
 * ——瓦礫・大砲・廃バス・監視塔など。弾が引っかかる/ボスが避ける/方眼が読めない、で
 * 数字を詰める邪魔になる(木を消したのと同じ理由)。
 * ★原点から `CITY_SAFE_RADIUS`(240px)は元から空いているが、城ボスの技は 380px 伸びるので足りない。
 */
let cityPropsDisabled = false;
export const setCityPropsDisabled = (disabled: boolean): void => {
  if (cityPropsDisabled !== disabled) bumpPropPlacementVersion(); // 下の層(松明・花・水たまり)の避け方が変わる
  cityPropsDisabled = disabled;
};

/** 置物の絵の矩形(足元から上・回転つきは足元中心の外接矩形=research/PROP_OVERLAP.md §1)。 */
export const cityPropArtRect = (farKey: string, p: Pick<CityProp, 'footX' | 'footY' | 'scale' | 'variant' | 'rotation'>): Rect | null => {
  const def = STAGE_PROPS[farKey]?.[p.variant];
  if (!def) return null;
  const h = def.displayH * p.scale;
  return propArtRect(p.footX, p.footY, h * propTexAspect(def.tex), h, p.rotation);
};

type PropCand = CityProp & Footprint;

const propCellCount = (farKey: string, cx: number, cy: number): number => {
  const [cmin, cextra] = STAGE_PROP_COUNT[farKey] ?? [3, 4];
  return cmin + Math.floor(hash2(cx * 3.1 + 0.7, cy * 2.7 - 1.9) * (cextra + 1));
};

// 区画 (cx, cy) の k 番目の置物の個体。候補0 = 元の式の位置(=今までの位置)。候補1〜6 = 選び直し(同じ区画の中・種類と大きさは同じ)。
// 地面のデカール(decal)は対象外=候補は1番目だけで、他を避けず他からも避けられない(§2 監査A3)。
const propIndividual = (farKey: string, defs: CityPropDef[], cx: number, cy: number, k: number): Individual<PropCand> & { decal: boolean } => {
  const id = `cp-${cx}-${cy}-${k}`;
  const variant = pickVariant(defs, hash2(cx * 5.5 + k * 1.7, cy * 4.4 - k * 2.6));
  const scale = 0.85 + hash2(cx * 0.9 + k * 4.2, cy * 1.6 - k * 0.8) * 0.3; // 0.85〜1.15
  // 回転(rotateDeg指定の型のみ): 決定的に範囲内で振る(度→rad)。見た目専用。
  const rd = defs[variant]?.rotateDeg;
  const rotation = rd
    ? (rd[0] + hash2(cx * 6.3 - k * 2.9 + 1.1, cy * 3.8 + k * 5.7 - 7.7) * (rd[1] - rd[0])) * (Math.PI / 180)
    : 0;
  const decal = !!defs[variant]?.decal;
  const cands: (PropCand | null)[] = [];
  for (let r = 0; r <= (decal ? 0 : MAX_REROLLS); r++) {
    const o = r * 11.17;
    const footX = cx * CITY_ZONE + CITY_ZONE * (0.08 + 0.84 * hash2(cx * 1.3 + k * 7.1 + 2.2 + o, cy * 1.9 - k * 3.3 + 4.4 - o * 0.6));
    const footY = cy * CITY_ZONE + CITY_ZONE * (0.08 + 0.84 * hash2(cx * 2.7 - k * 5.5 + 9.9 - o * 1.4, cy * 1.1 + k * 2.2 - 6.6 + o));
    if (Math.hypot(footX, footY) < CITY_SAFE_RADIUS || isInPoiClearing(footX, footY)) { cands.push(null); continue; } // POIの前は空き地(社長指示2026-11-03)
    const p: CityProp = { id, footX, footY, scale, variant, rotation };
    cands.push({ ...p, art: cityPropArtRect(farKey, p)!, col: cityPropRect(farKey, p) });
  }
  return { cands, prio: hash2(cx * 8.3 + k * 2.9 + 0.3, cy * 5.9 - k * 1.3 + 2.2), tie: id, decal };
};

const propUpperOk = cachedCheck((c: PropCand): boolean => {
  if (!isClearOfHandPlaced(c.art)) return false;
  for (const t of treeFootprintsNear(c.art)) if (footprintsConflict(c, t)) return false; // 木は置物より上の層
  return true;
});

// 区画の個体(候補の列)もメモする=隣の区画からの参照と自分の区画の決めで同じ候補の物を使う(上の層の確かめを使い回す)。
const propIndMemo = new CellMemo<(Individual<PropCand> & { decal: boolean })[]>();
const propCellIndividuals = (farKey: string, cx: number, cy: number) =>
  propIndMemo.get(`${farKey}|${cx},${cy}`, () => {
    const defs = STAGE_PROPS[farKey];
    const n = propCellCount(farKey, cx, cy);
    const out: (Individual<PropCand> & { decal: boolean })[] = [];
    for (let k = 0; k < n; k++) out.push(propIndividual(farKey, defs, cx, cy, k));
    return out;
  });

const propFirstMemo = new CellMemo<NeighborFirst<PropCand>[]>();
const propFirsts = (farKey: string, cx: number, cy: number): NeighborFirst<PropCand>[] =>
  propFirstMemo.get(`${farKey}|${cx},${cy}`, () => validFirsts(propCellIndividuals(farKey, cx, cy).filter(i => !i.decal), propUpperOk));

// 区画の置物の最終位置(壊される前・デカール込み・番号順)。
const propCellMemo = new CellMemo<CityProp[]>();
const propCellFinal = (farKey: string, cx: number, cy: number): CityProp[] =>
  propCellMemo.get(`${farKey}|${cx},${cy}`, () => {
    const inds = propCellIndividuals(farKey, cx, cy);
    const neighbors: NeighborFirst<PropCand>[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        neighbors.push(...propFirsts(farKey, cx + dx, cy + dy));
      }
    }
    const standing = resolveCellLayer(inds.filter(i => !i.decal), neighbors, propUpperOk);
    const byId = new Map(standing.map(c => [c.id, c]));
    const out: CityProp[] = [];
    for (const ind of inds) {
      const c = ind.decal ? ind.cands[0] : byId.get(ind.cands.find(x => x)?.id ?? '');
      if (c) out.push({ id: c.id, footX: c.footX, footY: c.footY, scale: c.scale, variant: c.variant, rotation: c.rotation });
    }
    return out;
  });

/** 壊される前の置物(区画が範囲+1区画に入る物)。下の層が避ける相手はこちら。 */
export const cityPropsInRegionRaw = (
  farKey: string, minX: number, minY: number, maxX: number, maxY: number
): CityProp[] => {
  if (cityPropsDisabled) return [];
  const defs = STAGE_PROPS[farKey];
  if (!defs || defs.length === 0) return [];
  const out: CityProp[] = [];
  const cx0 = Math.floor(minX / CITY_ZONE) - 1, cx1 = Math.floor(maxX / CITY_ZONE) + 1;
  const cy0 = Math.floor(minY / CITY_ZONE) - 1, cy1 = Math.floor(maxY / CITY_ZONE) + 1;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const list = propCellFinal(farKey, cx, cy);
      for (let i = 0; i < list.length; i++) out.push(list[i]);
    }
  }
  return out;
};

// farKey の散布カタログを区画ごとに決定的散布。カタログ無し(forest等)は空。
// 裏ボスに破壊されたプロップは欠番(描画・当たり判定とも同時に消える)=メモから取り出した後で外す。
export const cityPropsInRegion = (
  farKey: string, minX: number, minY: number, maxX: number, maxY: number
): CityProp[] => {
  const all = cityPropsInRegionRaw(farKey, minX, minY, maxX, maxY);
  // ステージ4の湖に沈んだ置物(world/lakeClearing)も欠番(描画・当たり判定とも)。
  const gone = (p: CityProp) => isObstacleDestroyed(p.id) || isLakeCleared(p.footX, p.footY);
  return all.some(gone) ? all.filter(p => !gone(p)) : all;
};

/** 湖に沈む置物(壊される前)。湖が湧いた瞬間から沈み切るまで、描画が沈む絵を出すのに使う(当たりは無い)。 */
export const cityPropsSunkByLake = (farKey: string, lake: LakeEllipse): CityProp[] =>
  pickLakeSunk(cityPropsInRegionRaw(farKey, lake.cx - lake.r - 300, lake.cy - lake.r - 300, lake.cx + lake.r + 300, lake.cy + lake.r + 300), lake)
    .filter(p => !isObstacleDestroyed(p.id));

/**
 * 絵の矩形 art(と判定の隙間)に届き得る、立っている置物(デカールを除く・壊される前・形つき)。
 * 下の層(松明・花・水たまり)の「上の層を避ける」に使う。区画の±1を引くので足元のずれは含まれる。
 */
export const cityPropFootprintsNear = (farKey: string, art: Rect): (CityProp & Footprint)[] => {
  const defs = STAGE_PROPS[farKey];
  if (cityPropsDisabled || !defs) return [];
  const pad = 300 + MIN_COLLISION_GAP; // 置物の絵の最大(廃墟 約283×228)
  const out: (CityProp & Footprint)[] = [];
  for (const p of cityPropsInRegionRaw(farKey, art.x - pad, art.y - pad, art.x + art.width + pad, art.y + art.height + pad)) {
    if (defs[p.variant]?.decal) continue;
    const a = cityPropArtRect(farKey, p);
    if (a) out.push({ ...p, art: a, col: cityPropRect(farKey, p) });
  }
  return out;
};

// カタログ定義(描画側が tex/displayH/decal を参照)。
export const cityPropDef = (farKey: string, variant: number): CityPropDef | null =>
  STAGE_PROPS[farKey]?.[variant] ?? null;

// 当たり矩形(collide=true のみ)。底辺が足元=描画の足元と一致(obstacles 規約)。
export const cityPropRect = (farKey: string, p: CityProp): Rect | null => {
  const def = STAGE_PROPS[farKey]?.[p.variant];
  if (!def || !def.collide) return null;
  return footRect(p.footX, p.footY, def.colW * p.scale, def.colH * p.scale);
};

// 矩形を近傍の大きいプロップから押し出して補正後の左上を返す(木と同じ AABB 解決)。
export const resolveCityPropCollision = (farKey: string, rect: Rect): { x: number; y: number } => {
  if (!STAGE_PROPS[farKey]) return { x: rect.x, y: rect.y };
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const pad = CITY_ZONE;
  const walls: Rect[] = [];
  for (const p of cityPropsInRegion(farKey, cx - pad, cy - pad, cx + pad, cy + pad)) {
    const r = cityPropRect(farKey, p);
    if (r) walls.push(r);
  }
  return resolveAabb(rect, walls);
};
