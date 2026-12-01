// PixiJS texture provider for the world renderer.
//
// Reuses the EXACT same art the Canvas2D renderer uses: a single `atlas.png`
// (enemies, tree, atlas-backed pickups) plus a standalone `player.png`. Each
// atlas entry is a sub-Texture carved out with an explicit source frame, so
// swapping in real sprites later is just a matter of editing the frames (or
// pointing a name at its own PNG).
//
// Nearest-neighbour scaling keeps the pixel art crisp at any zoom, matching
// the Canvas2D path's `imageSmoothingEnabled = false`.

import { PLAYER_HEAD_ANCHORS } from '../data/playerHeadAnchors'; // アバターが付く頭の位置の台帳(社長「今後も流用するので覚えておいて」2026-10-26)
import { Assets, Rectangle, Texture } from 'pixi.js';
import { ALL_VARIANT_TEXTURES, ENEMY_VARIANT_SETS } from '../utils/enemyVariant';
import { allEnemySheets, sheetDeferred, sheetStageGroup } from '../utils/enemySheets';
import { LAB_PROP_SPRITES, LAB_ZOMBIE_IDLE_SPRITES, LAB_ZOMBIE_IDLE_SIZE, LAB_ZOMBIE_ASPECT_KEYS } from '../utils/labActorArt';
import { ATLAS_PX2_OVERRIDES } from '../utils/atlasPxOverrides';
import { ATLAS_RECTS } from '../utils/spriteAtlas';
import { spritePath } from '../utils/spriteLoader';
import { STAGE_FRAMES, stageFrameGroupKey, stageFrameSprites } from '../data/stageFrames';
import { loadProgressBegin, loadProgressDone } from '../utils/loadProgress';
import { STAGE_PROPS } from '../world/cityProps';
import { setEnemyArtAspect } from './renderSpec';
import { SCARECROW_FRAMES, SCARECROW_SHEET } from '../utils/scarecrow';
import { BOUNTY_ART_GROUPS, enemyArtWarmPlan } from '../utils/enemyArtWarm'; // 賞金首の絵の先読みと、立ち絵→シートの順

/** グレン第二形態のパーツのアニメのコマ数(砲身・中間の箱。社長支給2026-09-26)。 */
export const GLEN_PART_ANIM_FRAMES = 16;
/** グレン第二形態の本体のアニメのコマ数と1コマの寸法(社長支給2026-09-27「第二形態の本体」)。 */
export const GLEN2_BODY_ANIM_FRAMES = 7;
const GLEN2_BODY_FRAME_W = 268;
const GLEN2_BODY_FRAME_H = 195;

// ★素材ごとの読み込み省略(v0.25.4349・社長報告「落ちるとトップに戻る」の切り分け用)。
// `?mhit=0` / `?skfx=0` は「出さない」だけでなく「**読まない**」にする=メモリが実際に減り、
// 端末が落ちる原因がこの素材かどうかを社長の端末で試せるようになる。
const FX_SKIP_MELEE_HIT = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mhit') === '0';
const FX_SKIP_SKILL_BURST = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('skfx') === '0';

const textures = new Map<string, Texture>();

/**
 * ★起動時に読まない素材(v0.25.4353・社長承認2026-09-16「やってみよ」)。
 *
 * 実測: タイトル画面の時点で **308MB / 576枚**を抱えていた(2Dゲームの相場は常駐50〜150MB、
 * iOS Safari がタブを落とすのは概ね200〜400MB)。**中身は特定ステージ/特定ボスの絵が大半**で、
 * どのステージで遊んでも全部常駐していた。ここに挙げた分は**起動では読まない**。
 *
 * 読まれる契機は2つ:
 *   ①**出撃時にステージぶんだけ先読み**(`loadSpriteGroups`。背景で既に実績のある形=
 *     `stageTextures.ts` の STAGE_TEXTURE_GROUPS と同じ考え方)。
 *   ②**描こうとした瞬間**に背景で読む(`getTexture` の網)。①の割り当てを間違えても
 *     「一拍遅れて出る」で止まり、**永久に出ない**にはならない。
 *
 * ★ここへ足してよいのは「**常に画面に居るわけではない**素材」だけ。プレイヤー・雑魚ゾンビ・
 * 汎用エフェクトのように**いつでも出うるもの**は入れない(毎回の遅延読みが増えるだけで損)。
 */
/**
 * ★★**敵のアニメーションシートを「起動時」と「必要になってから」へ割る**(社長指示2026-09-24「乗せて」)。
 * **1本の並びを2つに割る**ので、**どちらにも入らない/両方に入る**が起き得ない。
 * どちらへ行くかの決定と理由は `utils/enemySheets.ts` の `SHEET_RESIDENCY`(テストが穴を塞いでいる)。
 */
const ENEMY_SHEETS = allEnemySheets();
const EAGER_ENEMY_SHEETS = ENEMY_SHEETS.filter(s => !sheetDeferred(s.idle));
const DEFERRED_ENEMY_SHEETS = ENEMY_SHEETS.filter(s => sheetDeferred(s.idle));
/** 立ち絵 → その個体の遅延シート全部(`warmEnemySheets` が引く)。 */
const DEFERRED_SHEETS_BY_IDLE_INIT: [string, string[]][] = [...new Set(DEFERRED_ENEMY_SHEETS.map(s => s.idle))]
  .map(idle => [idle, DEFERRED_ENEMY_SHEETS.filter(s => s.idle === idle).map(s => s.sheet)]);

/** 拳鬼の絵の名前(15枚・`public/sprites/kenki-*.png`)。並び: 待機・構え・振り・歩き0〜5・走り0〜5。 */
/** 雨上がりの絵(`public/sprites/weather/*.png`・48枚)。水たまり10種(+水面だけの対+月明りの縁)・小物6(+月明り)・波紋3コマ×2。 */
export const WEATHER_WET_SPRITES: readonly string[] = [
  ...['r1', 'r2', 'r3', 'r4', 'r5', 'long1', 'long2', 'long3', 'cluster1', 'cluster2']
    .flatMap(k => [`weather/puddle-${k}`, `weather/puddle-${k}-water`, `weather/puddle-${k}-moon`]),
  ...['stone', 'log', 'grass', 'leaf', 'twig', 'branch'].flatMap(k => [`weather/debris-${k}`, `weather/debris-${k}-moon`]),
  ...[0, 1, 2].flatMap(i => [`weather/ripple-water-${i}`, `weather/ripple-ground-${i}`]),
];

export const KENKI_SPRITES: readonly string[] = [
  'kenki-idle', 'kenki-melee-ready', 'kenki-melee-swing',
  ...Array.from({ length: 6 }, (_, i) => `kenki-walk-${i}`),
  ...Array.from({ length: 6 }, (_, i) => `kenki-run-${i}`),
];

const DEFERRED_SPRITE_GROUPS: Record<string, { name: string; scaleMode?: 'linear' | 'nearest' }[]> = {
  // 研究所ステージ(theme='lab')の床。
  // ★`scaleMode` は起動マニフェストの記述と**1文字も違えない**(違えると見た目が変わる。
  //   未指定だったものは未指定のまま=Pixiの既定に委ねる)。
  lab: [
    { name: 'lab-floor/lab-floor-stage2', scaleMode: 'nearest' },  // 1000x1000 = 3.8MB(出撃側でも読む=二重には積まれない)
    // ステージ2の這う塊(world/labCrawler.ts・ステージ2にしか出ない)。歩き12コマ/攻撃16コマ。
    { name: 'lab/lab-crawler-walk', scaleMode: 'nearest' },        // 4800x130 = 2.5MB
    { name: 'lab/lab-crawler-attack', scaleMode: 'nearest' },      // 6688x130 = 3.5MB
  ],
  /**
   * ★研究所の旧素材(予備・計 約24MB)。**所属は付けない=出撃では読まない**(社長指示2026-11-24「見えない処理は当然無くして」)。
   * 研究所では出撃側の差し替え(stage2-lab-far.jpg / stage2-front.png / lab-floor-stage2)が先に使われ、
   * 地平帯(森1)は研究所では出さないので、この4枚は**一度も描かれないのに 約24MB 読んでいた**。
   * 網(`getTexture`)には残す=差し替えの読み込みに失敗した時だけ、従来どおりこの絵へ落ちる(pixiScene.labSpareTex)。
   * 屋内(indoorMode)の床の予備(lab-floor-ground)も網のまま。
   */
  labSpare: [
    { name: 'lab/lab-far-backdrop' },                              // 1672x941 = 6.0MB
    { name: 'lab/lab-horizon-band' },                              // 1536x1024 = 6.0MB
    { name: 'lab/lab-front-band' },                                // 2172x724 = 6.0MB
    { name: 'lab-floor/lab-floor-ground', scaleMode: 'nearest' },  // 1254x1254 = 6.0MB
  ],
  /**
   * ★研究所(ステージ2)にしか出ない敵と障害物(コード監査2026-10-23 M-5・社長承認)。計 約11MB。
   * 旧: 起動マニフェストにあり**全ステージで常駐**していた。研究所ゾンビは休眠したまま最初から画面に居る=
   * 網任せにはできないので、ステージ2の出撃時に**ローディング画面が明ける前に読み終える**(PixiStage が待つ)。
   * `scaleMode` は旧マニフェストの記述どおり(全部 nearest)。縦横比(当たり判定の帯)は `labActorArt` の寸法表から
   * 起動時に入れる=読み込みの有無で判定は変わらない。
   */
  labActors: [
    ...LAB_PROP_SPRITES.map(name => ({ name, scaleMode: 'nearest' as const })),          // 12枚 計4.6MB
    ...LAB_ZOMBIE_IDLE_SPRITES.map(name => ({ name, scaleMode: 'nearest' as const })),   // 立ち絵4枚 計0.3MB
    // 研究所ゾンビの歩き/攻撃/跳び(SHEET_RESIDENCY='lab')。計 約6.6MB。
    ...ENEMY_SHEETS.filter(s => sheetStageGroup(s.idle) === 'labActors').map(s => ({ name: s.sheet, scaleMode: 'nearest' as const })),
  ],
  /**
   * 隠しPOIの絵30枚(research/HIDDEN_POI.md §8・各 約205×170 = 0.14MB・計 約4MB)。**所属は付けない=網だけで拾う**。
   * 深層域の奥にしか無く、地図にも出ない=起動時に常駐させる理由が無い。初めて画面に入った時に取りに行く(数フレームで届く)。
   */
  secretPoi: Array.from({ length: 30 }, (_, i) => ({ name: `secret-poi/secret-poi-${String(i + 1).padStart(2, '0')}`, scaleMode: 'nearest' as const })),
  // 訓練(洞窟)ステージの鍾乳石帯。2508x627 = 6.0MB。
  tutorial: [
    { name: 'tutorial-ceiling-band' },
  ],
  /**
   * 城ボスの立ち絵(ステージごとに1体・約16MB)。**先読みの所属は付けていない**=網だけで拾う。
   * 理由: 城ボスは**カットインを挟んで登場する**ので、一拍で届けば絵として間に合う。
   * 所属表を増やすほど間違いの余地が増えるので、**間に合うものは網に任せる**方を採った。
   */
  castle: [
    { name: 'castle-s1', scaleMode: 'nearest' }, // 1020x1024 = 4.0MB
    { name: 'castle-s3', scaleMode: 'nearest' }, // 1020x1024 = 4.0MB
    { name: 'castle-s4', scaleMode: 'nearest' }, // 1060x1024 = 4.1MB
    { name: 'castle-s5', scaleMode: 'nearest' }, // 960x1024 = 3.8MB
  ],
  /**
   * 固有名ボスの立ち絵(第2弾・v0.25.4354)。**所属は付けない=網だけで拾う**(城ボスと同じ理由)。
   *
   * ★間に合う根拠: 固有名ボスは**出現アテンション(カメラが寄って止まる)+カットイン**を挟んで登場し、
   * その間ずっと本体は画面に居る=`getTexture` の網が**その瞬間から取りに行く**。
   * 尺は寄り360ms+ホールド950ms+カットイン1100ms=**2.4秒以上**あるので、読み終わる。
   * ★ここに入れてよいのは**カットインを持つ固有名ボスだけ**。ハンター・パンプキン・ゾンビのような
   * 「前触れなくその辺に居る」敵は**入れない**(予告が無い=網の猶予も無い)。
   * `scaleMode` は起動マニフェストの記述と1文字も違えないこと(phill-wings だけ linear)。
   */
  bosses: [
    { name: 'thor', scaleMode: 'nearest' },            // 1024x960 = 3.8MB
    { name: 'mimir', scaleMode: 'nearest' },           // 804x1024 = 3.1MB
    { name: 'jormungand', scaleMode: 'nearest' },      // 1024x508 = 2.0MB
    { name: 'skadi', scaleMode: 'nearest' },           // 824x888 = 2.8MB
    { name: 'skadi-ice-block', scaleMode: 'nearest' }, // 836x1139 = 3.6MB
    { name: 'skadi-ice-blade', scaleMode: 'nearest' }, // 623x1206 = 2.9MB
    { name: 'phill', scaleMode: 'nearest' },           // 768x1024 = 3.0MB
    { name: 'phill-wings', scaleMode: 'linear' },      // 804x1024 = 3.1MB ★linear
    { name: 'idol', scaleMode: 'nearest' },            // 760x1024 = 3.0MB
    { name: 'rafi', scaleMode: 'nearest' },            // 664x800 = 2.0MB
    { name: 'miguel', scaleMode: 'nearest' },          // 536x800 = 1.6MB
    { name: 'bounty-maiko', scaleMode: 'nearest' },    // 660x800 = 2.0MB
    { name: 'bounty-ranged', scaleMode: 'nearest' },   // 592x800 = 1.8MB
    { name: 'mutant-hero', scaleMode: 'nearest' },     // 180x202 = 0.15MB(英雄(変異)の立ち絵=駆け足の0コマ目)
    { name: 'mutant-hero-fog', scaleMode: 'linear' },  // 912x22 = 0.08MB(足元の黒い霧。ぼかしの絵を約5倍へ拡大=線形補間)
    { name: 'mutant-hero-weapon', scaleMode: 'nearest' }, // 211x32 = 0.03MB(英雄のサーベル・社長支給のドット版)
    { name: 'mutant-liberty', scaleMode: 'nearest' },  // 150x202 = 0.12MB(解放軍群(変異)の旗手の立ち絵=歩きの1コマ目)
    { name: 'mutant-liberty-weapon', scaleMode: 'nearest' }, // 70x86 = 0.02MB(旗手の旗・社長支給のドット絵)
    { name: 'mutant-astro', scaleMode: 'nearest' },    // 156x182 = 0.11MB(宇宙飛行群(変異)の立ち絵=浮遊シートの0コマ目を切り出し)
    { name: 'mutant-wraith', scaleMode: 'nearest' },   // 96x152 = 0.06MB(亡霊(変異体)の立ち絵=浮遊シートの0コマ目を切り出し)
    { name: 'lake-lord', scaleMode: 'nearest' },       // 162x152 = 0.10MB(湖の主の立ち絵=シートのコマ1を切り出し・research/LAKE_LORD.md)
  ],
  /**
   * 宇宙飛行群(変異)の浮遊(11コマ・1716x182=1.25MB)と投げ(13コマ・1898x182=1.38MB)。research/ASTRONAUT_HORDE.md。
   * ステージ1・3・4・5の遠くを彷徨う個体で、姿が見えてからカットイン=遅延組。**所属は付けない=網だけで拾う**
   * 姿が見えた時点で描画(`pixiScene.astroTexture`)が投げのシートと投げる物の絵も引く=最初の投げで絵が欠けない。
   * 外れても立ち絵(投げる物は仮の図形)へ落ちる。
   */
  astro: [
    { name: 'mutant-astro-hover', scaleMode: 'nearest' },
    { name: 'mutant-astro-throw', scaleMode: 'nearest' },
    // 投げる物(社長支給2026-10-29・66×66×12=左からミサイル/花束/国旗/隕石/残骸8種)。届くまでは仮の図形で描く。
    { name: 'fx/astro-throws', scaleMode: 'nearest' },
    // 飛んでいる国旗(社長支給2026-10-29・48×90・穂先が左下=絵の下端左・竿を長くした絵)。刺さった後は astro-throws の旗。
    { name: 'fx/astro-flag-fly', scaleMode: 'nearest' },
  ],
  /**
   * 亡霊(変異体)の浮遊(16コマ・1536x152=0.93MB)と叫び(16コマ・1216x135=0.66MB)。research/WRAITH_MUTANT.md。
   * 宇宙飛行群と同じく遠くを彷徨う個体=遅延組・網だけで拾う。姿が見えた時点で描画(`pixiScene.wraithTexture`)が叫びのシートも引く。
   */
  /**
   * 湖の主(research/LAKE_LORD.md)の立ち絵+技のシート(16コマ・2592x152=1.57MB)。ステージ4の湖のレアボス=湖が出てから浮上するまで
   * 姿を見せない(前触れのある出現)=遅延組・網だけで拾う。湖が出た時点で描画(pixiScene.lakeLordTexture)が引く。外れても立ち絵へ落ちる。
   */
  lake: [
    { name: 'lake-lord-sheet', scaleMode: 'nearest' },
    // 触手(社長支給2026-12-01・1570x130=0.82MB・10コマ×157)。潜っている間だけ水面から出る。
    { name: 'lake-lord-tentacle', scaleMode: 'nearest' },
    // 水の下を泳ぐ本体(社長支給2026-12-01・1530x130=0.80MB・10コマ×153)。潜っている間ずっと薄く描く。
    { name: 'lake-lord-swim', scaleMode: 'nearest' },
    // 湖の主の水しぶき(社長支給2026-12-01・高さ66・横1列。合わせて約1.7MB): 浮上・突き上げ(16コマ×70)/泳ぐ・突進の波(16コマ×157・左向き)/
    // 潜る(16コマ×75)/水上で止まっている間の足元の波紋(15コマ×117)。拡大はドットのまま(nearest)。
    { name: 'fx/lake-splash-rise', scaleMode: 'nearest' },
    { name: 'fx/lake-splash-swim', scaleMode: 'nearest' },
    { name: 'fx/lake-splash-dive', scaleMode: 'nearest' },
    { name: 'fx/lake-splash-ripple', scaleMode: 'nearest' },
  ],
  wraith: [
    { name: 'mutant-wraith-float', scaleMode: 'nearest' },
    { name: 'mutant-wraith-scream', scaleMode: 'nearest' },
    // 指差し(社長支給2026-10-29・8コマ×75=600x152=0.36MB)。指差し・呪いの2つの技が同じ絵を使う。§11。
    { name: 'mutant-wraith-point', scaleMode: 'nearest' },
    // 近づくと地面から生えてくる墓石と花(社長支給2026-10-29・392x66=0.10MB・8コマ×49)。§9。
    { name: 'props/wraith-growths', scaleMode: 'nearest' },
  ],
  /**
   * 拳鬼(固有の幻影・research/BRAWLER_PHANTOM.md)の絵(社長支給2026-11-10・65×80×15枚=計 約0.3MB)。
   * 待機・構え・振り・歩き6・走り6。本編は徘徊の枠(ステージ1・3・4・5)で**遠くの POI に出て歩いてくる**=宇宙飛行群・亡霊と
   * 同じ遅延組・**所属は付けない=網だけで拾う**。描画(`pixiScene.kenkiTexture`)が初めて描く時に15枚まとめて取りに行く。
   * 外れても今の幻影の絵(クラスの立ち絵)へ落ちる=消えない。
   */
  kenki: KENKI_SPRITES.map(name => ({ name, scaleMode: 'nearest' as const })),
  /**
   * 案山子(変異体対策室の「練習」枠だけ・utils/scarecrow.ts)の絵(社長支給2026-11-19・150×66=0.04MB・50×66×3コマ)。
   * 対策室の外では湧かない=起動時に常駐させる理由が無い。**所属は付けない=網だけで拾う**(初めて描く時に取りに行く)。
   * 読み終えたら `DEFERRED_FRAME_SHEETS` で枠を切って `scarecrow-0..2` として登録する(同じ source を共有=追加メモリなし)。
   */
  practice: [{ name: SCARECROW_SHEET, scaleMode: 'nearest' }],
  /**
   * ステージの天候「雨上がり」(research/WEATHER_WET.md・社長支給2026-11-20の帯2本から切り出し・計 約0.03MB)。
   * ステージ1を雨の天候(store の stageWeather)で出撃した時だけ `sortieSpriteGroups` が先読みする。描画(pixi/weatherWet.ts)は
   * `getTexture` で引くので、届く前は水たまりを出さないだけ(網で拾う)。ドット絵=nearest。
   */
  weatherWet: WEATHER_WET_SPRITES.map(name => ({ name, scaleMode: 'nearest' as const })),
  /**
   * ★ボス級の**アニメーションシート**(社長指示2026-09-24「乗せて」)。**所属は付けない=網だけで拾う**
   * (立ち絵の `castle`/`bosses` と同じ理由)。**さらにシートは外れても立ち絵へ落ちる**ので、
   * 立ち絵より失敗が軽い。中身は `SHEET_RESIDENCY` が決める(ここに手で名前を書かない)。
   */
  enemySheets: DEFERRED_ENEMY_SHEETS.filter(s => !sheetStageGroup(s.idle)).map(s => ({ name: s.sheet, scaleMode: 'nearest' as const })),
  /**
   * 横長画面の左右の枠(research/STAGE_FRAMES.md・data/stageFrames.ts)。ステージごとに1組(`frames:<stageId>`)。
   * 横長でそのステージへ出撃した時だけ `sortieSpriteGroups` が先読みする。描画(pixi/stageFrameLayer.ts)は
   * `getTexture` で引く=届く前は出さないだけ。ドット絵=nearest(拡大してからぼかしを焼く)。
   */
  ...Object.fromEntries(Object.keys(STAGE_FRAMES).map(id => [
    stageFrameGroupKey(id), stageFrameSprites(id).map(name => ({ name, scaleMode: 'nearest' as const })),
  ])),
  /**
   * そのステージの賞金首の立ち絵+歩き・攻撃のシート(`bounty:<型>`・utils/enemyArtWarm)。型はステージで決まっている
   * (BOUNTY_TYPE_BY_STAGE)ので、出撃時に `sortieSpriteGroups` が先読みする。中身は上の `bosses`/`enemySheets` と同じ名前
   * (二重には積まれない=同じ名前は1回しか読まない)。どうせ出現の瞬間に全部読む絵を、出撃時へ前倒しするだけ。
   */
  ...Object.fromEntries(Object.entries(BOUNTY_ART_GROUPS).map(([k, names]) => [
    k, names.map(name => ({ name, scaleMode: 'nearest' as const })),
  ])),
};

/** 遅延組の索引(名前→scaleMode)。`getTexture` の網と `loadSpriteGroups` が引く。 */
const DEFERRED_SPRITE_INDEX = new Map<string, 'linear' | 'nearest' | undefined>(
  Object.values(DEFERRED_SPRITE_GROUPS).flat().map(e => [e.name, e.scaleMode] as const),
);
const DEFERRED_SPRITE_SET = new Set<string>(DEFERRED_SPRITE_INDEX.keys());
/** 遅延組のうち、横並びの等幅コマを持つ絵(名前 → コマ数)。読み終えた時に `${name}-${i}` を切って登録する(松明・護衛の歩きと同じ作法)。 */
const DEFERRED_FRAME_SHEETS: Readonly<Record<string, number>> = { [SCARECROW_SHEET]: SCARECROW_FRAMES };
/** 同じ素材を二重に取りに行かないための門(網は毎フレーム叩かれる)。 */
const deferredInFlight = new Map<string, Promise<void>>();

/**
 * ★**その立ち絵が持つ遅延シートを、初めて描く時に全部取りに行く**(品質監査2026-09-24 の指摘)。
 *
 * ★なぜ要るか: 網(`getTexture`)は「**最初に見える瞬間**」ではなく「**最初に使う瞬間**」に発火する。
 * 歩きはカットイン中に取りに行けるが、**跳び/薙ぎ/攻撃のシートは「最初にその技へ入った瞬間」まで
 * 1度も引かれない**(`enemyJumpTexture` などは相の中でしか `sheetSlices` を呼ばない)。
 * ⇒ **最初の1発だけ溜めのコマが欠ける**。姿が見えた時点でまとめて取りに行けば、技までの間に届く。
 * ★**立ち絵が出ている個体にしか呼ばれない**(描画の入口)ので、出ないボスの絵は1枚も読まない。
 */
const DEFERRED_SHEETS_BY_IDLE = new Map<string, string[]>(DEFERRED_SHEETS_BY_IDLE_INIT);
const warmedSheetIdles = new Set<string>();
/**
 * ★その個体の絵を全部取りに行く窓口(1か所)。**立ち絵を先に、シートは立ち絵が届いてから**(utils/enemyArtWarm.enemyArtWarmPlan)。
 * 社長報告(ステージ1の2周目・賞金首の出現アテンションで魔法陣しか映らない): 立ち絵とシートを同時に取りに行くと、
 * 細い回線では立ち絵が帯域を分け合って寄りに間に合わない。立ち絵が起動時に読んである個体(雑魚・強個体)は
 * 待たずにシートへ進む(今と同じ)。同じ立ち絵は1回だけ。
 */
export const warmEnemyArt = (idleTexName: string): void => {
  if (warmedSheetIdles.has(idleTexName)) return;
  warmedSheetIdles.add(idleTexName);
  const plan = enemyArtWarmPlan(idleTexName);
  const firsts = plan.first.filter(n => !textures.has(n) && DEFERRED_SPRITE_SET.has(n)).map(n => requestDeferredSprite(n));
  const sheets = plan.then; // = DEFERRED_SHEETS_BY_IDLE と同じ割り方(sheetDeferred)・テストは utils/enemyArtWarm.test.ts
  const goSheets = () => { for (const n of sheets) if (!textures.has(n)) void requestDeferredSprite(n); };
  if (firsts.length === 0) goSheets();
  else void Promise.all(firsts).then(goSheets);
};
/** 旧名(召喚の絵など)。中身は `warmEnemyArt` と同じ。 */
export const warmEnemySheets = warmEnemyArt;

/**
 * ★出てくる前に読み込み、GPUへの転送まで済ませる(社長「はい」2026-11-02・城ボスの出現の直前に一瞬止まる件)。
 * `warmEnemySheets` は読み込み(デコード)だけで、GPUへの転送は「初めて描く瞬間」に本体の処理の中で起きる=
 * 数MBのシートだとスマホでそこが一瞬止まる。出現の少し前に読み込み+転送(upload)を先に済ませておく。
 * 立ち絵そのもの(起動時に読む物もある)も転送する。同じ立ち絵は1回だけ。
 */
const gpuWarmedIdles = new Set<string>();
export const prewarmEnemySheetsGpu = (idleTexName: string, upload: (t: Texture) => void): void => {
  if (gpuWarmedIdles.has(idleTexName)) return;
  gpuWarmedIdles.add(idleTexName);
  warmEnemySheets(idleTexName);
  const idle = textures.get(idleTexName);
  if (idle) upload(idle);
  for (const n of DEFERRED_SHEETS_BY_IDLE.get(idleTexName) ?? []) {
    void requestDeferredSprite(n).then(() => { const tex = textures.get(n); if (tex) upload(tex); });
  }
};

const requestDeferredSprite = (name: string): Promise<void> => {
  const hit = deferredInFlight.get(name);
  if (hit) return hit;
  const scaleMode = DEFERRED_SPRITE_INDEX.get(name);
  const pr = (async () => {
    try {
      const tex = await Assets.load(spritePath(name));
      if (tex) {
        if (scaleMode) tex.source.scaleMode = scaleMode;
        textures.set(name, tex);
        const frames = DEFERRED_FRAME_SHEETS[name];
        if (frames) {
          const fw = Math.floor(tex.width / frames);
          for (let i = 0; i < frames; i++) {
            textures.set(`${name}-${i}`, new Texture({ source: tex.source, frame: new Rectangle(i * fw, 0, fw, tex.height) }));
          }
        }
      }
    } catch (e) {
      console.warn(`[pixiTextures] deferred sprite "${name}" failed:`, e);
    }
  })();
  deferredInFlight.set(name, pr);
  return pr;
};

/**
 * 出撃時に、そのステージで使う遅延組だけを先読みする(背景の STAGE_TEXTURE_GROUPS と同じ考え方)。
 * 未知のキーは**何も読まない**=網(`getTexture`)が拾う。**ここで全ロードへ倒さない**のが肝で、
 * 倒すと「起動で全部読む」に戻ってしまう。
 */
export const loadSpriteGroups = async (keys: readonly string[]): Promise<void> => {
  const names = keys.flatMap(k => DEFERRED_SPRITE_GROUPS[k] ?? []).map(e => e.name);
  await Promise.all(names.map(n => (textures.has(n) ? Promise.resolve() : requestDeferredSprite(n))));
};
let ready = false;
let loading: Promise<void> | null = null;

// ---- 炎と松明の台座(社長支給v0.25.2641) ---------------------------------------------------------
// 社長が**炎と台座を別々に**描き分けて支給(「炎と分けた、火炎瓶とキャンプでもこの炎つかって」)。
// **支給ファイルは一切加工しない**。コマはここの枠指定だけで読む(アトラスと同じ作法=同じ source を
// 共有するサブテクスチャなので、追加のメモリもデコードも発生しない)。
//
// `props/flame` = 1472×264 の1枚。**1コマ 184×264 が8つ**横に並ぶ。炎の根元は全コマ**下端(y=263)**、
// 中心は**キャンバス中央**で揃っている(実測)= どのコマへ切り替えても炎が跳ねない。
// 名前 `props/flame-0..7` で `getTexture` から引ける。
// 進軍NPC(護衛軍人)の歩きシート(社長支給2026-10-07・横並びの等幅コマ・右向き・下端=接地)。
// 松明と同じ作法=画像は加工せず、枠だけ切って `${name}-${i}` で登録(同じ source を共有=追加メモリなし)。
// 値=コマ数。描画(pixiScene drawEscorts)は `${base}-walk-0` があればこちらを使う(無い人は旧3コマ)。
export const ESCORT_WALK_SHEETS: Readonly<Record<string, number>> = {
  'npc/edgar-walk': 8, 'npc/joseph-walk': 16, 'npc/elizabeth-walk': 8, 'npc/musashi-walk': 8, 'npc/muhammad-walk': 16,
  'npc/chen-walk': 8, 'npc/lauren-walk': 16, 'npc/phaser-walk': 8,
  'npc/medic-walk': 6, // 衛生兵ジュン(社長支給2026-10-11・318×66・1コマ53)
  // 衛生兵ジュンの倒れ10コマ(社長支給2026-11-17「ジュンの倒れるアニメーション差し替え」・540×66・1コマ54・右向き・下端=接地)。
  // 0=ライフルを構えて立つ → 8・9=地面に伏せた姿。コマの選び方は utils/junEscort medicFallFrameAt。
  'npc/medic-fall': 10,
  'rescue/shooter-walk': 6, // ヘルメット兵(社長支給2026-10-11・342×66・1コマ57)
  // 歩きではないが同じ「等幅コマを切る」登録を使う: 進軍NPC8人の近接の振り2コマずつ(社長支給2026-10-11・768×66・1コマ48)。
  'npc/escort-swing': 16,
  // 倒れる2コマ(社長支給2026-10-07・0=崩れかけ/1=倒れた姿。歩きと同じ高さ66・下端=接地)。
  'npc/edgar-down': 2, 'npc/joseph-down': 2, 'npc/elizabeth-down': 2, 'npc/musashi-down': 2, 'npc/muhammad-down': 2,
  'npc/chen-down': 2, 'npc/lauren-down': 2, 'npc/phaser-down': 2,
};
// 立ち止まっている時に出す歩きシートのコマ(社長指示2026-10-10「立ち止まってる時は立ち絵(無ければ両足ついてるコマ)にして」)。
// 立ち絵の素材は無いので、**両足が地面に着いているコマ**(下端2行で接地が2か所に分かれるコマ)のうち、足の開きが一番狭いものを選んだ。
export const ESCORT_STAND_FRAME: Readonly<Record<string, number>> = {
  'npc/edgar-walk': 3, 'npc/joseph-walk': 10, 'npc/elizabeth-walk': 3, 'npc/musashi-walk': 3, 'npc/muhammad-walk': 10,
  'npc/chen-walk': 7, 'npc/lauren-walk': 10, 'npc/phaser-walk': 3,
  // ジュンのシートは両足が着くコマが無い(全コマ接地は片足)=脚が閉じた通過姿勢の2(旧4コマの立ち止まり=2「足閉じ」と同じ役)。
  'npc/medic-walk': 2,
  'rescue/shooter-walk': 1, // ヘルメット兵: 1が両足とも接地(下端で接地が2か所)
};
export const FLAME_SHEET = 'props/flame';
export const FLAME_FRAMES = 8;
export const FLAME_FRAME_W = 46;  // v0.25.4588: シートを解凍(1472×264 → 368×66)したので1/4。旧184
export const FLAME_FRAME_H = 66;  // 同上。旧264。★FLAME_FRAME_H は `* sc`(=containScale)で使うのでテクスチャ画素であることに注意
/** 炎の**明るさの重心**が下端から何割の高さに来るか(8コマ平均の実測)。光を置く高さに使う。 */
export const FLAME_LIGHT_FRAC = 0.3197;

// `props/torch-stand` = 112×172 の松明の台座(炎なし)。
/**
 * 炎の**根元**を置く高さ(足元から・art px)。
 * v0.25.2644(社長報告「もう少し下。穴から浮いて見える」): 鉢の**縁**(上から y=44)に置くと
 * 炎が鉢の口の上に乗って浮いて見えた。鉢の**中**(y=64・手前のリムの少し上)へ下げる
 * ——炎が手前に居るので、ここまで下げると根元が鉢の内側から出ているように見える。
 * (鉢は上から y=44〜87。y=68 あたりが手前のリム=実測)
 */
export const TORCH_STAND_RIM_ABOVE_FOOT = 43 - 16; // v0.25.4588: torch-stand を解凍(112×172 → 28×43)したので1/4。旧 172-64

// M8改→§5.9-追補2(社長の事実訂正v0.25.1462「軍人も同じドット風素材・同じ処理でいい」)で置き換え:
// プレイヤー4クラス(マークスマン=magnum/ヘビーガンナー=shotgun/スカベンジャー=striker/
// ストライカー=scavenger)は軍人NPCと同じ「ドット絵風」生成素材。違いは軍人が**表示実寸(×1)まで
// 縮め切って保存**していたこと=にじみが縮小の平均化で1pxに潰れて消える(等倍+nearestでくっきり)。
// なのでM8改のlinear+mipmap路線(×2縮小止め)は撤回し、素材そのものを表示実寸へ焼き直した上で
// 軍人・敵・その他すべてと同じ既定nearestに統一。`?spritesmooth=1`で当時のlinear+mipmapを
// 一時的に試せるA/B用フラグとして残す(既定はoff=nearest)。
const SPRITE_SMOOTH: boolean = (() => {
  if (typeof window === 'undefined') return false;
  const p = new URLSearchParams(window.location.search).get('spritesmooth');
  return p === '1' || p === 'on' || p === 'true';
})();
const SOFT_CLASS_PREFIXES = ['player-magnum-', 'player-shotgun-', 'player-striker-', 'player-scavenger-'];
const isClassSpriteName = (name: string): boolean =>
  SOFT_CLASS_PREFIXES.some((pre) => name.startsWith(pre));
const isSoftClassSprite = (name: string): boolean => SPRITE_SMOOTH && isClassSpriteName(name);

// プレイヤー立ち絵の「表示基準幅」(px)=素材キャンバスの実寸。取込み規約(v0.25.1769確定)は
// 「÷Nドット保持焼きで幅78へ焼き切り+nearest等倍+ピクセルスナップ(pixiScene.snapTexelScale)」。
// ※「高解像度素材のままlinear/mipmapで縮小表示」案(v0.25.1763-1765)は res不問で滲むため撤回済み
//   (トリリニア補間が常に隣画素/mip間をブレンドする)。詳細は ENGINEERING_NOTES.md。
export const PLAYER_ART_BASE_W = 78;

// ---- アバターの頭頂キャッシュ(社長指示「猫耳の頭追従」・v0.25.3271) ------------------------------
// 猫耳(avatars.ts の 'above' パーツ)は表示ボックス基準の固定オフセットで置かれているため、歩き/
// しゃがみ/攻撃などでスプライトの頭が上下に動くとズレる。ここで**プレイヤー関連の全シート・全コマの
// 「頭頂(最上端の不透明ピクセル行・alpha>16)」をロード時に1回だけ計測してキャッシュ**し、
// pixiScene側(syncAvatarPartLayer)が「いま表示中のコマ」と「基準コマ(待機絵)」の頭頂差分を
// 耳のYオフセットへ加算する。計測は読み込み済み画像を新規Imageで再取得(ブラウザキャッシュ即応)
// して canvas 2d(drawImage→getImageData)で行う。**PixiJSのTexture内部/extractには依存しない**
// (loadKeyed/loadEdgeSoftened と同じ安全な作法)。実行時(pixiScene)は参照のみ=per-frameコストゼロ。
const HEAD_TOP_ALPHA_THRESHOLD = 16;
// 名前 → 最上端の不透明ピクセル行(art px・top-origin)。計測失敗/全行透明/未計測は null
// (呼び出し側 avatarHeadDeltaPx は null を「差分0」にフォールバックする=現状と同じ表示)。
const headTopCache = new Map<string, number | null>();
// v0.25.3278→3282(社長報告「走ってる時はズレる」→「悪化した」の実測やり直し): 走り絵は体が前傾して
// 頭がフレーム内を前方へ寄る。v0.25.3278は**全体bboxの横中心**で追ったが、マークスマンのライフルが
// フレーム全幅を占めるため中心がほぼ動かず(idle 37.0→run 38.5px)、前傾を全く拾えていなかった。
// 実測で前傾を正しく表すのは**頭部帯(コンテンツ上部18%)の横中心**(idle 39.0→run 47.5〜48.5px)。
// 値は**フレーム中心基準(cx − w/2)**で持つ=キャンバス幅が違う素材どうしでも差分が座標系として成立。
const headCxCache = new Map<string, number | null>();
// ★画像の高さ(art px)。頭頂は「上端から数えた行」なので、足元(下端)基準で差を取るには高さが要る
//   (コマごとに高さが違う=マークスマン待機64/走り67 等。上端基準の差だと走りで耳が3ドット沈んでいた・品質監査2026-10-26 A-1)。
const headHCache = new Map<string, number>();
const HEAD_BAND_FRAC = 0.18; // 頭部帯=コンテンツ高さの上から18%(実測でマークスマンの頭部を覆う)

// ★計測の永続キャッシュ+リトライ(v0.25.3690・社長報告「またアバターずれてる。定期的にもどっちゃうのなぜ」):
// 旧実装は起動のたびに体の絵を**もう1回fetchして**計測し、1回でも失敗するとそのセッションは
// 黙って追従0(null)に落ちていた(リトライ無し・保存無し・console.warnのみ)。
// **「日によってズレたり直ったりする」の正体**=読み込みが失敗したセッションだけズレる。
//  ①成功した計測を localStorage に保存する。キーは ?v=内容ハッシュ込みのURL=素材を差し替えれば
//    自動で失効して再計測(手動バンプ不要・assetUrlの規約に相乗り)。
//  ②保存済みの値があれば fetch せず即採用(起動も軽くなる)。
//  ③無ければ計測し、失敗時は2回までリトライ(1s/3s)。それでも駄目な時だけ従来どおり null(追従0)。
const AVATAR_HEAD_LS_KEY = 'zombie:avatarHeadCache:v2'; // v2=画像の高さ(h)を足した(v1の保存は読まない=計測し直し)
type HeadLsEntry = { top: number | null; cx: number | null; h?: number };
const headLsStore: Record<string, HeadLsEntry> = (() => {
  try {
    const raw = localStorage.getItem(AVATAR_HEAD_LS_KEY);
    const o = raw ? JSON.parse(raw) : {};
    return (o && typeof o === 'object') ? o : {};
  } catch { return {}; }
})();
const saveHeadLs = (): void => {
  try { localStorage.setItem(AVATAR_HEAD_LS_KEY, JSON.stringify(headLsStore)); } catch { /* ignore */ }
};
const loadImageWithRetry = async (src: string, retries: number): Promise<HTMLImageElement> => {
  for (let attempt = 0; ; attempt++) {
    try {
      const img = new Image();
      await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = rej; img.src = src; });
      return img;
    } catch (e) {
      if (attempt >= retries) throw e;
      await new Promise(res => setTimeout(res, attempt === 0 ? 1000 : 3000));
    }
  }
};

const measureHeadTop = async (name: string): Promise<void> => {
  const url = spritePath(name);
  const cached = headLsStore[url];
  if (cached && typeof cached === 'object' && (cached.top === null || typeof cached.h === 'number')) {
    if (typeof cached.h === 'number') headHCache.set(name, cached.h);
    headTopCache.set(name, typeof cached.top === 'number' ? cached.top : null);
    headCxCache.set(name, typeof cached.cx === 'number' ? cached.cx : null);
    return;
  }
  try {
    const img = await loadImageWithRetry(url, 2);
    const w = img.naturalWidth, h = img.naturalHeight;
    // 空画像=素材そのものの性質(決定的)なので null を**保存して**再fetchも避ける。
    if (!w || !h) {
      headTopCache.set(name, null); headCxCache.set(name, null);
      headLsStore[url] = { top: null, cx: null }; saveHeadLs();
      return;
    }
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    // ctx取得失敗=環境の一時事情かもしれないので保存しない(次回また試す)。
    if (!ctx) { headTopCache.set(name, null); headCxCache.set(name, null); return; }
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;
    // 走査1: 頭頂(最上端の不透明行)とコンテンツ最下行。
    let top: number | null = null, bottom = -1;
    for (let y = 0; y < h; y++) {
      const rowBase = y * w * 4;
      for (let x = 0; x < w; x++) {
        if (d[rowBase + x * 4 + 3] > HEAD_TOP_ALPHA_THRESHOLD) { if (top === null) top = y; bottom = y; break; }
      }
    }
    headTopCache.set(name, top);
    headHCache.set(name, h);
    if (top === null) {
      headCxCache.set(name, null);
      headLsStore[url] = { top: null, cx: null }; saveHeadLs(); // 全行透明も決定的=保存
      return;
    }
    // 走査2: 頭部帯(top〜コンテンツ高さ18%)だけの横bbox中心。ライフル等の低い位置の突起に
    // 引っ張られない=前傾(頭の横移動)を正しく拾う。フレーム中心基準で保存。
    const band = Math.max(2, Math.round((bottom - top + 1) * HEAD_BAND_FRAC));
    let minX = w, maxX = -1;
    for (let y = top; y < Math.min(h, top + band); y++) {
      const rowBase = y * w * 4;
      for (let x = 0; x < w; x++) {
        if (d[rowBase + x * 4 + 3] > HEAD_TOP_ALPHA_THRESHOLD) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    const cx = maxX >= minX ? (minX + maxX) / 2 - w / 2 : null;
    headCxCache.set(name, cx);
    headLsStore[url] = { top, cx, h }; saveHeadLs(); // 成功値を保存=次回以降は失敗知らず・fetch不要
  } catch (e) {
    // リトライ2回でも失敗(回線等の一時事情)。保存はしない=次回起動で再挑戦。
    // このセッションは従来どおり追従0(null)へ落ちる(絵は出る・位置だけ素のオフセット)。
    console.warn(`[pixiTextures] failed to measure head-top "${name}":`, e);
    headTopCache.set(name, null);
    headCxCache.set(name, null);
  }
};

// クラス→立ち絵接頭辞(playerTextureName/PLAYER_IDLE_SPRITEと同じ対応・入れ替えない)。
const AVATAR_HEAD_TRACK_CLASS_PREFIXES = ['magnum', 'shotgun', 'striker', 'scavenger'];
// 走りコマ数はクラスにより5コマ/ヘビーガンナー(shotgun)とスカベンジャー(striker・2026-09-30差し替え)は6コマ(RUN_SEQ_6・playerWalkSheets参照)。
const AVATAR_HEAD_TRACK_NAMES: string[] = [
  ...AVATAR_HEAD_TRACK_CLASS_PREFIXES.flatMap((prefix) => [
    `player-${prefix}-idle`,
    `player-${prefix}-walk-0`, `player-${prefix}-walk-1`, `player-${prefix}-walk-2`, `player-${prefix}-walk-3`, `player-${prefix}-walk-4`,
    ...(prefix === 'striker' || prefix === 'shotgun' || prefix === 'scavenger' ? [`player-${prefix}-walk-5`] : []), // 歩き6コマ(マークスマンは下の行)
    ...(prefix === 'magnum' ? [`player-${prefix}-walk-5`, `player-${prefix}-run-5`] : []), // マークスマンの歩き・走り6コマ
    // しゃがみ(死亡固定絵)/攻撃ポーズ(近接構え→振り抜き。死亡固定絵は`-ready`を共有)。
    `player-${prefix}-melee-ready`, `player-${prefix}-melee-swing`,
    ...(prefix === 'shotgun' || prefix === 'striker' || prefix === 'scavenger'
      ? [`player-${prefix}-run-0`, `player-${prefix}-run-1`, `player-${prefix}-run-2`, `player-${prefix}-run-3`, `player-${prefix}-run-4`, `player-${prefix}-run-5`]
      : [`player-${prefix}-run-0`, `player-${prefix}-run-1`, `player-${prefix}-run-2`, `player-${prefix}-run-3`, `player-${prefix}-run-4`]),
  ]),
  // 武将セット(特殊3点フル装備)立ち絵。frame0=待機相当(playerWalkFrameは!walkingでframe0を返す)。
  // 侍の甲冑(社長支給2026-11-02の6コマ・青=銃/赤=刀)。旧 player-warlord-*-walk(3コマ)は原盤として public に残し、読まない。
  ...[0, 1, 2, 3, 4, 5].map(i => `player-samurai-blue-walk-${i}`),
  ...[0, 1, 2, 3, 4, 5].map(i => `player-samurai-red-walk-${i}`),
];

/** 頭頂キャッシュを1回だけ埋める(ensureTextures内部から並列で叩かれる)。 */
// 差し替えで版が変わった古いURLのゴミをlocalStorageから掃除してから計測(肥大防止・1起動1回)。
const pruneHeadLs = (): void => {
  const current = new Set(AVATAR_HEAD_TRACK_NAMES.map(n => spritePath(n)));
  let dirty = false;
  for (const k of Object.keys(headLsStore)) {
    if (!current.has(k)) { delete headLsStore[k]; dirty = true; }
  }
  if (dirty) saveHeadLs();
};
const measureAllAvatarHeadTops = (): Promise<void> => {
  pruneHeadLs();
  return Promise.all(AVATAR_HEAD_TRACK_NAMES.map(measureHeadTop)).then(() => {});
};

/** 計測済みの頭頂行(art px)。未計測/計測失敗は null。 */
export const getHeadTopRow = (name: string): number | null => headTopCache.get(name) ?? null;
/** 頭頂の計測が済んでいるか(成功・失敗を問わず結果が出ているか)。アバターの焼き込みは計測が出るまで待つ。 */
export const isAvatarHeadMeasured = (name: string): boolean => name in PLAYER_HEAD_ANCHORS || headTopCache.has(name);

/**
 * 「いま表示中のテクスチャ」と「基準(待機絵)テクスチャ」の頭頂差分(art px・足元基準・下=正)。
 * どちらか一方でも未計測/計測失敗なら 0(=現状と同じ表示・フォールバック)。
 * 呼び出し側(pixiScene)がこれに実際の表示スケール(depthScale込み)を掛けて画面pxへ変換する。
 */
export const avatarHeadDeltaPx = (currentTexName: string, baselineTexName: string): number => {
  // ★頭の位置の台帳(src/data/playerHeadAnchors.ts)が正。両方のコマが載っていれば台帳の頭頂の高さの差。
  const ac = PLAYER_HEAD_ANCHORS[currentTexName], ab = PLAYER_HEAD_ANCHORS[baselineTexName];
  if (ac && ab) return ab.y - ac.y; // 下=正(頭が低いコマほど正)
  const cur = headTopCache.get(currentTexName);
  const base = headTopCache.get(baselineTexName);
  if (cur == null || base == null) return 0;
  // 足元(下端)からの頭頂の高さの差(体の絵は足元基準で置く)。高さが無い(古い保存)時は従来の上端基準。
  const hc = headHCache.get(currentTexName), hb = headHCache.get(baselineTexName);
  if (hc === undefined || hb === undefined) return cur - base;
  return (cur - hc) - (base - hb);
};

/**
 * v0.25.3282: 「いま表示中のテクスチャ」と「基準(待機絵)」の**頭部帯の横中心差分**(art px・
 * フレーム中心基準・未ミラー素材で右=正)。走り絵の前傾で頭がフレーム内を前方へ寄るぶんを
 * 全アバターパーツのXへ追従させる。呼び出し側は本体スプライトの**符号付き** scale.x を掛けて
 * 画面px化する(ミラー時は符号が反転して向きが自動的に合う)。未計測/計測失敗は 0(=現状表示)。
 */
export const avatarHeadCxDeltaPx = (currentTexName: string, baselineTexName: string): number => {
  const ac = PLAYER_HEAD_ANCHORS[currentTexName], ab = PLAYER_HEAD_ANCHORS[baselineTexName];
  if (ac && ab) return ac.x - ab.x; // 台帳が正(頭の中心の横位置の差)
  const cur = headCxCache.get(currentTexName);
  const base = headCxCache.get(baselineTexName);
  if (cur == null || base == null) return 0;
  return cur - base;
};

// Load the atlas + player image and slice every named frame. Idempotent: the
// first caller kicks off the load, later callers await the same promise.
export const ensureTextures = (): Promise<void> => {
  if (ready) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    const playerWalkNames = [
      'player-magnum-walk-0',
      'player-magnum-walk-1',
      'player-magnum-walk-2',
      'player-magnum-walk-3',
      'player-magnum-walk-4',
      'player-magnum-walk-5', // マークスマンの歩き・走りは6コマ(社長支給2026-10-08)
      'player-magnum-idle',
      'player-magnum-game-0',
      'player-magnum-game-1',
      'player-magnum-game-2',
      // マークスマン(=magnum絵/mage)近接の専用ポーズ(社長提供v0.25.1622)。構え(frame0)→振り抜き(frame1)の2コマ。
      'player-magnum-melee-ready',
      'player-magnum-melee-swing',
      // 走りモーション(社長提供・移動レバー全開時のみ)。マークスマン+ストライカー(=scavenger接頭辞)。
      'player-magnum-run-0',
      'player-magnum-run-1',
      'player-magnum-run-2',
      'player-magnum-run-3',
      'player-magnum-run-4',
      'player-magnum-run-5',
      'player-scavenger-run-0',
      'player-scavenger-run-1',
      'player-scavenger-run-2',
      'player-scavenger-run-3',
      'player-scavenger-run-4',
      'player-scavenger-run-5', // ストライカーの走りは6コマ(社長支給2026-10-08)
      'player-shotgun-run-0',
      'player-shotgun-run-1',
      'player-shotgun-run-2',
      'player-shotgun-run-3',
      'player-shotgun-run-4',
      'player-shotgun-run-5',
      // スカベンジャー(=striker接頭辞)の走り5コマ(v0.25.1591で追加=これで全4クラスに走り)。
      'player-striker-run-0',
      'player-striker-run-1',
      'player-striker-run-2',
      'player-striker-run-3',
      'player-striker-run-4',
      'player-striker-run-5',
      'player-striker-walk-0',
      'player-striker-walk-1',
      'player-striker-walk-2',
      'player-striker-walk-3',
      'player-striker-walk-4',
      'player-striker-walk-5', // スカベンジャーの歩きは6コマ(社長支給2026-10-08)
      'player-striker-idle',
      'player-striker-game-0',
      'player-striker-game-1',
      'player-striker-game-2',
      // スカベンジャー(=striker絵/necromancer)近接の専用ポーズ(社長提供v0.25.1620)。構え=しゃがみ→振り抜き=立ち絵。
      'player-striker-melee-ready',
      'player-striker-melee-swing',
      'player-shotgun-walk-0',
      'player-shotgun-walk-1',
      'player-shotgun-walk-2',
      'player-shotgun-walk-3',
      'player-shotgun-walk-4',
      'player-shotgun-walk-5', // ヘビーガンナーの歩きは6コマ(社長支給2026-10-08)
      'player-shotgun-idle',
      'player-shotgun-game-0',
      'player-shotgun-game-1',
      'player-shotgun-game-2',
      // ヘビーガンナー(=shotgun絵/warrior)近接の専用ポーズ(社長提供v0.25.1624)。構え(frame0)→振り抜き(frame1)。
      'player-shotgun-melee-ready',
      'player-shotgun-melee-swing',
      'player-scavenger-walk-0',
      'player-scavenger-walk-1',
      'player-scavenger-walk-2',
      'player-scavenger-walk-3',
      'player-scavenger-walk-4',
      'player-scavenger-walk-5', // ストライカーの歩きは6コマ(社長支給2026-10-08)
      'player-scavenger-idle',
      'player-scavenger-game-0',
      'player-scavenger-game-1',
      'player-scavenger-game-2',
      // ストライカー(=scavenger絵/rogue)近接の専用ポーズ(社長提供v0.25.1625)。構え(frame0)→振り抜き(frame1)。
      'player-scavenger-melee-ready',
      'player-scavenger-melee-swing',
      // 武将セット(特殊3点)フル装備時の立ち絵。小烏丸も装備していれば刀バージョン。
      'player-samurai-blue-walk-0', 'player-samurai-blue-walk-1', 'player-samurai-blue-walk-2',
      'player-samurai-blue-walk-3', 'player-samurai-blue-walk-4', 'player-samurai-blue-walk-5',
      'player-samurai-red-walk-0', 'player-samurai-red-walk-1', 'player-samurai-red-walk-2',
      'player-samurai-red-walk-3', 'player-samurai-red-walk-4', 'player-samurai-red-walk-5',
      'dog-walk-0',
      'dog-walk-1',
      'treasure-1',
      'treasure-2',
      'treasure-3',
      'treasure-4',
      'treasure-5',
      'treasure-6',
      'weapon-merchant',
      'quest-futari',
      // 設置型シールド: 上下左右の向き別スプライト(向き=防ぐ面)。
      'shield-up',
      'shield-down',
      'shield-left',
      'shield-right',
      // 設置型デコイ(全方向の単体装置スプライト)。
      'decoy',
    ];
    // 単体PNG。scaleMode 未指定は既定(linear)のまま(魔法陣/鞭のソフト発光用)。
    // nearest=ピクセルアート、linear=高解像度を縮小描画するもの(球/ヘリ)。
    const standalone: { name: string; scaleMode?: 'nearest' | 'linear' }[] = [
      { name: 'player', scaleMode: 'nearest' },
      { name: 'katana-item', scaleMode: 'nearest' }, // 背負い刀(刀/小烏丸 装備中にプレイヤー背面へ表示)
      // ★knife-item はここから外した(バッチ4・v0.25.2898・(旧)近接ナイフ実画像。参照ゼロ確認済み・素材は削除済み)。
      { name: 'knife-swing-1', scaleMode: 'nearest' }, // 近接スイング1枚目(青ダガー)
      { name: 'knife-swing-2', scaleMode: 'nearest' }, // 近接スイング2枚目(青ダガー+青スラッシュ)
      { name: 'knife-swing-3', scaleMode: 'nearest' }, // 近接スイング3枚目(弧の残光・社長提供3コマ化)
      // ステージ1(森)の装飾: 光る花クラスター12種(壁判定なしの飾り)。
      { name: 'props/flower-0', scaleMode: 'nearest' },
      { name: 'props/flower-1', scaleMode: 'nearest' },
      { name: 'props/flower-2', scaleMode: 'nearest' },
      { name: 'props/flower-3', scaleMode: 'nearest' },
      { name: 'props/flower-4', scaleMode: 'nearest' },
      { name: 'props/flower-5', scaleMode: 'nearest' },
      { name: 'props/flower-6', scaleMode: 'nearest' },
      { name: 'props/flower-7', scaleMode: 'nearest' },
      { name: 'props/flower-8', scaleMode: 'nearest' },
      { name: 'props/flower-9', scaleMode: 'nearest' },
      { name: 'props/flower-10', scaleMode: 'nearest' },
      { name: 'props/flower-11', scaleMode: 'nearest' },
      // 銃スプライト(ワールドのドロップ/ピックアップ表示 + HUDの武器アイコン)。武器keyで引く。
      { name: 'weapons/handgun-t1', scaleMode: 'nearest' },
      { name: 'weapons/handgun-t2', scaleMode: 'nearest' },
      { name: 'weapons/handgun-t3', scaleMode: 'nearest' },
      { name: 'weapons/rifle-t1', scaleMode: 'nearest' },
      { name: 'weapons/rifle-t2', scaleMode: 'nearest' },
      { name: 'weapons/rifle-t3', scaleMode: 'nearest' },
      { name: 'weapons/shotgun-t1', scaleMode: 'nearest' },
      { name: 'weapons/shotgun-t2', scaleMode: 'nearest' },
      { name: 'weapons/shotgun-t3', scaleMode: 'nearest' },
      { name: 'weapons/phill-revolver', scaleMode: 'nearest' },
      // v0.25.4122: グレネードガンの銃スプライトはマニフェスト未登録だったため、地面ドロップの絵だけ
      // 汎用描画に落ちていた(public/sprites/weapons/glauncher-t*.png は存在し、WEAPON_ICON_KEYS にも在る)。
      { name: 'weapons/glauncher-t1', scaleMode: 'nearest' },
      { name: 'weapons/glauncher-t2', scaleMode: 'nearest' },
      { name: 'weapons/glauncher-t3', scaleMode: 'nearest' },
      // UNIQUE_WEAPONS.md 第1弾のユニーク3種(社長支給素材2026-09-06)。
      // ★登録は2箇所(ここと weaponUtils の WEAPON_ICON_KEYS)。片方だけだと地面の絵が無言で
      // 汎用描画へ落ちる(v0.25.4122 で glauncher が実際にそうなっていた)。
      { name: 'weapons/handgun-t1-derringer', scaleMode: 'nearest' },
      { name: 'weapons/handgun-t2-handcannon', scaleMode: 'nearest' },
      { name: 'weapons/handgun-t3-piledriver', scaleMode: 'nearest' },
      // ショットガンのユニーク3種(素材のみ先行受領2026-09-06)。
      { name: 'weapons/shotgun-t1-focus', scaleMode: 'nearest' },
      { name: 'weapons/shotgun-t2-suppress', scaleMode: 'nearest' },
      { name: 'weapons/shotgun-t3-flamer', scaleMode: 'nearest' },
      // ライフルのユニーク3種(社長支給素材2026-09-07)。
      { name: 'weapons/rifle-t1-deserttech', scaleMode: 'nearest' },
      { name: 'weapons/rifle-t2-heavysniper', scaleMode: 'nearest' },
      { name: 'weapons/rifle-t3-railgun', scaleMode: 'nearest' },
      // ランチャーのユニーク3種(社長支給素材2026-09-07。第2弾が無いのでこれで揃い)。
      { name: 'weapons/glauncher-t1-rocket', scaleMode: 'nearest' },
      { name: 'weapons/glauncher-t2-alchemy', scaleMode: 'nearest' },
      { name: 'weapons/glauncher-t3-signal', scaleMode: 'nearest' },
      // ハンドガンのユニーク第2弾3種(社長支給素材2026-09-07。ハンドガンは6挺すべて揃い)。
      { name: 'weapons/handgun-t1-crossbow', scaleMode: 'nearest' },
      { name: 'weapons/handgun-t2-dualrange', scaleMode: 'nearest' },
      { name: 'weapons/handgun-t3-gunblade', scaleMode: 'nearest' },
      // ショットガンのユニーク第2弾3種(社長支給素材2026-09-07)。★これでユニーク21挺すべての絵が揃った。
      { name: 'weapons/shotgun-t1-cycle', scaleMode: 'nearest' },
      { name: 'weapons/shotgun-t2-coil', scaleMode: 'nearest' },
      { name: 'weapons/shotgun-t3-homing', scaleMode: 'nearest' },
      // ライフルのユニーク第2弾3種(社長支給素材2026-09-07)。
      // ★★これでユニーク武器21挺すべての絵が揃った。
      { name: 'weapons/rifle-t1-bolt', scaleMode: 'nearest' },
      { name: 'weapons/rifle-t2-icelance', scaleMode: 'nearest' },
      { name: 'weapons/rifle-t3-eyelaser', scaleMode: 'nearest' },
      // research/NEW_GUNS.md の新しい3挺(社長支給素材2026-10-30)。グラヴィティガン・呪銃・スキャンセンサー。
      { name: 'weapons/glauncher-t2-blob', scaleMode: 'nearest' },
      { name: 'weapons/shotgun-t2-satellite', scaleMode: 'nearest' },
      { name: 'weapons/handgun-t2-scan', scaleMode: 'nearest' },
      // 近接(ナイフ系)アイコン。銃と同じピックアップ/HUDアイコン(攻撃モーション用ではない)。
      { name: 'weapons/knife-t1', scaleMode: 'nearest' },
      { name: 'weapons/hatchet-t2', scaleMode: 'nearest' },
      { name: 'weapons/machete-t3', scaleMode: 'nearest' },
      { name: 'weapons/tactical-knife-t4', scaleMode: 'nearest' },
      { name: 'weapons/anti-mutant-knife-t5', scaleMode: 'nearest' },
      // 発火ナイフ(サブウェポン投擲物)の飛翔/刺さった見た目。ドット絵調なので nearest。
      { name: 'weapons/fire-knife-projectile', scaleMode: 'nearest' },
      // サブウェポンの表示スプライト(社長提供・色キー済みPNG=通常ロードでOK)。ドット絵調なので nearest。
      { name: 'drone-boomerang', scaleMode: 'nearest' }, // ドローンブーメラン(回転する投擲刃)
      { name: 'first-aid-kit', scaleMode: 'nearest' },   // 救急鞄(空鞄投擲の見た目)
      // アバターシステム(試験・第1弾「猫耳セット」・社長支給v0.25.3217)。名前は src/data/avatars.ts の
      // AvatarPart.tex と一致させる(視覚専用・判定なし)。ドット絵タッチ=nearest。
      { name: 'avatar-cat-ears-v2', scaleMode: 'nearest' }, // 24×12(高さ32基準の描き直し版)
      { name: 'avatar-cat-tail-v2', scaleMode: 'nearest' }, // 19×32
      { name: 'avatar-devil-horns', scaleMode: 'nearest' }, // 48×30(第2弾「悪魔セット」)
      { name: 'avatar-devil-tail', scaleMode: 'nearest' }, // 49×32
      { name: 'avatar-angel-wings-v2', scaleMode: 'nearest' }, // 83×33(第3弾「天使セット」・右の小さい翼を右上へずらした版)
      { name: 'avatar-angel-halo', scaleMode: 'nearest' }, // 32×15
      { name: 'avatar-bunny-ears', scaleMode: 'nearest' }, // 72×32(第4弾「うさぎセット」)
      { name: 'avatar-bunny-tail', scaleMode: 'nearest' }, // 21×21
      { name: 'avatar-pirate-hat-v2', scaleMode: 'nearest' }, // 40×31(第5弾「海賊セット」・差し替え版)
      { name: 'avatar-pirate-sword-v2', scaleMode: 'nearest' }, // 33×32
      { name: 'avatar-ghost-tenkan-v2', scaleMode: 'nearest' }, // 15×8(第6弾「お化けセット」・差し替え版)
      { name: 'avatar-ghost-fire-big-v2', scaleMode: 'nearest' }, // 14×22
      { name: 'avatar-ghost-fire-small-v2', scaleMode: 'nearest' }, // 10×16
      { name: 'avatar-ghost-sotoba-v2', scaleMode: 'nearest' }, // 31×26
      { name: 'avatar-jiangshi-hat', scaleMode: 'nearest' }, // 24×24(第7弾「キョンシーセット」)
      { name: 'avatar-jiangshi-coffin', scaleMode: 'nearest' }, // 22×32
      { name: 'avatar-maid-headdress', scaleMode: 'nearest' }, // 36×32(第8弾「メイドセット」)
      { name: 'avatar-maid-bow', scaleMode: 'nearest' }, // 30×32
      { name: 'avatar-tosen-parts', scaleMode: 'nearest' }, // 68×34(第9弾「斗戦勝仏セット」・左=緊箍児/右=如意棒。avatars.ts の crop で切る)
      { name: 'avatar-tosen-kintoun', scaleMode: 'nearest' }, // 73×32(筋斗雲・同セットで乗車中の板の代わり。太い方=左)
      // 裏ボス スカジの氷ハザード(氷塊テレグラフ / 飛ぶ氷の刃)。ピクセルアート=nearest。
      { name: 'zan' }, // 刀フィニッシュの習字「斬」(拡大表示なので既定linearで滑らかに)
      { name: 'torch', scaleMode: 'nearest' },
      // 銃弾ヒット時に被弾敵の背中側へ生やす火の破裂(2コマ。0=大きい爆発→1=細い噴射)。ピクセルアート=nearest。
      { name: 'fx/hitfire-0', scaleMode: 'nearest' },
      { name: 'fx/hitfire-1', scaleMode: 'nearest' },
      // 血飛沫(OP射撃シーンと同素材・3コマ。尖端=傷口が左・飛ぶほど右へ広がる絵)。ピクセルアート=nearest。
      { name: 'fx/blood-0', scaleMode: 'nearest' },
      { name: 'fx/blood-1', scaleMode: 'nearest' },
      { name: 'fx/blood-2', scaleMode: 'nearest' },
      // 近接用の血飛沫(社長支給v0.25.2026・3コマ。銃用と逆向き=尖端(傷口)が右・左へ飛んで広がる絵)。
      { name: 'fx/blood-melee-0', scaleMode: 'nearest' },
      { name: 'fx/blood-melee-1', scaleMode: 'nearest' },
      { name: 'fx/blood-melee-2', scaleMode: 'nearest' },
      // 斬撃エフェクト(ピクセル・5コマ)。burst=当たり判定の中央バースト / streak=斬撃の線(段々大きく)。
      { name: 'fx/slash-burst-0', scaleMode: 'nearest' },
      { name: 'fx/slash-burst-1', scaleMode: 'nearest' },
      { name: 'fx/slash-burst-2', scaleMode: 'nearest' },
      { name: 'fx/slash-burst-3', scaleMode: 'nearest' },
      { name: 'fx/slash-burst-4', scaleMode: 'nearest' },
      // バットのランタンと、その振り下ろしの炸裂(9コマ・社長支給2026-09-18)。
      { name: 'bat-lantern', scaleMode: 'linear' },
      { name: 'fx/bat-slam-0', scaleMode: 'linear' },
      { name: 'fx/bat-slam-1', scaleMode: 'linear' },
      { name: 'fx/bat-slam-2', scaleMode: 'linear' },
      { name: 'fx/bat-slam-3', scaleMode: 'linear' },
      { name: 'fx/bat-slam-4', scaleMode: 'linear' },
      { name: 'fx/bat-slam-5', scaleMode: 'linear' },
      { name: 'fx/bat-slam-6', scaleMode: 'linear' },
      { name: 'fx/bat-slam-7', scaleMode: 'linear' },
      { name: 'fx/bat-slam-8', scaleMode: 'linear' },
      // スケルトンの爪の引っ掻き痕(4コマ)とVFX(5コマ)。社長支給2026-09-18。紫版は色相だけ回した同じ絵。
      { name: 'fx/skel-claw-0', scaleMode: 'linear' },
      { name: 'fx/skel-claw-1', scaleMode: 'linear' },
      { name: 'fx/skel-claw-2', scaleMode: 'linear' },
      { name: 'fx/skel-claw-3', scaleMode: 'linear' },
      { name: 'fx/skel-claw-p-0', scaleMode: 'linear' },
      { name: 'fx/skel-claw-p-1', scaleMode: 'linear' },
      { name: 'fx/skel-claw-p-2', scaleMode: 'linear' },
      { name: 'fx/skel-claw-p-3', scaleMode: 'linear' },
      { name: 'fx/skel-claw-fx-0', scaleMode: 'linear' },
      { name: 'fx/skel-claw-fx-1', scaleMode: 'linear' },
      { name: 'fx/skel-claw-fx-2', scaleMode: 'linear' },
      { name: 'fx/skel-claw-fx-3', scaleMode: 'linear' },
      { name: 'fx/skel-claw-fx-4', scaleMode: 'linear' },
      { name: 'fx/skel-claw-fx-p-0', scaleMode: 'linear' },
      { name: 'fx/skel-claw-fx-p-1', scaleMode: 'linear' },
      { name: 'fx/skel-claw-fx-p-2', scaleMode: 'linear' },
      { name: 'fx/skel-claw-fx-p-3', scaleMode: 'linear' },
      { name: 'fx/skel-claw-fx-p-4', scaleMode: 'linear' },
      // ゾンビの噛みつきVFX(4コマ・社長支給2026-09-18・左向き)。紫版は色相だけ回した同じ絵。
      { name: 'fx/zombie-bite-0', scaleMode: 'linear' },
      { name: 'fx/zombie-bite-1', scaleMode: 'linear' },
      { name: 'fx/zombie-bite-2', scaleMode: 'linear' },
      { name: 'fx/zombie-bite-3', scaleMode: 'linear' },
      { name: 'fx/zombie-bite-p-0', scaleMode: 'linear' },
      { name: 'fx/zombie-bite-p-1', scaleMode: 'linear' },
      { name: 'fx/zombie-bite-p-2', scaleMode: 'linear' },
      { name: 'fx/zombie-bite-p-3', scaleMode: 'linear' },
      // ハンターの棺桶(社長支給2026-09-18)と、振りの斬撃10コマ+地面の余韻5コマ。
      { name: 'hunter-coffin', scaleMode: 'linear' },
      { name: 'fx/coffin-swing-0', scaleMode: 'linear' },
      { name: 'fx/coffin-swing-1', scaleMode: 'linear' },
      { name: 'fx/coffin-swing-2', scaleMode: 'linear' },
      { name: 'fx/coffin-swing-3', scaleMode: 'linear' },
      { name: 'fx/coffin-swing-4', scaleMode: 'linear' },
      { name: 'fx/coffin-swing-5', scaleMode: 'linear' },
      { name: 'fx/coffin-swing-6', scaleMode: 'linear' },
      { name: 'fx/coffin-swing-7', scaleMode: 'linear' },
      { name: 'fx/coffin-swing-8', scaleMode: 'linear' },
      { name: 'fx/coffin-swing-9', scaleMode: 'linear' },
      { name: 'fx/coffin-slam-0', scaleMode: 'linear' },
      { name: 'fx/coffin-slam-1', scaleMode: 'linear' },
      { name: 'fx/coffin-slam-2', scaleMode: 'linear' },
      { name: 'fx/coffin-slam-3', scaleMode: 'linear' },
      { name: 'fx/coffin-slam-4', scaleMode: 'linear' },
      // 紫版(カウンターできない噛みつき用)。色相だけ回した同じ絵。
      { name: 'fx/bat-slam-p-0', scaleMode: 'linear' },
      { name: 'fx/bat-slam-p-1', scaleMode: 'linear' },
      { name: 'fx/bat-slam-p-2', scaleMode: 'linear' },
      { name: 'fx/bat-slam-p-3', scaleMode: 'linear' },
      { name: 'fx/bat-slam-p-4', scaleMode: 'linear' },
      { name: 'fx/bat-slam-p-5', scaleMode: 'linear' },
      { name: 'fx/bat-slam-p-6', scaleMode: 'linear' },
      { name: 'fx/bat-slam-p-7', scaleMode: 'linear' },
      { name: 'fx/bat-slam-p-8', scaleMode: 'linear' },
      // 近接スイングの弧(7コマ・社長提供)。柄側の下端を揃えて左から右へ送る。
      { name: 'fx/melee-arc-0', scaleMode: 'nearest' },
      { name: 'fx/melee-arc-1', scaleMode: 'nearest' },
      { name: 'fx/melee-arc-2', scaleMode: 'nearest' },
      { name: 'fx/melee-arc-3', scaleMode: 'nearest' },
      { name: 'fx/melee-arc-4', scaleMode: 'nearest' },
      { name: 'fx/melee-arc-5', scaleMode: 'nearest' },
      { name: 'fx/melee-arc-6', scaleMode: 'nearest' },
      { name: 'fx/slash-streak-0', scaleMode: 'nearest' },
      { name: 'fx/slash-streak-1', scaleMode: 'nearest' },
      { name: 'fx/slash-streak-2', scaleMode: 'nearest' },
      { name: 'fx/slash-streak-3', scaleMode: 'nearest' },
      { name: 'fx/slash-streak-4', scaleMode: 'nearest' },
      // プレイヤーの刀(刀/小烏丸)の斬撃(社長支給2026-11-22・378×34・横並び3コマ=出→振り切り→余韻)。
      // コマの矩形は utils/katanaSlashSheet。刀の通常の振り・一閃・燕返し・殺陣・喉搔き・切り傷が使う=全ステージで出るので起動マニフェスト(常駐 0.05MB)。
      { name: 'fx/katana-slash-sheet', scaleMode: 'nearest' },
      // KILL時の首元斬撃(社長指示2026-09-16「KILL時に敵の首元に流して斬撃を演出」・近接キルのみ)。
      // 17コマの横並びシート(3264×151・1コマ192×151)・アルファ無し(黒背景)=加算合成で描く。
      // 元はProRes実写VFXで、ブラウザ再生不可のため中身のあるコマだけを切り出して焼いてある。
      // 常にステージ限定ではない(近接なら全ステージで出る)ので DEFERRED_SPRITE_GROUPS ではなく
      // ここ(起動マニフェスト)。scaleMode未指定=既定linear(ピクセルアートではないため)。
      { name: 'fx/kill-slash' },
      // 倒した時の血の破裂の芯(社長支給2026-10-27「血」)。8コマの横並び(560×66・1コマ70×66)・透過あり・ドット絵=nearest。
      // 全ステージの全キルで出るので起動マニフェスト(常駐 0.15MB)。
      { name: 'fx/blood-burst', scaleMode: 'nearest' },
      // 塊弾の弾(社長支給2026-10-28)。10コマの横並び(700×66・1コマ70×66)・透過あり・ドット絵=nearest。
      // 1〜7コマ=撃ち出し(彗星→渦へ育つ)・8〜10コマ=ループ。どのステージでも拾える銃なので起動マニフェスト(常駐 0.18MB)。
      { name: 'fx/blob-shot', scaleMode: 'nearest' },
      // 格闘の気功の弾(社長指示2026-11-07「気功っぽい絵…色は適当に変えれば使える」)。blob-shot の色相を金へ回した派生(原盤は上書きしない)。
      // 同じ10コマ・700×66。格闘はどのステージでも持てるので起動マニフェスト(常駐 0.18MB)。
      { name: 'fx/blob-shot-gold', scaleMode: 'nearest' },
      // 格闘の「動きの影」7枚(社長支給2026-11-07・青く光る輪郭+紺の中身・右向き)。技を出す時に本人の上へ前のめりに重ねる。
      // 格闘はどのステージでも持てるので起動マニフェスト。ドット絵=nearest。
      { name: 'fx/brawler-stand2-punch', scaleMode: 'nearest' },
      { name: 'fx/brawler-stand2-heavy', scaleMode: 'nearest' },
      { name: 'fx/brawler-stand2-slam', scaleMode: 'nearest' },
      { name: 'fx/brawler-stand2-palm', scaleMode: 'nearest' },
      { name: 'fx/brawler-stand2-guard', scaleMode: 'nearest' },
      { name: 'fx/brawler-stand2-hadou', scaleMode: 'nearest' },
      { name: 'fx/brawler-stand2-kick', scaleMode: 'nearest' },
      // 抉り打ちの影の3コマ(社長支給2026-11-26・research/BRAWLER.md §37-5)。原盤 fx/brawler-gouge(186×66)を透明な列で切った物(画素そのまま)。
      // 格闘はどのステージでも持てるので起動マニフェスト(3枚で常駐 約0.03MB)。ドット絵=nearest。
      { name: 'fx/brawler-gouge-1', scaleMode: 'nearest' },
      { name: 'fx/brawler-gouge-2', scaleMode: 'nearest' },
      { name: 'fx/brawler-gouge-3', scaleMode: 'nearest' },
      // 秘奥義の題字(社長支給2026-11-08・128×44・黒い筆文字に白い縁)。ドット絵=nearest で整数倍に拡大する。
      { name: 'fx/brawler-secret-title', scaleMode: 'nearest' },
      // カウンター成立のガラスの砕け(社長支給2026-10-01)。15コマの横並び(4080×149・1コマ272×149)・透過あり。
      // カウンターは全ステージで出るので起動マニフェスト。写実のVFXなので既定linear。
      { name: 'fx/counter-shatter' },
      { name: 'props/stage4-campfire' }, // ステージ4の焚き火(松明置き換え。詳細絵=linear既定)
      // 炎(8コマ)と松明の台座(社長支給v0.25.2641)。ドット絵=**nearest**。
      // 炎は松明だけでなく**火炎瓶・焚き火・フレアガン**でも同じものを使う(社長指示)。
      { name: 'props/flame', scaleMode: 'nearest' },
      { name: 'props/torch-stand', scaleMode: 'nearest' },
      { name: 'castle', scaleMode: 'nearest' },
      // ステージ別の城(社長支給2026-08-15・4枚完備「ステージ1から順に(5まで)。2.6.7は無し」)。
      // s1=ゴシック館 / s3=石造りの廃教会 / s4=雪の大聖堂 / s5=ステンドグラスの大聖堂(いずれも1000px級)。
      { name: 'hospital', scaleMode: 'nearest' }, // 通常ステージの廃病院(ワクチン入手・社長指示v0.25.2331)
      // §6.24 M48: 寄り道POIの一般化(社長支給素材v0.25.2352・アルファ透過あり)。
      { name: 'police', scaleMode: 'nearest' }, // 警察署(専用スキル入手・アリーナ方式)
      { name: 'armory', scaleMode: 'nearest' }, // 武器庫(100スクラップでTier3装備確定入手)
      // 武将の祠(research/POI_TOUCH_SHRINE.md §2・社長支給v0.25.3217)。寄り道の建物と同じ読み込み(負荷2/10=約3.6MB)。
      { name: 'poi-yoroi', scaleMode: 'nearest' },
      { name: 'poi-kote', scaleMode: 'nearest' },
      { name: 'poi-kabuto', scaleMode: 'nearest' },
      { name: 'magic-circle' },        // 既定(linear)のまま
      { name: 'whip-hurricane' },      // 既定のまま
      { name: 'whip' },                // 既定のまま
      // スケボー(社長支給2026-10-09・47×12のドット絵・背景透過済み)。旧 'skateboard'(1254×1254を色キー=常駐6MB)の置き換え。
      { name: 'skateboard-dot', scaleMode: 'nearest' },
      { name: 'mirror-ball', scaleMode: 'linear' },
      { name: 'helicopter', scaleMode: 'nearest' }, // ぼかさない(平滑化なし=くっきり)
      // 登場演出のヘリのローター回転(社長素材2026-09-19・18コマ横並び 8000x234)。
      // ★静止画の 'helicopter' は**残す**(素材は原盤として保全。回転素材が未登録の端末では
      //   従来どおり静止画で出る=素材受領前の挙動へ自動で落ちる)。
      { name: 'helicopter-rotor', scaleMode: 'nearest' },
      { name: 'fog-alpha', scaleMode: 'linear' },     // 森下の霧素材(アルファ透過版=通常合成で重ねる)
      // 寄り演目のVFX(research/CINEMATIC_CAMERA.md §8・Kenney Particle Pack/CC0・v0.25.4306)。
      // ★`spritePath` は `sprites/<name>.png` しか見ないので **public/sprites/vfx/** に置く(public/vfx/ では引けない)。
      // `spark_04`(枝分かれした電撃)は当時は使い道が無く登録していなかった。格闘の構えの受けの稲妻で使うので登録した(2026-11-07・常駐 0.26MB)。
      { name: 'vfx/flare_01', scaleMode: 'linear' },  // 硬い芯+水平の条=指向性ワイプ / 極小の火の粉
      { name: 'vfx/light_01', scaleMode: 'linear' },  // ピントの外れたボケ輪(前景)
      { name: 'vfx/light_02', scaleMode: 'linear' },
      { name: 'vfx/light_03', scaleMode: 'linear' },
      { name: 'vfx/smoke_04', scaleMode: 'linear' },  // 手前の大きい埃
      { name: 'vfx/smoke_08', scaleMode: 'linear' },
      { name: 'vfx/trace_04', scaleMode: 'linear' },  // うねった煙の筋=空気の流れ
      { name: 'vfx/slash_02', scaleMode: 'linear' },  // 三日月=相手の縁取り(リムライト)
      { name: 'vfx/spark_04', scaleMode: 'linear' },  // 枝分かれした電撃=格闘の構えの受け
      { name: 'zoom-cloud', scaleMode: 'nearest' },   // 引き雲(社長支給v0.25.3011・ドット絵透過版。深い引きの時だけ最前面に流す)
      // 研究施設(屋内)アセット。サブディレクトリ込みの名前で登録(spritePath が sprites/<name>.png)。
      // ★lab-wall-open-*/lab-wall-closed-*/lab-wall-side-long/lab-wall-side-block{1,2,3} はバッチ4
      // (v0.25.2898)で外した。ロードされていたが一度も描画されていなかった(参照ゼロ確認済み・素材は削除済み)。
      { name: 'lab-floor/lab-floor-r1-c1', scaleMode: 'nearest' },
      // ★研究所の背景3層と大きい床タイル、訓練の天井帯、城ボスの立ち絵4枚は**起動から外した**(v0.25.4353)。
      // 出撃時にそのステージぶんだけ読む(DEFERRED_SPRITE_GROUPS)。描く瞬間の網もある。
      // ★lab-floor-r5-c1 はここから外した(バッチ4・v0.25.2898・ロードされるが描画されない。素材は削除済み)。
      // 新ドット絵タイル(64²・シームレス・16色)。床ベース＝clean、変種＝blood/grime/crack/scorch、隅AO。
      { name: 'lab-floor/lab-floor-clean', scaleMode: 'nearest' },
      { name: 'lab-floor/lab-floor-blood', scaleMode: 'nearest' },
      { name: 'lab-floor/lab-floor-grime', scaleMode: 'nearest' },
      { name: 'lab-floor/lab-floor-crack', scaleMode: 'nearest' },
      { name: 'lab-floor/lab-floor-scorch', scaleMode: 'nearest' },
      { name: 'lab-floor/lab-floor-ao', scaleMode: 'nearest' },
      // ★lab-floor-persp はここから外した(バッチ4・v0.25.2898・ロードされるが描画されない。素材は削除済み。
      // persp-plate は使用中なので残す)。
      { name: 'lab-floor/lab-floor-persp-plate', scaleMode: 'nearest' }, // 焼き込み遠近プレート(?labpersp 一枚絵床)
      // 無地壁スライス(前面=左右シームレス / 上端キャップ)＋装飾壁(ガラス窓パネル/横ビーム)。
      { name: 'lab/lab-wall-front', scaleMode: 'nearest' },
      { name: 'lab/lab-wall-top', scaleMode: 'nearest' },
      { name: 'lab/lab-wall2-panel', scaleMode: 'nearest' },
      // ★lab-wall2-beam はここから外した(バッチ4・v0.25.2898・ロードされるが描画されない。素材は削除済み)。
      // 手置き壁オブジェクト(横/縦の一枚絵ビルボード。足元アンカーで配置・遮蔽物)。
      { name: 'lab/lab-wall-obj-h', scaleMode: 'nearest' },
      // ★lab-wall-obj-v はここから外した(バッチ4・v0.25.2898・同上)。
      // 研究所スキンの背景3層(屋外テーマ時に森レイヤーを差し替える。レイヤー構造は不変)。
      // ★lab-ceiling-band はここから外した(バッチ4・v0.25.2898・ロードされるが描画されない。素材は削除済み)。
      // 背景の天井/void プレート(外周マージンに低速パララックスで敷く・縦横シームレス)。
      { name: 'lab/lab-bg-void', scaleMode: 'nearest' },
      { name: 'lab-uv-bar', scaleMode: 'nearest' }, // 研究所のUVライトバー(松明の代わり)
      // ステージ6(洋館・corridorMode)の世界配置素材。高解像度の詳細イラスト調を縮小表示するので
      // cityProps 等と同じ linear(nearestだと約1/4縮小でエイリアスが出る)。床はTilingSpriteで
      // 縦に無限リピート(NPOTのためwrap=repeatは描画側で明示)。
      { name: 'lab-clear-item', scaleMode: 'nearest' }, // 研究所クリア条件アイテム(拾うとクリア)
      { name: 'wire-anchor-tip', scaleMode: 'nearest' }, // ワイヤーアンカー先端(爪=左下基準。穴=右上にワイヤー接続)
      // ★研究所オブジェ(木の代わりの障害物)はここから外した(コード監査2026-10-23 M-5)。
      // ステージ2の出撃時だけ読む(DEFERRED_SPRITE_GROUPS.labActors)。
      // 救助イベントのNPC(射撃手/一般人 男女)。一般人は各2コマ歩き(0=待機,1=歩き)。紫背景は透過済み。
      // ヘルメット兵(射撃手)は歩きシート6コマ(社長支給2026-10-11・旧2コマ shooter-0/1 から差し替え・ESCORT_WALK_SHEETS で枠を切る)。
      { name: 'rescue/shooter-walk', scaleMode: 'nearest' },
      { name: 'rescue/civ-m-0', scaleMode: 'nearest' },
      { name: 'rescue/civ-m-1', scaleMode: 'nearest' },
      { name: 'rescue/civ-f-0', scaleMode: 'nearest' },
      { name: 'rescue/civ-f-1', scaleMode: 'nearest' },
      // ★研究所ゾンビ(Lv1は男女・Lv2・Lv3)の立ち絵もここから外した(コード監査2026-10-23 M-5)。
      // ステージ2の出撃時だけ読む(DEFERRED_SPRITE_GROUPS.labActors)。縦横比は下の regAspect が寸法表から入れる。
      // 進軍用NPC(護衛軍人)のユニーク立ち絵。soldierIndex で出し分け。旧3コマ(npc/<名>-0..2)は2026-10-07に削除(社長指示)。
      // 進軍NPCの歩きシート(社長支給2026-10-07・ESCORT_WALK_SHEETS で枠を切って登録)。
      { name: 'npc/edgar-walk', scaleMode: 'nearest' },
      { name: 'npc/joseph-walk', scaleMode: 'nearest' },
      { name: 'npc/elizabeth-walk', scaleMode: 'nearest' },
      { name: 'npc/musashi-walk', scaleMode: 'nearest' },
      { name: 'npc/muhammad-walk', scaleMode: 'nearest' },
      { name: 'npc/chen-walk', scaleMode: 'nearest' },
      { name: 'npc/lauren-walk', scaleMode: 'nearest' },
      { name: 'npc/phaser-walk', scaleMode: 'nearest' },
      { name: 'npc/escort-swing', scaleMode: 'nearest' }, // 8人の近接の振り(0..7=振り抜き・8..15=振り上げ・soldierIndex順)
      { name: 'npc/edgar-down', scaleMode: 'nearest' },
      { name: 'npc/joseph-down', scaleMode: 'nearest' },
      { name: 'npc/elizabeth-down', scaleMode: 'nearest' },
      { name: 'npc/musashi-down', scaleMode: 'nearest' },
      { name: 'npc/muhammad-down', scaleMode: 'nearest' },
      { name: 'npc/chen-down', scaleMode: 'nearest' },
      { name: 'npc/lauren-down', scaleMode: 'nearest' },
      { name: 'npc/phaser-down', scaleMode: 'nearest' },
      { name: 'npc/medic-walk', scaleMode: 'nearest' }, // 衛生兵ジュン(チュートリアル随行)の歩きシート6コマ(社長支給2026-10-11・旧4コマ medic-walk-0..3 から差し替え)
      // 衛生兵ジュンの倒れシート10コマ(社長支給2026-11-17「ジュンの倒れるアニメーション差し替え」・540×66・ESCORT_WALK_SHEETS で枠を切る)。
      // ステージ4の進軍NPCとして倒れる/起こされる時と、城ボスへの変身の前に倒れる時に使う(research/JUN_ESCORT.md)。
      // 旧3コマ(medic-fall-0..2・80×64)は読まない(原盤として public/ に残す)。切ったコマは同じ名前 npc/medic-fall-0..9 で引ける。
      { name: 'npc/medic-fall', scaleMode: 'nearest' },
      // ステージ7: 変身の前の人間のグレン(社長支給2026-11-25・立ち姿35×64/苦しむ51×65・原寸。research/GLEN_TRANSFORM.md)。
      // 2枚で数KBなので起動時常駐(遅延組に入れない)。
      { name: 'npc/glen-human-stand', scaleMode: 'nearest' },
      { name: 'npc/glen-human-suffer', scaleMode: 'nearest' },
      // エンディング(仮組み・ENDING_SCENE.md 演出仕様v2)。フィル歩行3コマ+救護6コマ+倒れ兵士1枚
      // (受領2026-08-28。ドット等倍・下端=接地でトリム済み)。
      { name: 'npc/phill-walk-0', scaleMode: 'nearest' },
      { name: 'npc/phill-walk-1', scaleMode: 'nearest' },
      { name: 'npc/phill-walk-2', scaleMode: 'nearest' },
      { name: 'npc/phill-heal-0', scaleMode: 'nearest' },
      { name: 'npc/phill-heal-1', scaleMode: 'nearest' },
      { name: 'npc/phill-heal-2', scaleMode: 'nearest' },
      { name: 'npc/phill-heal-3', scaleMode: 'nearest' },
      { name: 'npc/phill-heal-4', scaleMode: 'nearest' },
      { name: 'npc/phill-heal-5', scaleMode: 'nearest' },
      { name: 'npc/soldier-fallen-0', scaleMode: 'nearest' },
      // エンディング爆撃の弾(受領2026-08-29・ENDING_SCENE.md 演出仕様v3)。64×256・弾頭が下・
      // 上部に速度線焼き込み・下端=着弾点(anchor 0.5,1)。
      { name: 'fx/ending-bomb', scaleMode: 'nearest' },
      // しゃがみ兵士(受領2026-08-29・片膝・**素材は右向き**=使用側で左向きへ反転)。224×256・内容bboxトリム済み。
      { name: 'npc/soldier-watch-0', scaleMode: 'nearest' },

      // ステージ別(廃都/雪原)の散布オブジェクト。詳細イラスト調なので linear で滑らかに縮小。
      ...Object.values(STAGE_PROPS).flat().map((p) => ({ name: p.tex, scaleMode: 'linear' as const })),
      // ステージ3(廃都)専用の敵絵(アトラス敵を見た目で差し替え)。アトラス敵と同じピクセル調=nearest。
      // ★zombie/bat/skeleton/plant/ghost はここから外した(バッチ4・v0.25.2898)。
      // ENEMY_VARIANT_SETS(utils/enemyVariant.ts)が enemyTexKey で stage3/4/5 より先に引かれるため、
      // この5種のステージ別絵は表示不能だった(検証済み・旧素材は削除済み)。
      // ★werewolf/reaper も外した(v0.25.2901・全ステージ共通 `werewolf-common`/`reaper-common` へ移行)。
      ...['giantbat']
        .map((t) => ({ name: `stage3-enemies/${t}`, scaleMode: 'nearest' as const })),
      // ステージ4(雪原)専用の敵絵(既存9種の差し替え)。詳細イラスト調なので linear で滑らかに縮小。
      // ★lich はここから外した(v0.25.2897・全ステージ共通の新絵 `lich-common` へ移行。旧素材は削除済み)。
      // ★zombie/bat/skeleton/plant/ghost も外した(バッチ4・v0.25.2898・理由は上のstage3コメント参照)。
      ...['giantbat']
        .map((t) => ({ name: `stage4-enemies/${t}`, scaleMode: 'linear' as const })),
      // ステージ5(対変異体防衛本部)専用の敵絵(社長提供シート2026-07-16・ステージ1と同配置の9種)。
      // ピクセルアート調なのでアトラス敵/stage3と同じ nearest。lich は同上で共通絵へ移行。
      // ★zombie/bat/skeleton/plant/ghost も外した(バッチ4・v0.25.2898・理由は上のstage3コメント参照)。
      ...['giantbat']
        .map((t) => ({ name: `stage5-enemies/${t}`, scaleMode: 'nearest' as const })),

      // M8改(§5.9): ソフト系3クラスは linear(+下のローダでmipmapON)。それ以外は従来nearest。
      ...playerWalkNames.map((name) => ({ name, scaleMode: (isSoftClassSprite(name) ? 'linear' : 'nearest') as 'linear' | 'nearest' })),

      // 裏ボス(深層域の隠しボス)。詳細イラスト調なので linear で滑らかに縮小。
      // 名前=EnemyType と一致させ、drawEnemy の getTexture(e.type) で解決する。
      // トール(ステージ5)はドット絵タッチの素材なので、他の裏ボス(linear)と違い nearest で
      // ピクセルの輪郭を保つ(hunterと同じ扱い)。
      // ゲート2ボス(§5.21-追補8): ミゲル(大天使)。詳細イラスト調なので他の裏ボス(mimir等)と同じ
      // linear で滑らかに縮小。名前=EnemyType と一致=drawEnemy の getTexture(e.type) で解決。
      // ミゲルの剣(横払い用ビジュアル)。miguel-sword.png は既に透過済み(色キー不要・
      // thor-katanaと違いloadKeyedを使わない・通常のstandalone読み込みでOK)。詳細イラスト調なのでlinear。
      { name: 'miguel-sword', scaleMode: 'linear' as const },
      // ゲート2ボス(ステージ3): ジブリル(天使)。ミゲルと同じ扱い(詳細イラスト調=linear・名前=EnemyType一致)。
      { name: 'jibril', scaleMode: 'nearest' as const } /* v0.25.2924 ドット化 */,
      // ジブリルの武器=ランタン(ミゲルのmiguel-swordに相当する別武器スプライト・透過済み・linear)。
      { name: 'jibril-lantern', scaleMode: 'linear' as const },
      // ゲート2ボス(ステージ4): ラフィ(天使)。ミゲル/ジブリルと同じ扱い(linear・名前=EnemyType一致)。
      // ラフィの武器=骨刃(別武器スプライト・透過済み・linear)。振り演出は武器の使い方受領後に追加。
      { name: 'rafi-blade', scaleMode: 'linear' as const },
      // PACING_PUZZLE.md §6.28-0★/§6.28-16/§6.28-17〜19(バッチM52・ロットL1): 天使ボス4〜6体目
      // (ウリ/スリィエル/アクラシエル)+専用武器絵。ミゲル/ジブリル/ラフィと同じ扱い(詳細イラスト調=
      // linear・名前=EnemyType一致=drawEnemyのgetTexture(e.type)で解決)。振り演出はL2の担当。
      { name: 'uri', scaleMode: 'nearest' as const } /* v0.25.2924 ドット化 */,
      { name: 'uri-sword', scaleMode: 'linear' as const },
      { name: 'suriel', scaleMode: 'nearest' as const } /* v0.25.2924 ドット化 */,
      { name: 'suriel-ring', scaleMode: 'nearest' as const } /* 社長指示2026-11-09「ドット絵に差し替え」(金環・スリィエルの環・フィルの輪投げで共通) */,
      { name: 'acrasiel', scaleMode: 'nearest' as const } /* v0.25.2926 ドット化 */,
      { name: 'acrasiel-spear', scaleMode: 'linear' as const },
      // PACING_PUZZLE.md §10(EXボス「フィル(変異体)」バッチ1): 本体絵phill.png(768×1024・
      // 詳細イラスト調)を取り込み。テクスチャキー='phill'(EnemyType='phillboss'とは名前が違う=
      // PHILL銃と衝突回避のため。enemyTexKeyでphillboss→'phill'へマップする)。
      // バッチ3(§10-4/§10-12#12): 羽(左右×3対=804×1024の2列×3行シート・pixiSceneでスライス)。
      // バッチ3(§10-10): 羽の物理攻撃(技3/4/5)の武器スプライト(436×512)。
      { name: 'phill-wing-attack', scaleMode: 'linear' as const },
      // バッチ3(§10-11/§10-13/§10-14#11): 羽根散弾(技14=判定あり)+撒き羽根(判定ゼロ・花びら型)の
      // 共通素材(264×256)。
      { name: 'fx/phill-feather', scaleMode: 'linear' as const },
      // 予告円の「輪」(社長支給素材 A-1・v0.25.2395)。グレースケール+透過で、ゲーム側が tint で
      // 赤(危険)/青白(硬直)に染める。全ボスの円テレグラフで使い回す共通部品なので `fx/` 配下に置く。
      // 縮小して使う(512→直径108〜260)ので linear。
      { name: 'fx/telegraph-ring', scaleMode: 'linear' as const },
      // 爆発の6コマflipbook(社長支給ドット素材v0.25.3283「爆発 全部用」・324×264×6・透過済み)。
      // 全ての爆発(手榴弾/タレット/ドローン/地雷/処刑の爆発/ボムカウンター等)がこれを使う。
      { name: 'fx/explosion-0', scaleMode: 'nearest' as const },
      { name: 'fx/explosion-1', scaleMode: 'nearest' as const },
      { name: 'fx/explosion-2', scaleMode: 'nearest' as const },
      { name: 'fx/explosion-3', scaleMode: 'nearest' as const },
      { name: 'fx/explosion-4', scaleMode: 'nearest' as const },
      { name: 'fx/explosion-5', scaleMode: 'nearest' as const },
      // グレネード弾(社長支給ドット素材v0.25.3290・56×56)。手榴弾+グレネードガン(武器庫限定)の弾。
      { name: 'fx/grenade-ball', scaleMode: 'nearest' as const },
      // 社長支給2026-09-07: クロスボウ(handgun-t1-crossbow)の矢。**右向きの絵**なので
      // 描画側で進行方向へ回す(pixiSceneのdrawProjectile)。火薬の弾ではないので通常の弾の絵にしない。
      { name: 'fx/arrow', scaleMode: 'nearest' as const },
      // 魔法陣ホログラム(社長支給v0.25.3338・紫マゼンタ・304×264/コマ)。3アニメ:
      // holo-circle 0-7=出現魔法陣(warp着地/volleyの構え/異常動作・用途は§7裁定待ち。
      // §6.38 v9で賞金首の起床演出からは撤去=現在は他用途のため予約のみ・未使用でも登録は残す)
      // holo-scan   0-6=分析画面(ボスに半透明で被せるスキャン演出)
      // holo-mini   0-5=簡易出現(召喚・設置・瞬間移動ワープ等の頻用軽量枠・社長指示)
      ...Array.from({ length: 8 }, (_, i) => ({ name: `fx/holo-circle-${i}`, scaleMode: 'nearest' as const })),
      ...Array.from({ length: 7 }, (_, i) => ({ name: `fx/holo-scan-${i}`, scaleMode: 'nearest' as const })),
      ...Array.from({ length: 6 }, (_, i) => ({ name: `fx/holo-mini-${i}`, scaleMode: 'nearest' as const })),
      // スキルアイコンの1枚シート(社長支給・React側メニューと同じ素材)。v0.25.3623:
      // 弁慶のCD明け頭上マーク(旧「閃き」テキスト)がここから該当マスを切り出して使う。
      { name: 'skill/skills-sheet', scaleMode: 'nearest' as const },
      // 単眼(社長支給v0.25.3340・紫・352×328)。各天使のgaze系「構え=目の発光」予兆に流用する
      // (スリィエル/アクラシエルのgaze等・配線は予兆バッチで)。
      { name: 'fx/angel-eye', scaleMode: 'nearest' as const },
      // 賞金首・遠距離型(砲手)本体(社長支給v0.25.3347・592×800)。バス停と同化した個体。
      // §7-9の賞金首3種の1体目。実装(スポーン/AI/体勢)は賞金首バッチで。
      // 賞金首・近接型(決闘者)本体(社長支給v0.25.3351・520×512)。触手の下半身を引きずる個体。
      { name: 'bounty-melee', scaleMode: 'nearest' as const },
      // 賞金首・バランス型(教官)本体(社長支給v0.25.3352・膝立ちで巨大な錨を持つ個体)。これで3種完備。
      { name: 'bounty-balance', scaleMode: 'nearest' as const },
      // 賞金首・イレギュラー種「舞妓(変異)」本体(社長支給v0.25.3356・4本腕の舞妓)。4種完備。
      // 舞妓の武器=手毬(社長支給v0.25.3359・248×256・花柄の毬)。舞妓の周りを飛び回り技を再現する
      // オービット武器スプライト(遠距離技も乱舞も毬が飛ぶ・§6.38 v5)。
      { name: 'bounty-maiko-temari', scaleMode: 'nearest' as const },
      // バス停(変異)の武器=もぎ取った停留所標識(社長支給v0.25.3361・160×256・血染めの丸標識+柱)。
      // 用途の割当は§6.38武器素材台帳(裁定待ち分は追記)。
      { name: 'bounty-ranged-sign', scaleMode: 'nearest' as const },
      // 馬乗り(変異)の武器=ワイヤー鞭(社長支給v0.25.3363・248×384・ケーブルを編んだ長鞭)。
      // 用途の割当は§6.38武器素材台帳。
      { name: 'bounty-melee-whip', scaleMode: 'nearest' as const },
      // 鋏(変異)の武器=巨大な血染めの裁ち鋏(社長支給v0.25.3365・392×256)。これで武器素材4本完備。
      // 用途の割当は§6.38武器素材台帳。
      // ★v0.25.3577: 鋏は1枚絵→刃2枚(社長支給・右の丸=ピボットで連結し実開閉する)
      { name: 'bounty-balance-blade-0', scaleMode: 'nearest' as const },
      { name: 'bounty-balance-blade-1', scaleMode: 'nearest' as const },
      // 桜の花びら(社長支給v0.25.3368・148×128・花弁1枚)。舞妓の全技を貫く装飾粒子=
      // 水鳥乱舞の花吹雪/手毬打ちヒット/型切替の舞い直し。回転・散らし・量産はエンジン側(§6.38)。
      { name: 'fx/petal-0', scaleMode: 'nearest' as const },
      // 金箱(社長支給v0.25.3369・424×256・金+黒の重厚チェスト・閉)。賞金首討伐の報酬pickup(§6.38 B3)。
      // 開き絵が届いたら gold-chest-open として追加登録する。
      { name: 'gold-chest', scaleMode: 'nearest' as const },
      // 鞭のしなりスミア3コマ(社長支給v0.25.3372・各456×264・赤)。馬乗り(変異)の3段コンボ/突進の
      // 振り軌跡: 0=小さいC字 → 1=S字のしなり → 2=直線の振り抜き(§6.38発注リスト④)。
      { name: 'fx/whip-smear-0', scaleMode: 'nearest' as const },
      { name: 'fx/whip-smear-1', scaleMode: 'nearest' as const },
      { name: 'fx/whip-smear-2', scaleMode: 'nearest' as const },
      // 鋏の交差閃3コマ(社長支給・v0.25.3422で取り込み漏れを回収・各304×264・X字の二重閃)。
      // 鋏(変異)の薙ぎ・跳びかかり命中用(§6.38発注リスト⑤)。0=小→2=大の順。
      { name: 'fx/scissor-x-0', scaleMode: 'nearest' as const },
      { name: 'fx/scissor-x-1', scaleMode: 'nearest' as const },
      { name: 'fx/scissor-x-2', scaleMode: 'nearest' as const },
      // 鋏の交差閃3コマ(社長支給v0.25.3375・各304×264・赤)。鋏(変異)の薙ぎ・跳びかかり命中:
      // 0=二筋の走り → 1=X交差 → 2=Xバースト(§6.38発注リスト⑤=これで発注素材オール受領)。
      { name: 'fx/scissor-x-0', scaleMode: 'nearest' as const },
      { name: 'fx/scissor-x-1', scaleMode: 'nearest' as const },
      { name: 'fx/scissor-x-2', scaleMode: 'nearest' as const },
      // 予告帯の意匠(社長支給素材 A-2・v0.25.2396)。同じくグレースケール+透過で tint 着色。
      // 帯は技ごとに縦横比が違う(薙ぎ払い3.9:1 / 噛みつき1.2:1 / のしかかり2.1:1)ので伸縮前提=linear。
      { name: 'fx/telegraph-band', scaleMode: 'linear' as const },
      // 斬撃の弧(社長支給素材 D-1・v0.25.2400)。「振った瞬間」の絵。tintで着色・伸縮して使う=linear。
      { name: 'fx/slash-arc', scaleMode: 'linear' as const },
      // 銃口フラッシュ(社長支給素材 C-1・v0.25.2401)。発砲の一瞬だけ出す。tint着色・縮小=linear。
      { name: 'fx/muzzle-flash', scaleMode: 'nearest' as const }, // v0.25.2931 ドット版_70(白い閃光・旧素材と同構図なので無加工)
      // 爪痕(社長支給素材 D-2・v0.25.2402)。claw-mark=中央の1本を切り出したもの(判定1つに1枚貼る用)。
      // claw-marks=3本まとめ(1振りぶんの爪跡。今は未使用だが将来の「爪の弧」用に登録だけしておく)。
      { name: 'fx/claw-mark', scaleMode: 'linear' as const },
      // 血溜まり(社長支給素材 E-5・v0.25.2403)。512角×4コマの横並び(2048×512)を1枚で登録し、
      // コマの切り出しは pixiScene 側で行う(着弾→最大→波打つ→乾いて縮む)。
      { name: 'fx/blood-pool', scaleMode: 'linear' as const },
      // 砂埃(社長支給素材 B-0・v0.25.2404)。512角×4コマの横並び。血溜まりと同じくコマ切りはpixiScene側。
      // 色を焼き込んでいないので、ステージごとにtintで土/雪/灰へ振れる(1枚で全ステージ)。
      { name: 'fx/dust', scaleMode: 'linear' as const },
      // 衝撃波(社長支給素材・v0.25.2414/絵はv0.25.2929でドット版へ)。**判定が直線の帯なのに絵が
      // 「振っただけ」で終わる技**に、帯の上を走らせて「どこまで届くか」を絵で伝える(社長指示)。
      // 416×256・進行方向=右(尖った先端が右)。帯の長さに合わせて横だけ伸縮+任意角回転するので
      // ドット絵でも linear のまま(nearestだと伸縮のたびに拾う画素が変わってチラつく)。
      { name: 'fx/shockwave', scaleMode: 'linear' as const },
      // ── バッチ FX-V3V4(research/FX_GAP_LEDGER.md): 「物理の絵」+砂埃バリエーション+地割れ ──
      // 全て社長支給。**表示は素材の数分の1に縮む**(例: 地割れ 512→直径~380 / 拳 512→~100)ので、
      // 他の支給FX(telegraph-ring/band・slash-arc・blood-pool・dust・shockwave)と同じく linear
      // (この倍率で nearest にすると縮小のたびに拾う画素が変わってチラつく)。
      // 1MB級だった素材は取り込み時に長辺512(触手のみ1024)へ縮小済み=デコード後のメモリを抑える
      // (v0.25.2166の教訓: 先読み総量がiOSのメモリ天井を押し上げる)。
      { name: 'fx/bite-jaw-upper', scaleMode: 'linear' as const }, // 噛みつき: 上顎(歯先が下端)
      { name: 'fx/bite-jaw-lower', scaleMode: 'linear' as const }, // 噛みつき: 下顎(歯先が上端)
      { name: 'fx/claw-swipe', scaleMode: 'linear' as const },     // 爪の一振り(残像付き・爪先が右端)
      { name: 'fx/wing-swipe', scaleMode: 'linear' as const },     // 翼の薙ぎ(付け根が左寄り)
      // 三連射(stage-5固有技・v0.25.2939社長支給)。3方向それぞれに対応した銃。銃口が右端。
      // 撃つ向きへ**回転する**ので、偶像の拳(ドット版)と同じく linear を使う
      // (nearest だと回転のたびに拾う画素が変わってチラつく)。
      { name: 'fx/boss-gun-1', scaleMode: 'linear' as const },     // 左(短い銃)
      { name: 'fx/boss-gun-2', scaleMode: 'linear' as const },     // 右(中くらい)
      { name: 'fx/boss-gun-3', scaleMode: 'linear' as const },     // 中央=三拍目(長い銃)
      { name: 'fx/breath-sparkle', scaleMode: 'nearest' as const },// v0.25.3042: 冷気ブレス追従のキラキラ粉雪(社長支給・回転しないのでnearest)
      // v0.25.3114(社長支給): 軍隊(変異・stage-5)の薙ぎ払い=牽引式の大砲。**素材は左向き**(砲口が左端)。
      // 撃つ向きへ回転するので銃と同じく linear(nearest だと回転のたびに拾う画素が変わってチラつく)。
      { name: 'fx/boss-cannon', scaleMode: 'linear' as const },
      // v0.25.3119(社長支給): グレン(stage-7)の薙ぎ払い=地面から生える赤い結晶。氷塊(skadi-ice-block)と
      // **同じ使い方**(帯に沿って小→大に並べる)なので、scaleMode も氷塊に揃える(ほぼ回さない絵)。
      { name: 'fx/glen-crystal', scaleMode: 'nearest' as const },
      // v0.25.3122(社長指示・**素材は後で支給**): 虚無の三唱の3コマ。赤い判定円(直径520px)いっぱいに
      // 貼るので、縮小のチラつきを避けて linear。**口だけ先に開けておく**=ファイルを
      // `public/sprites/fx/nihil-1.png`(〜3)へ置いた瞬間に出る。未配置の間はロードに失敗して
      // getTexture=null → 描画を丸ごとスキップする(ローダは1枚ずつ失敗を握りつぶす設計)。
      { name: 'fx/nihil-1', scaleMode: 'linear' as const },
      { name: 'fx/nihil-2', scaleMode: 'linear' as const },
      { name: 'fx/nihil-3', scaleMode: 'linear' as const },
      { name: 'fx/vine-whip-0', scaleMode: 'nearest' as const },       // v0.25.3088: 樹木管理員の蔓ムチ(溜め5コマ)
      { name: 'fx/vine-whip-1', scaleMode: 'nearest' as const },
      { name: 'fx/vine-whip-2', scaleMode: 'nearest' as const },
      { name: 'fx/vine-whip-3', scaleMode: 'nearest' as const },
      { name: 'fx/vine-whip-4', scaleMode: 'nearest' as const },
      { name: 'fx/vine-whip-full', scaleMode: 'nearest' as const },   // v0.25.3088: 同・伸び切り1枚
      { name: 'fx/glide-branch', scaleMode: 'nearest' as const },     // v0.25.3099: 滑空の溜め(枝+舞う葉・社長支給)
      { name: 'fx/tentacle-reach', scaleMode: 'linear' as const }, // 伸びる触手(根元が左端・先端が右端)
      { name: 'fx/idol-fist', scaleMode: 'linear' as const },      // 偶像の拳(ナックルが下端=突く向き)。v0.25.2935ドット版・回転するのでlinear維持
      { name: 'fx/plant-seed', scaleMode: 'linear' as const },     // 種そのもの(植物の敵弾スプライト)
      // 近接ヒットの炸裂(社長支給の実写VFX・15コマ・176×176)。実写の縮小なので linear。
      // ★`?mhit=0` の時は**読み込みごと省く**(v0.25.4349)。切り分けで「絵を出さない」だけでは
      // メモリは減らないので、端末が落ちる原因かどうかを試せなかった。
      ...(FX_SKIP_MELEE_HIT ? [] : Array.from({ length: 15 }, (_, i) => ({ name: `fx/melee-hit-${String(i).padStart(2, '0')}`, scaleMode: 'linear' as const }))),
      { name: 'fx/dust-puff', scaleMode: 'linear' as const },      // 砂埃バリエーションA(もこもこの塊)
      { name: 'fx/dust-ring', scaleMode: 'linear' as const },      // 砂埃バリエーションB(放射状のリング)
      { name: 'fx/ground-crack', scaleMode: 'linear' as const },   // 地割れ(着地衝撃の床。分類②)
      // FX-V2c(裏ボス便2・v0.25.2985): 突進の風圧。ドット絵だが向きに合わせて連続回転+伸縮するため、
      // idol-fist/boss-gun-*と同じ理由でlinear(nearestだと回転・伸縮のたびに拾う画素が変わりチラつく)。
      { name: 'fx/dash-wind', scaleMode: 'linear' as const },
      // FX-V2d(裏ボス便3・v0.25.2989): coilの胴体(横一直線にうねる大蛇の胴)。dash-windと同じ理由
      // (帯に合わせて回転+非一様伸縮するため)でlinear。
      { name: 'fx/jorm-coil-body', scaleMode: 'linear' as const },
      // PACING_PUZZLE.md §14-2①(伐採人・logger): チェーンソー武器(構え〜薙ぎで回転する)。
      // ★検収監査の補修(v0.25.4009・群3項目8): ドット絵の敵素材(hunter/idol等)はnearestが
      // 標準作法(社長指示)。回転時のチラつきよりドット絵の統一が優先=nearestへ変更
      // (旧linearの「回転のたびに拾う画素が変わるnearestのチラつきを避ける」判断は撤回)。
      { name: 'reaper-chainsaw', scaleMode: 'nearest' as const },
      // ハンター変異体(イベント敵)。名前=EnemyType と一致=drawEnemy の getTexture(e.type) で解決。
      // ドット絵タッチなので nearest(全ステージ共通の1枚絵・透過済み)。
      { name: 'hunter', scaleMode: 'nearest' as const },
      // stage-2隠しボス「idol」(§6.28-20)。ドット絵タッチの素材なのでhunter/thorと同じnearest
      // (武器=ハンドガンは本体絵に描き込み済みなので別武器スプライトは無い)。
      // 見た目2種以上を持つ敵の新アート(bat/skeleton…社長支給)。**全ステージ共通**なので
      // stage3/4/5 のステージ別 <type>.png より優先される(解決は pixiScene.enemyTexKey)。
      // 表は `utils/enemyVariant.ts` の1箇所。ここは取りこぼさないよう表から生成する。
      ...ALL_VARIANT_TEXTURES.map((name) => ({ name, scaleMode: 'nearest' as const })),
      // ★敵の歩きシート(社長支給2026-09-20)。表は `utils/enemyWalkSheet.ts` の1箇所。
      // ★**アスペクトは登録しない**(下の regAspect ループに入れない)——登録すると歩きシートの
      // 縦横比で `enemyHitStrip`(当たり判定)が動く。判定は立ち絵のまま据え置く。
      // ★★**ボス級のシートはここに入らない**(社長指示2026-09-24「乗せて」)。上の `DEFERRED_SPRITE_GROUPS`
      //   の `enemySheets` 組へ回り、**描こうとした瞬間に網が読む**。割り方は `SHEET_RESIDENCY`。
      ...EAGER_ENEMY_SHEETS.map((s) => ({ name: s.sheet, scaleMode: 'nearest' as const })),
    ];

    // ステージ1セット(アトラスの敵/ピックアップ/木)のドット絵上書き名。後段で使うが、
    // ローディング%の総数登録(下の loadProgressBegin)に個数が要るためここで定義。
    // ★zombie/bat/skeleton/plant/ghost はここから外した(バッチ4・v0.25.2898・stage3/4/5と同じ理由=
    // ENEMY_VARIANT_SETSがenemyTexKeyで先に引かれるため表示不能。旧atlas-px2素材は削除済み)。
    // ★表は `utils/atlasPxOverrides.ts` の1箇所(v0.25.4572)。ローダと検査が同じ表を読む
    //   ——この上書きは「素材は `atlas-px2/` なのにキーは `<名前>` だけ」という**別名**を作るので、
    //   立ち絵の実在を見る検査が表を知らないと、正しい名前でも落ちる。
    const atlasPxNames = ATLAS_PX2_OVERRIDES;

    // ローディング%(社長指示v0.25.1776): このローダが読むファイル総数を先に一括登録する
    // (atlas 1 + standalone + 色キー5 + atlas-px上書き + 単発3=tree-new2/tree-snow/castle-church)。
    // 完了カウントは loadOne / loadKeyed の finally が1ずつ進める。
    loadProgressBegin(1 + standalone.length + 5 + atlasPxNames.length + 18); // +18=tree-forest-a/b/c/tree-city-a/b/c/tree-snow-a/b/c/tree-new2/tree-snow/castle-church/glen-boss/glen-boss2/glen-boss2-parts/glen-boss2-part0-anim/glen-boss2-part1-anim/glen-boss2-anim

    // 1アセットのロード失敗が全体を巻き込まないよう個別に握りつぶす。失敗した絵は
    // 未登録(getTexture=null)になり、その描画だけスキップ/手続き描画にフォールバック。
    // 以前は Promise.all で1つでも失敗すると ready が永久に立たず画面が真っ暗になっていた。
    const loadOne = async (name: string): Promise<Texture | null> => {
      try {
        return await Assets.load(spritePath(name));
      } catch (e) {
        console.warn(`[pixiTextures] failed to load sprite "${name}":`, e);
        return null;
      } finally {
        loadProgressDone();
      }
    };

    // ステージ5の敵絵の「白い縁」対策(社長指示v0.25.2664「縁を透過半分とかで誤魔化しといて」)。
    //
    // ★実測(2026-08-01・全10枚): この素材のαは**2段しか無い**(α65-128 と α129-192。
    // 完全不透明が縁に接する画素は0=硬い境界が無い)。そして**外側の段(α65-128)だけ色が明るい**
    // (平均RGB≈(120,116,116) / 内側の段は≈(42,37,36))。**この明るい半透明リングが白縁の正体。**
    // 暗いステージ5の背景に薄いグレーの輪が乗るので「白く縁取られて見える」。
    //
    // 直し: **外側の段のαだけ弱める**(内側は触らない=シルエットを痩せさせない)。
    // **支給されたPNGそのものは加工しない**(このプロジェクトの作法)。読み込み時にcanvasで焼き直すだけ。
    // 生調整 `?s5edge=` (0〜1の倍率):
    //   **`1` = 無効**(元の見た目へ即復帰) / **`0` = 外側の段を完全に消す** / 既定 = **0.25**。
    //   ※v0.25.2664時点のコメントは「`0` で無効」と書いていたが**誤り**。0は「全部消す」。
    const S5_EDGE_ALPHA_MAX = 128; // ここ以下のαを「外側の段」とみなす(実測の2段の境目)
    const S5_EDGE_MULT_DEFAULT = 0.25; // 社長「もうちょい削れる？」v0.25.2665(初出0.5からさらに半分)
    const s5EdgeMult = (() => {
      const raw = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('s5edge');
      if (raw == null) return S5_EDGE_MULT_DEFAULT;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 && n <= 1 ? n : S5_EDGE_MULT_DEFAULT;
    })();

    /** 半透明の外周だけαを弱めて登録する(白縁対策)。失敗したら素の読み込みへ落とす。 */
    const loadEdgeSoftened = async (name: string, scaleMode: 'nearest' | 'linear'): Promise<void> => {
      try {
        const img = new Image();
        await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = rej; img.src = spritePath(name); });
        const w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) return;
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const im = ctx.getImageData(0, 0, w, h);
        const d = im.data;
        for (let i = 3; i < d.length; i += 4) {
          const a = d[i];
          if (a > 0 && a <= S5_EDGE_ALPHA_MAX) d[i] = Math.round(a * s5EdgeMult);
        }
        ctx.putImageData(im, 0, 0);
        const tex = Texture.from(cv);
        tex.source.scaleMode = scaleMode;
        textures.set(name, tex);
      } catch (e) {
        console.warn(`[pixiTextures] failed to soften edge "${name}":`, e);
      } finally {
        loadProgressDone();
      }
    };

    // 紫ベタ背景の単体PNGを「左上隅の色をキーに透過」して登録(自動タレット絵など。背景未透過対策)。
    const loadKeyed = async (name: string, scaleMode: 'nearest' | 'linear' = 'nearest') => {
      try {
        const img = new Image();
        await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = rej; img.src = spritePath(name); });
        const w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) return;
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const im = ctx.getImageData(0, 0, w, h);
        const d = im.data;
        const kr = d[0], kg = d[1], kb = d[2]; // 左上隅 = 背景(紫)を基準色に
        const tol2 = 80 * 80;
        for (let i = 0; i < d.length; i += 4) {
          const dr = d[i] - kr, dg = d[i + 1] - kg, db = d[i + 2] - kb;
          if (dr * dr + dg * dg + db * db <= tol2) d[i + 3] = 0;
        }
        ctx.putImageData(im, 0, 0);
        // 画面での大きさに対して大きすぎる絵は、透過を済ませた後に縮めた写しにする(KEYED_SHRINK・原盤は public/ のまま)。
        let srcCanvas: HTMLCanvasElement = cv;
        const div = KEYED_SHRINK[name];
        if (div && div > 1) {
          const c2 = document.createElement('canvas');
          c2.width = Math.max(1, Math.round(w / div)); c2.height = Math.max(1, Math.round(h / div));
          const ctx2 = c2.getContext('2d');
          if (ctx2) {
            ctx2.imageSmoothingEnabled = true;
            ctx2.imageSmoothingQuality = 'high';
            ctx2.drawImage(cv, 0, 0, c2.width, c2.height);
            srcCanvas = c2;
          }
        }
        const tex = Texture.from(srcCanvas);
        tex.source.scaleMode = scaleMode;
        textures.set(name, tex);
      } catch (e) {
        console.warn(`[pixiTextures] failed to color-key "${name}":`, e);
      } finally {
        loadProgressDone();
      }
    };

    await Promise.all([
      // アバターの頭頂キャッシュ(上記参照)。standaloneの読み込みとは独立(loadProgressの総数計算に
      // 影響させないため loadProgressDone は呼ばない=読み込み%バーの分母はここまでの計算のまま)。
      measureAllAvatarHeadTops(),
      // アトラス(敵/木/一部拾い物)。読めたらフレームを切り出す。失敗時はその絵だけ欠落。
      (async () => {
        const atlas = await loadOne('atlas');
        if (!atlas) return;
        atlas.source.scaleMode = 'nearest';
        for (const [name, [sx, sy, sw, sh]] of Object.entries(ATLAS_RECTS)) {
          textures.set(
            name,
            new Texture({ source: atlas.source, frame: new Rectangle(sx, sy, sw, sh) })
          );
        }
      })(),
      ...standalone.map(async ({ name, scaleMode }) => {
        // ステージ5の敵絵だけは、明るい半透明の外周を弱めてから登録する(白縁対策・上の loadEdgeSoftened)。
        // `?s5edge=1` を指定した時は素の読み込みに戻る(元の見た目へ即復帰できる安全弁)。
        if (s5EdgeMult < 1 && name.startsWith('stage5-enemies/')) {
          await loadEdgeSoftened(name, scaleMode === 'linear' ? 'linear' : 'nearest');
          return;
        }
        const loaded = await loadOne(name);
        if (!loaded) return;
        // なめらかなぼかしの絵は、読み込んだ直後に縮めた写しへ置き換える(SHRINK_ON_LOAD・原盤は public/ のまま)。
        const tex = SHRINK_ON_LOAD[name] ? shrinkLoadedTexture(loaded, spritePath(name), SHRINK_ON_LOAD[name]) : loaded;
        if (scaleMode) tex.source.scaleMode = scaleMode;
        // M8改(§5.9): ソフト系3クラスはミップマップONで縮小を均一に(linearと併用)。
        if (isSoftClassSprite(name)) tex.source.autoGenerateMipmaps = true;
        // 基準幅超のクラス立ち絵=取込み規約(÷Nドット保持焼き)を通っていない規格外素材の疑い。
        // 旧v0.25.1763-1765の「自動でlinear+mipmap縮小」は滲みの原因だったため撤去(v0.25.1769)。
        // 警告だけ出して従来どおり描く(壊さない)。正しくは import-player-sprites.mjs --dot N で焼き直す。
        if (isClassSpriteName(name) && tex.width > PLAYER_ART_BASE_W) {
          console.warn(`[sprites] ${name}: 幅${tex.width}px>基準${PLAYER_ART_BASE_W}px。ドット保持焼き(--dot)を通していない素材の疑い`);
        }
        textures.set(name, tex);
        // 松明(社長支給・炎つき3コマの横並び1枚)。**画像は加工せず、枠だけ切って登録**する
        // (社長指示v0.25.2640「切り出さないで」)。アトラスと同じ作法=同じ source を共有する
        // サブテクスチャなので、追加のメモリもデコードも発生しない。
        const walkFrames = ESCORT_WALK_SHEETS[name];
        if (walkFrames) {
          const fw = Math.floor(tex.width / walkFrames);
          for (let i = 0; i < walkFrames; i++) {
            textures.set(`${name}-${i}`, new Texture({ source: tex.source, frame: new Rectangle(i * fw, 0, fw, tex.height) }));
          }
        }
        if (name === FLAME_SHEET) {
          for (let i = 0; i < FLAME_FRAMES; i++) {
            textures.set(`${FLAME_SHEET}-${i}`, new Texture({
              source: tex.source,
              frame: new Rectangle(i * FLAME_FRAME_W, 0, FLAME_FRAME_W, tex.height),
            }));
          }
        }
      }),
    ]);

    // 自動タレット(紫背景未透過)を色キーで透過して登録。
    // スケボー(投擲用)も白背景未透過なので同じ色キー透過(左上=白を抜く。黒デッキ/黄ホイールは残る)。
    // トールの刀(横払い/突き用・社長提供)も紫背景なので同様に色キー透過。詳細イラスト調なのでlinear。
    // ※叫喚型(screamer)はここに居たが、新素材が透過済みになったので変異体テーブル経由の
    //   通常ロードへ移した(v0.25.2882)。旧 screamer.png(2.1MB/1254角)は v0.25.2883 で削除済み。
    // 引き雲(遠景層)用の上下端フェード版(社長報告v0.25.3020「遠景近くに変な線」対策)。
    // 素材は最上段(row0)まで雲ドットがある(実測: 全168行中、透明なのは下端4行だけ)。遠景層は
    // 帯の上端が空の途中に見えるため、そこで雲がスパッと切れ、ぼかし(v0.25.3018)が乗ると
    // 横一直線のスジになる。**支給PNGは加工しない**(この節の作法)——読み込み時に上から35%を
    // 線形αフェードした別名テクスチャを焼いて登録する。
    // ★v0.25.3049(社長特定「これ全ステージだ。遠景の雲が犯人です」): 下端も同じ機構で線が出ていた。
    // 下端の透明は4行しかなく(下端付近でも半不透明の雲ドットが残る)、遠景層の帯の下端は地平線
    // (farH)ちょうどに来るため、雲が下端でスパッと切れる+ぼかしの矩形クリップで**地平線に横一線**が
    // 全ステージで出る。下から18%も線形αフェードして両端とも空に溶かす(テクスチャ名は従来のまま)。
    const loadTopFadedCloud = async () => {
      try {
        const img = new Image();
        await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = rej; img.src = spritePath('zoom-cloud'); });
        const w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) return;
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const im = ctx.getImageData(0, 0, w, h);
        const d = im.data;
        const fadeRows = Math.max(1, Math.round(h * 0.35));
        for (let y = 0; y < fadeRows; y++) {
          const k = y / fadeRows;
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4 + 3;
            d[i] = Math.round(d[i] * k);
          }
        }
        // ★v0.25.3049: 下端も18%を線形フェード(地平線に乗る帯の下端の横一線対策・上と同じ機構)。
        const fadeRowsB = Math.max(1, Math.round(h * 0.18));
        for (let y = h - fadeRowsB; y < h; y++) {
          const k = (h - 1 - y) / fadeRowsB;
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4 + 3;
            d[i] = Math.round(d[i] * k);
          }
        }
        ctx.putImageData(im, 0, 0);
        const tex = Texture.from(cv);
        tex.source.scaleMode = 'nearest';
        textures.set('zoom-cloud-topfade', tex);
      } catch (e) {
        console.warn('[pixiTextures] failed to top-fade "zoom-cloud":', e);
      }
    };

    await Promise.all([loadKeyed('turret-fixed'), loadKeyed('turret-omni'), loadKeyed('thor-katana'), loadTopFadedCloud()]);

    // ステージ1セット(アトラスの敵/ピックアップ/木)をドット絵で上書き(社長指示)。
    // atlas 切り出しの後に textures.set で確実に置換。ドット絵なので nearest。
    await Promise.all(atlasPxNames.map(async (n) => {
      const t = await loadOne(`atlas-px2/${n}`);
      if (t) { t.source.scaleMode = 'nearest'; textures.set(n, t); }
    }));
    // ステージ3(廃都)用の木=ドット絵の葉付き木(syncTrees が farBackdrop で出し分け)。既定 'tree' は枯れ木(stage1)。
    const cityTree = await loadOne('tree-new2');
    if (cityTree) { cityTree.source.scaleMode = 'nearest'; textures.set('tree-city', cityTree); }
    // ステージ4(雪原)用の木=雪化粧の針葉樹(社長提供・透過済み)。syncTrees が farBackdrop==='snow' で出し分け。
    const snowTree = await loadOne('tree-snow');
    if (snowTree) { snowTree.source.scaleMode = 'nearest'; textures.set('tree-snow', snowTree); }
    // ステージ1・ステージ7の森/ステージ3の廃都/ステージ4の雪原の木=3本組(社長支給2026-11-21・ドット絵=nearest)。syncTrees が木の絵の種類で出し分け。
    for (const name of ['tree-forest-a', 'tree-forest-b', 'tree-forest-c', 'tree-city-a', 'tree-city-b', 'tree-city-c', 'tree-snow-a', 'tree-snow-b', 'tree-snow-c']) {
      const t = await loadOne(name);
      if (t) { t.source.scaleMode = 'nearest'; textures.set(name, t); }
    }
    // 廃教会(社長提供)。ステージ3(廃都)のフィナーレ拠点でのみ使用するため 'castle-church' の別キーで登録。
    // 以前は 'castle' を上書きしていたため全ステージ(ステージ1の城も)が教会になっていた→ syncCastle 側で
    // farBackdrop により出し分ける(city=教会 / その他=castle.png)。
    const church = await loadOne('castle-church');
    if (church) { church.source.scaleMode = 'nearest'; textures.set('castle-church', church); }
    // M7ボス=グレンの1枚絵(社長支給v0.25.1999・背景透過済み)。stage-7のgiantbatだけこの絵に差し替え(挙動はgiantbat流用)。
    // 詳細イラスト調なので linear(トールの刀と同方針)。
    const glenBoss = await loadOne('glen-boss');
    if (glenBoss) { glenBoss.source.scaleMode = 'linear'; textures.set('glen-boss', glenBoss); }
    // ラスボス第二形態(社長支給v0.25.2918)。本体1枚+連結パーツ3つ(1シート)。
    // 支給ファイルは加工せず、枠指定のサブテクスチャで切る(炎シートと同じ作法=追加デコード無し)。
    // 枠は透過アルファの実測(列の連結成分)。3つとも下端揃え=足元アンカーで置ける。
    const glenBoss2 = await loadOne('glen-boss2');
    if (glenBoss2) { glenBoss2.source.scaleMode = 'linear'; textures.set('glen-boss2', glenBoss2); }
    const glenParts = await loadOne('glen-boss2-parts');
    if (glenParts) {
      glenParts.source.scaleMode = 'linear';
      const frames: [number, number, number, number][] = [
        // ★v0.25.4584: シートを 792×264 → 198×66 へ解凍(1ドット=4×4pxで保存されていたのを1×1へ)。
        // 絵は1ドットも変わらないが**枠の座標は1/4になる**ので、ここも4で割ってある(旧値は右のコメント)。
        [2, 2, 61, 64],    // part0: 砲身(いちばん大きい)        旧 8,8,244,256
        [73, 11, 52, 55],  // part1: 中間の箱(=「真ん中」・最初に欠ける) 旧 292,44,208,220
        [142, 29, 46, 37], // part2: 尾の鉤爪(末端)              旧 568,116,184,148
      ];
      frames.forEach(([x, y, w2, h2], i) => {
        textures.set(`glen-boss2-part-${i}`, new Texture({ source: glenParts.source, frame: new Rectangle(x, y, w2, h2) }));
      });
    }
    // ★グレン第二形態のパーツのアニメ(社長支給2026-09-26・砲身と中間の箱の16コマ。尾の鉤爪は「追従するだけでいい」=静止のまま)。
    // 支給PNGは上の空き2行だけ落として公開(砲身 64×64 / 箱 65×64 ×16コマ・足元は全コマ最下行・中心も揃っている)。
    // 登録名は `glen-boss2-part-<パーツ>-f<コマ>`。無ければ描画は従来の静止絵へ落ちる。
    // ★グレン第二形態の本体のアニメ(社長支給2026-09-27「第二形態の本体」)。7コマ(支給 1876×202 → 全コマ空いていた
    // 上の7行だけ落として 268×195)。立ち絵(`glen-boss2` 256×210)と同じ向き・同じ背丈(重ねた倍率 0.93=枠の比 0.93)。
    // 登録名は `glen-boss2-f<コマ>`。無ければ従来の立ち絵へ落ちる。
    const glen2Anim = await loadOne('glen-boss2-anim');
    if (glen2Anim) {
      glen2Anim.source.scaleMode = 'linear';
      for (let k = 0; k < GLEN2_BODY_ANIM_FRAMES; k++) {
        textures.set(`glen-boss2-f${k}`, new Texture({ source: glen2Anim.source, frame: new Rectangle(k * GLEN2_BODY_FRAME_W, 0, GLEN2_BODY_FRAME_W, GLEN2_BODY_FRAME_H) }));
      }
    }
    for (const [part, fw] of [[0, 64], [1, 65]] as const) {
      const anim = await loadOne(`glen-boss2-part${part}-anim`);
      if (!anim) continue;
      anim.source.scaleMode = 'linear';
      for (let k = 0; k < GLEN_PART_ANIM_FRAMES; k++) {
        textures.set(`glen-boss2-part-${part}-f${k}`, new Texture({ source: anim.source, frame: new Rectangle(k * fw, 0, fw, 64) }));
      }
    }

    // v0.25.3043: 冷気ブレス本体(社長支給2枚目・指示「透明の余計な要素が多いのでトリミングして使って」)。
    // 支給PNGは加工せず、αの実測境界(x0〜664, y316〜388・左=根元)に2pxの余裕を足した枠で切って登録
    // (アトラス/グレンパーツと同じ作法=追加デコード無し)。
    const breathStream = await loadOne('fx/breath-stream');
    if (breathStream) {
      breathStream.source.scaleMode = 'nearest';
      textures.set('fx/breath-stream-trim', new Texture({ source: breathStream.source, frame: new Rectangle(0, 78, 167, 19) }));
    }

    // 敵スプライトのアスペクト(texH/texW)を登録(PHILLサークルの頭スナップを実描画に合わせる)。
    const regAspect = (key: string, texName: string) => {
      const t = textures.get(texName);
      if (t && t.width > 0) setEnemyArtAspect(key, t.height / t.width);
    };
    // ★zombie/bat/skeleton/plant/ghost はここから外した(バッチ4・v0.25.2898)。この5種は
    // ENEMY_VARIANT_SETS に載っており、下の一括登録ループが default/stage3/stage4/stage5 の
    // 4キー全てを variant 絵で上書きするため、ここでの登録は不要(旧ステージ別素材も削除済み)。
    for (const ty of ['giantbat']) {
      regAspect(`default:${ty}`, ty);                 // アトラス(森系)の敵絵
      regAspect(`stage3:${ty}`, `stage3-enemies/${ty}`); // 廃都(ステージ3)の敵絵
      regAspect(`stage4:${ty}`, `stage4-enemies/${ty}`); // 雪原(ステージ4)の敵絵
      regAspect(`stage5:${ty}`, `stage5-enemies/${ty}`); // 戦場(ステージ5)の敵絵
    }
    // ★全ステージ共通へ差し替えた敵は、アスペクトも全ステージ分のキーを上書きする
    // (旧ステージ別 <type>.png の縦横比が残っていると、頭スナップが実際の描画とズレる)。
    for (const [ty, set] of Object.entries(ENEMY_VARIANT_SETS)) {
      for (const pre of ['default', 'stage3', 'stage4', 'stage5']) regAspect(`${pre}:${ty}`, set[0]);
    }
    // ★lich の専用フォールバック/アスペクト再登録は削除(v0.25.2897)。変異体テーブル
    // (ENEMY_VARIANT_SETS)が全ステージ分のテクスチャ名とアスペクトを供給する。ここに旧
    // regAspect を残すと**変異体テーブルの一括登録より後に旧絵の縦横比で上書きし返す**
    // (screamer v0.25.2882 で踏んだ順序事故と同型)ため、行ごと消すのが正。
    regAspect('default:hunter', 'hunter'); // ハンター変異体(全ステージ共通の1枚絵)
    // ★screamer のアスペクトは ENEMY_VARIANT_SETS の一括登録(上)が入れる。ここで旧 `screamer`
    // (紫背景・1254角=アスペクト1.0)を再登録すると新素材(縦長)の頭スナップがズレるので置かない。
    // ★研究所ゾンビの立ち絵は遅延組(labActors)になったので、縦横比は**寸法表から**入れる(読み込みの有無で
    // 当たり判定の帯=enemyHitStrip が変わらないように。表と実物の一致は labActorArt.test.ts が見る)。
    for (const [key, texName] of LAB_ZOMBIE_ASPECT_KEYS) {
      const sz = LAB_ZOMBIE_IDLE_SIZE[texName];
      if (sz && sz.w > 0) setEnemyArtAspect(key, sz.h / sz.w);
    }

    ready = true; // 一部失敗しても描画は継続(真っ暗を防ぐ)。
    void warmSkillIcons();  // ★ready の**後**に投げる(下のコメント参照)。失敗しても起動には一切触らない。
  })();
  return loading;
};

/**
 * シートに載っていないスキルアイコン9枚を、**起動が終わってから**背景で読む(v0.25.4342)。
 *
 * ★なぜ起動マニフェストに入れないか: v0.25.4332 でここへ9枚+47マスの切り出しを足した版から、
 * 社長の端末が**真っ暗で起動しなくなった**(v0.25.4337 で撤回したら直った=切り分け済み)。
 * このファイルの上の方に「**以前は Promise.all で1つでも失敗すると ready が永久に立たず
 * 画面が真っ暗になっていた**」と明記されている地雷がそこにある。原因が何であれ、
 * **起動の成否に新しい素材をぶら下げない**のが正しい形なので、読み込みを起動の外へ出した。
 * ここが全部失敗しても、起動は済んでいて、頭上マークが出ないだけで済む。
 */
const SKILL_SINGLE_ICON_NAMES = [
  'skill/poi-bombing', 'skill/poi-guard', 'skill/poi-thrall', 'skill/guardian-spirit',
  'skill/ghost-helper', 'skill/ghost-slayer', 'skill/scrap-builder', 'skill/warm-up', 'skill/big-bullet',
  // スキル取得の炸裂13コマ(v0.25.4343/4344)。**同じ理由でここ**=起動の成否に新しい素材をぶら下げない。
  // ★`?skfx=0` の時は**読み込みごと省く**(v0.25.4349・上と同じ理由)。
  ...(FX_SKIP_SKILL_BURST ? [] : Array.from({ length: 13 }, (_, i) => `fx/skill-burst-${String(i).padStart(2, '0')}`)),
];
const warmSkillIcons = async (): Promise<void> => {
  for (const name of SKILL_SINGLE_ICON_NAMES) {
    if (textures.has(name)) continue;
    try {
      const tex = await Assets.load(spritePath(name));
      if (tex) { tex.source.scaleMode = 'linear'; textures.set(name, tex); }
    } catch {
      // 出ないだけ。**投げない**(呼び元は void なので、投げると未処理のPromise拒否になる)。
    }
  }
};

// 背景パノラマ/床/地平帯はマニフェスト外で URL 直読みする(PixiStage が Assets.load)。
// v0.25.2166(社長指示「ステージ特有のリソースはそのステージのローディング中に」): 起動時の先読みは
// 【全ステージ共通のコア4枚だけ】に削減。旧: ステージ固有21枚も全部先読み=タイトル画面の時点で
// デコード後~100MBが常駐し、iOSのメモリ天井(勝手リロード)を押し上げていた。ステージ固有分は
// PixiStage(出撃ローディング)が出撃ステージの分だけ読む(STAGE_TEXTURE_GROUPS)。
// 「出撃直後に一瞬森が映る」フラッシュは v0.25.2122以降、注入完了までローディングを外さない方式で
// 防いでいる(先読みが無くても黒画面にはならない)。
const BACKGROUND_PATHS = [
  'backgrounds/distant-night-panorama.jpg',
  'backgrounds/ground-moss-dirt.jpg',
  'backgrounds/horizon-forest-band.png',
  'backgrounds/front-forest-foreground.png',
];
let bgLoading: Promise<void> | null = null;
export const preloadBackgrounds = (): Promise<void> => {
  if (!bgLoading) {
    const BASE = import.meta.env.BASE_URL;
    loadProgressBegin(BACKGROUND_PATHS.length); // ローディング%(v0.25.1776): 背景ぶんを登録
    bgLoading = Promise.all(
      BACKGROUND_PATHS.map((p) => Assets.load(`${BASE}${p}`).catch(() => null).finally(() => loadProgressDone()))
    ).then(() => {});
  }
  return bgLoading;
};

// Texture for an actor/pickup name, or null when there's no art for it (the
// RE-specific pickups and projectiles are drawn procedurally instead).
/**
 * ★読み込んだ直後に縮めた写しへ置き換える絵(倍率の分母)。社長「はい」2026-10-09(起動メモリの削減)。
 * 対象は**なめらかなぼかしだけの絵**——1/4に縮めて戻しても、ずれが平均1.1/255・上位1%でも13/255(実測)=見分けがつかない。
 * 使う側は全部「テクスチャの寸法に対する比」で大きさを決めているので、写しが小さくても画面の大きさは変わらない。
 * 原盤(public/)は触らない(CLAUDE.md「public/ は原盤」)。fog-alpha: 1672×941=6.0MB → 418×235=0.4MB。
 */
/**
 * ★色キーで透過して読む絵のうち、画面での大きさに対して大きすぎるもの(倍率の分母)。社長「はい」2026-10-09。
 * 砲台は画面で高さ54px(3倍の端末で約162実画素)にしか描かないのに 480×480(0.88MB×2)を抱えていた → 1/3=160×160(0.1MB×2)。
 * 縮めた写しと元を同じ表示寸法で並べて見比べ、見分けがつかないことを確認済み。大きさは使う側が「目標の高さ÷テクスチャの高さ」で決める。
 */
const KEYED_SHRINK: Readonly<Record<string, number>> = {
  'turret-fixed': 3,
  'turret-omni': 3,
};
const SHRINK_ON_LOAD: Readonly<Record<string, number>> = {
  'fog-alpha': 4,
};
const shrinkLoadedTexture = (tex: Texture, url: string, div: number): Texture => {
  const res = tex.source.resource as CanvasImageSource | undefined;
  if (!res || typeof document === 'undefined') return tex;
  const w = Math.max(1, Math.round(tex.width / div)), h = Math.max(1, Math.round(tex.height / div));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return tex;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(res, 0, 0, w, h);
  const out = Texture.from(c);
  void Assets.unload(url).catch(() => { /* 解放できなくても描画は写しで続く */ });
  return out;
};

/**
 * ★**読みに行かない**問い合わせ(コード監査2026-10-23 R-3/M-1)。読み込み済みなら返し、無ければ null。
 * 診断表示など「今あるか」だけを見たい所はこちらを使う。`getTexture` は遅延組の安全網として**読みに行く**ので、
 * 診断で呼ぶとその素材が全ステージで常駐してしまう(実例: 版数表示の `floor:` がステージ2の床約10MBを常駐させていた)。
 */
export const peekTexture = (name: string): Texture | null => textures.get(name) ?? null;

export const getTexture = (name: string): Texture | null => {
  const t = textures.get(name);
  if (t) return t;
  // ★遅延組の安全網(v0.25.4353): 起動で読まない素材を**描こうとした瞬間**に背景で読む。
  // これが無いと、所属の割り当てを1つ間違えただけで**その絵が永久に出ない**という壊れ方になる。
  // 網があれば最悪でも「一拍遅れて出る」で済む(所属の割り当ては速さのため、網は正しさのため)。
  if (DEFERRED_SPRITE_SET.has(name)) void requestDeferredSprite(name);
  return null;
};

/**
 * ★読み込み済みテクスチャのメモリ見積り(MB・v0.25.4349)。
 * 社長報告「落ちるとトップに戻る」=端末のメモリ天井が濃厚なので、**今どれだけ抱えているか**を
 * 実機の画面に出せるようにする。**source で重複排除**する(アトラスの切り出しは同じ実体を共有していて、
 * 1枚ずつ数えると何倍にも膨らんで嘘になる)。RGBA=4バイト/画素で数える。
 */
export const textureMemoryMB = (): number => {
  const seen = new Set<unknown>();
  let bytes = 0;
  for (const t of textures.values()) {
    const src = t.source as unknown;
    if (!src || seen.has(src)) continue;
    seen.add(src);
    bytes += (t.source.width || 0) * (t.source.height || 0) * 4;
  }
  return Math.round(bytes / (1024 * 1024));
};

/**
 * ★読み込み済みテクスチャの**内訳**(v0.25.4352)。どこを削れば効くかを実機で見るための窓口。
 * 名前の1階層目(`backgrounds` / `fx` / `mansion` …)でまとめ、MBの大きい順に返す。
 * `textureMemoryMB` と同じく **source で重複排除**する。
 */
export const textureBreakdown = (): { group: string; mb: number; n: number }[] => {
  const seen = new Set<unknown>();
  const acc = new Map<string, { mb: number; n: number }>();
  for (const [name, t] of textures) {
    const src = t.source as unknown;
    if (!src || seen.has(src)) continue;
    seen.add(src);
    const g = name.includes('/') ? name.slice(0, name.indexOf('/')) : '(直下)';
    const mb = ((t.source.width || 0) * (t.source.height || 0) * 4) / (1024 * 1024);
    const cur = acc.get(g) ?? { mb: 0, n: 0 };
    acc.set(g, { mb: cur.mb + mb, n: cur.n + 1 });
  }
  return [...acc.entries()].map(([group, v]) => ({ group, mb: Math.round(v.mb), n: v.n }))
    .sort((a, b) => b.mb - a.mb);
};

if (typeof window !== 'undefined' && import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__texBreak = textureBreakdown;
  (window as unknown as Record<string, unknown>).__getTex = (n: string) => !!getTexture(n); // 遅延組の網の検証用
  // 1枚ずつのMB(重い順)。どれを起動から外すかを決めるための開発用の窓口。
  (window as unknown as Record<string, unknown>).__texList = () => {
    const seen = new Set<unknown>();
    const out: { name: string; mb: number; w: number; h: number }[] = [];
    for (const [name, t] of textures) {
      const src = t.source as unknown;
      if (!src || seen.has(src)) continue;
      seen.add(src);
      out.push({ name, mb: +(((t.source.width || 0) * (t.source.height || 0) * 4) / (1024 * 1024)).toFixed(2), w: t.source.width, h: t.source.height });
    }
    return out.sort((a, b) => b.mb - a.mb);
  };
}

/** 内訳の上位2つを1行に(実機の表示用)。例: `spr165+fx53`。 */
export const textureTopGroups = (): string =>
  textureBreakdown().slice(0, 2).map(g => `${g.group.slice(0, 4)}${g.mb}`).join('+');
