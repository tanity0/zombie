import { mobPrefersHero } from './heroScript';
import { projectilePostureKeyOf } from './postureChip'; // ★体勢の削りの台帳(POSTURE_SPEC §6 A4)
import { isHateTrackedBossType, escortIdOfSide } from './bossHate'; // research/ESCORT_TARGETED.md §4/§5: 軍人を狙う対象の述語と、ボスの狙い(escort:<id>)の読み出し
import { survivesEnemySweeps } from './scarecrow';
import { chooseEscortAggro, type EscortAggroCandidate } from './escortAggro';
import { currentSpawnWalk, walkBiasStrength, pickWalkBiasedSide } from './spawnWalkBias';
import { DifficultyRank, EnemyColorTier, Enemy, EnemyType, GameBounds, Player, Projectile, Summon } from '../types/game';
import { makeSeededRng } from './seededRng';
import { normalizeChaffMix, type ChaffMix } from './chaffMix';
import { projectileMoveKeyForEnemy } from './moveReaction'; // GHOST-BULLET-TECH: 弾へ載せる技キー(記録専用)
import { GATE_BOSS_HEALTH, HIDDEN_BOSS_HEALTH, GUARDIAN_PHANTOM_PLACEHOLDER_HEALTH } from '../config/bossHealth';
import { effectiveDifficultyArea, lerpAreaTable } from './timeDifficulty';
import { dpsSimStrengthTime } from './dpsSimFlag';
// 当たり判定の「帯」(視覚と分離した gameplay の矩形)。射程を測る相手の矩形として使う。
// renderSpec は utils を逆輸入しない(types と cameraZoom だけ)ので循環しない。
import { enemyHitStrip } from '../pixi/renderSpec';
import { worldDist } from '../config/worldScale'; // 世界の距離スケール(v0.25.4293)
import { getProjGameView, projGameSpawnRect } from './projGameView'; // ?proj=1 段階6(★#36・§3-9o ア)
import { PROJ_GAME_SPAWN } from './projFlag';
import { lakeLordHidden, lakeLordBodyExposed } from './lakeLordScript'; // 湖の主が触手ごと潜っている間は何も通らない(research/LAKE_LORD.md)
import { isJormBurrowState } from './jormBurrow'; // ★ヨルムンガルドの潜行中(潜る・地中・出現)は何も通らない

// 固定ビュー矩形からの「画面外」バンド(px・社長指示Bで具体値決め直し)。全辺一律で「画面端から○px外」を意味する。
// 固定ビューにしたので画面サイズ比ではなく固定px。SPAWN<RECYCLE のヒステリシスで湧いた敵が即リサイクルされない。実機で微調整可。
export const OFFSCREEN_SPAWN_MARGIN = 140;    // ビュー矩形の外側この距離で湧く(全辺一律)
export const OFFSCREEN_RECYCLE_MARGIN = 240;  // ビュー矩形の外側この距離を超えたら画面外送り(湧き直し)。社長指示で 420→240=すぐ回収

// PACING_PUZZLE.md §17-11 B1(監査A-4): 「無色で固定」を表す値が従来は存在しなかった
// (forcedColorTier省略=undefinedは常に「抽選する」の意味だったため)。'none' は「抽選を通さず
// 色なしで固定」を表す新しい明示値。既存の呼び手(forcedColorTierへ EnemyColorTier か undefined
// のどちらかしか渡していない箇所)は1つも変えない=undefinedの意味は据え置き。
export type ForcedColorTier = EnemyColorTier | 'none';

// ステージ6(洋館・奥行き通路)の湧き方向ゲート(社長指示・とりあえず統合v0.25.2105)。
// trueの間、通常湧き(generateEnemy=新規湧き+距離リサイクルの両方)は「上(奥)主体・一部下(手前)」から
// のみ湧かせ、左右(=壁)からは湧かせない。setTreesDisabled 等と同じく resetGame が毎ラン設定する。
// 湧き数・敵種・AI・当たり判定は不変(=位置の左右→上下振り分けだけ)。
let corridorSpawnEnabled = false;
export const setCorridorSpawn = (enabled: boolean): void => { corridorSpawnEnabled = enabled; };
// research/STAGE_DIFFICULTY.md(ステージ難度の階段): 雑魚のHP/攻撃に掛かるステージ係数。
// setCorridorSpawn / setTreesDisabled と同じ既存作法で **resetGame が出撃のたびに1回セットする**
// (通常出撃=選択ステージの係数 / ボスメーカー・ガントレット=1.0=計測路の中立化)。
// 台帳の値は config/stageDifficulty.ts。ここは受け取るだけ(このモジュールは台帳を読まない=
// 出撃ごとに1回で済む値を毎スポーンで引き直さない)。
let stageDiffHpMult = 1;
let stageDiffDmgMult = 1;
export const setStageDifficultyMults = (hp: number, dmg: number): void => {
  stageDiffHpMult = hp;
  stageDiffDmgMult = dmg;
};
// 上(奥)から湧く比率(叩き台=上7:下3)。定数化して調整可能に(社長指示)。
// v0.25.2151(社長指示「敵が終盤まで出てこない。最初に戻して」): v2128の上のみ(1.0)を撤回し、
// 最初(v2105)の上7:下3へ復帰=下(手前)からも湧いて序盤から接敵する。
export const CORRIDOR_SPAWN_TOP_RATIO = 0.7;

// Mad-Forest port: a stat sheet per enemy type. Difficulty multiplier scales
// the base values over time so a 25-minute zombie has more HP than a 1-minute
// zombie, mirroring how VS ramps. Spawn weights for each type live in the
// stage director (selectEnemyType) below.
interface EnemyStats {
  width: number;
  height: number;
  speed: number;       // px/s at base difficulty
  health: number;
  damage: number;
  experienceValue: number;
}

export const ENEMY_STATS: Record<EnemyType, EnemyStats> = {
  // v0.25.2874(社長指示「bat skeleton両方少し大きく、当たり判定も合わせて」): 22→26。
  // 描画枠は width×ENEMY_VISUAL_SCALE なので、判定を上げると絵も同じ比率で大きくなる。
  bat:       { width: 26, height: 26, speed: 75,  health: 8,    damage: 6,   experienceValue: 1 },
  // v0.25.2874(同上): 26→31。
  skeleton:  { width: 31, height: 31, speed: 60,  health: 18,   damage: 8,   experienceValue: 1 },
  // v0.25.2878(社長指示「ゾンビも同じ分だけ大きくして」): 30→36。bat(+18.2%)/skeleton(+19.2%)と同幅。
  zombie:    { width: 36, height: 36, speed: 42,  health: 40,   damage: 10,  experienceValue: 2 },
  plant:     { width: 28, height: 28, speed: 8,   health: 25,   damage: 0,   experienceValue: 2 },
  // 変異体(抱卵型・旧ghost): 直進せずプレイヤーの周囲を周回し、1秒ごとに緑卵(mine)を撒く(AIは store)。internal idは'ghost'のまま。
  ghost:     { width: 24, height: 24, speed: 48,  health: 26,   damage: 6,   experienceValue: 3 },
  werewolf:  { width: 30, height: 30, speed: 105, health: 32,   damage: 12,  experienceValue: 3 },
  pumpkin:   { width: 40, height: 40, speed: 55,  health: 150,  damage: 16,  experienceValue: 8 },
  // PACING_PUZZLE.md §9-2(削岩型): 判定サイズ・HP・攻撃・経験値=パンプキンと同値(「同格」)。
  // speed=75=bat と同値(社長指示「歩く速さはバットくらい」)。
  driller:   { width: 40, height: 40, speed: 75,  health: 150,  damage: 16,  experienceValue: 8 },
  // PACING_PUZZLE.md §14-2(伐採人・logger): ENEMY_STATS=パンプキン/削岩型と同値(§9-2「同格」を継承)。
  logger:    { width: 40, height: 40, speed: 75,  health: 150,  damage: 16,  experienceValue: 8 },
  // 新型(lich・ステージ4): 速度はゴースト(90)の1.2倍=108。旋回しながら詰めてくる(AIは store)。
  lich:      { width: 30, height: 30, speed: 108, health: 36,   damage: 12,  experienceValue: 4 },
  // 城ボス(ジャイアント)。ここは生成時の互換値(×ENEMY_HP_MULT=実効2500)。**出現時に台帳の値へ置換される**
  // ので、この500が最終的なHPになることは無い(置換は useGameLoop:2545 城ボス / :2620 ストーリーボス)。
  // ※v0.25.3164まで**ストーリーボス(グレン/EX)だけ置換を通っておらず、実効2500のまま戦っていた**。
  giantbat:  { width: 60, height: 60, speed: 70,  health: 500,  damage: 19,  experienceValue: 30 },
  // PACING_PUZZLE.md §14-4-2(新死神・v0.25.4004): ここは生成時の互換値(スポーン直後にuseGameLoopが
  // ?rp2bhp=/?rp2cdmg= 込みの実効値へ上書きする=giantbatの500行と同じ流儀)。
  // 中11の是正: damageは999ではなく77(接触ダメージ。現行どおり=999は誤って一度も表に出ていなかった値)。
  reaper:    { width: 80, height: 80, speed: 130, health: 66666, damage: 77, experienceValue: 0 },
  // PACING_PUZZLE.md §14-4-3(使者・hangedman): 死神本体の技「使者」が画面外の囲みから召喚する耐久武器。
  // ここも生成時の互換値(スポーン直後に?rp2hp=込みの実効値へ上書き)。damage=999は裁定済み#9
  // (専用即死ゲートではなく既存damagePlayer経路への999=実質即死・本体77とは別の「表に出る」値)。
  hangedman: { width: 46, height: 92, speed: 100, health: 2000, damage: 999, experienceValue: 0 },
  // 研究所専用ゾンビ(通常敵データ参考)。Lv1=雑魚〜 / Lv2=変異(中) / Lv3=巨体(パンプキン相当)。動きは通常チェイス。
  // 社長指示: 耐久値(health)はデフォルトに戻す(2倍化を撤回)。damage は据え置き(2倍のまま)。
  // 研究所(ステージ2)の敵は耐久値を全員2倍(社長指示)。lab-zombie はこのステージ専用。
  'lab-zombie-1': { width: 28, height: 28, speed: 52, health: 80,  damage: 20, experienceValue: 4 },
  'lab-zombie-2': { width: 34, height: 34, speed: 105, health: 180, damage: 28, experienceValue: 8 }, // 速度を犬(werewolf)と同じ105へ(社長指示=研究所の犬が遅い対策)
  'lab-zombie-3': { width: 46, height: 46, speed: 48, health: 320, damage: 36, experienceValue: 20 },
  // 裏ボス(ステージ1=ミーミル / ステージ3=ヨルムンガルド)。仕様は共通(社長指示):
  //  ・大きさ=通常ジャイアント(giantbat 60)の約3倍 ・速度=ジャイアントと同じ(70)
  //  ・耐久=ジャイアントの3倍 ・攻撃力(接触)=ジャイアントの2倍。
  // 攻撃は固定値。耐久はbossHealth.tsのステージ進行表をそのまま使う。
  // 裏ボスの width/height は「当たり判定の帯(足元の四角・社長指定)」。絵はこれより大きくフル表示する
  // (pixiScene の BOSS_SPRITE_FIT で帯=絵の下部に合わせて配置)。見た目=絵 / 判定=この帯、で分離。
  // 帯サイズは素材アスペクト×指定フレームから算出(BOSS_SPRITE_FIT と整合させること)。
  // 裏ボスは hpMult を掛けず health をそのまま maxHealth にする(buildEnemy 参照)。個別指定(社長指示)。
  // 帯(=当たり判定/見た目の基準)を ×1.5(社長指示「敵すべて1.5倍・ボスも」)。絵は BOSS_SPRITE_FIT で帯基準に追従。
  // v0.25.3022(社長指示「ミーミルの大きさ少しだけ小さくして」): 248×138→223×124(-10%)。
  // 絵は帯幅から導出(BOSS_SPRITE_FIT)なので判定と同率で縮む=見た目と判定の整合は不変。
  mimir:      { width: 223, height: 124, speed: 90, health: HIDDEN_BOSS_HEALTH.mimir,      damage: 38, experienceValue: 0 },
  jormungand: { width: 519, height: 90,  speed: 90, health: HIDDEN_BOSS_HEALTH.jormungand, damage: 38, experienceValue: 0 },
  // 社長修正指示(v0.25.1321〜): スカジは帯を今の2/3スケールへ縮小(456×102→304×68)。
  skadi:      { width: 304, height: 68,  speed: 90, health: HIDDEN_BOSS_HEALTH.skadi, damage: 38, experienceValue: 0 },
  // 裏ボス(ステージ5=トール)。耐久はbossHealth.tsの段階表でトールが最上位。
  // 社長修正指示(v0.25.1321〜): 帯を半分スケールへ縮小(280×140→140×70。大きすぎるとの報告)。
  // 社長修正指示(通常移動速度): 最終速度(buildEnemyでENEMY_SPEED_MULT=2/3が掛かった後)を
  // PLAYER_BASE_SPEED(gameStore.ts=87)×5/4=108.75にしたいので、ここの生値は
  // 108.75÷(2/3)=163.125→163(他の裏ボス=speed90=仕様共通、という前提を崩す個別指定・社長明示)。
  thor:       { width: 140, height: 70,  speed: 163, health: HIDDEN_BOSS_HEALTH.thor, damage: 38, experienceValue: 0 },
  // PACING_PUZZLE.md §5.21-追補8: ゲート2ボス(天使名ボス1体目)=ミゲル。stageのhiddenBossではなく
  // ゲート2(useGameLoop.ts)がfromEventでスポーンする。isHiddenBoss経由でhpMult=1固定。
  // HPはbossHealth.tsの登場順カーブ、与ダメ38は従来どおり。
  // 社長指示v0.25.1594「天使系ボスの大きさ半分で」: 表示幅=width/BOSS_SPRITE_FIT.w なので当たり寸(帯)を
  // 半分にすると絵も当たりも一緒に半分になる(視覚と当たりがズレない)。width120→60・height60→30。
  miguel:     { width: 60, height: 30, speed: 70, health: GATE_BOSS_HEALTH.miguel, damage: 38, experienceValue: 0 },
  jibril:     { width: 60, height: 30, speed: 70, health: GATE_BOSS_HEALTH.jibril, damage: 38, experienceValue: 0 },
  rafi:       { width: 60, height: 30, speed: 70, health: GATE_BOSS_HEALTH.rafi, damage: 38, experienceValue: 0 },
  uri:        { width: 60, height: 30, speed: 70, health: GATE_BOSS_HEALTH.uri, damage: 38, experienceValue: 0 }, // ステージ5ゲート2ボス
  suriel:     { width: 60, height: 30, speed: 70, health: GATE_BOSS_HEALTH.suriel, damage: 38, experienceValue: 0 }, // ステージ6ゲート2ボス
  // §6.28-19: アクラシエルは脚も顔も向きも無い結晶=歩かない(speed:0)。代わりに転移(台本はL2の担当)で動く。
  acrasiel:   { width: 60, height: 30, speed: 0,  health: GATE_BOSS_HEALTH.acrasiel, damage: 38, experienceValue: 0 }, // EXゲート2ボス
  // §6.28-20: stage-2隠しボス。天使系より一回り小さい判定+高速+高耐久(叩き台・実機調整前提)。
  idol:       { width: 40, height: 20, speed: 150, health: HIDDEN_BOSS_HEALTH.idol, damage: 30, experienceValue: 0 },
  // ハンター変異体(イベント専用・通常プールには入れない)。強さは通常敵と同じ計算式に乗せる
  // (CONSTANT_STRENGTH_TYPES には入れない=エリア/距離・色でスケール)。社長指示の規定値:
  //  実効「耐久6000・攻撃40」スタート → 通常式 health×(ENEMY_HP_MULT=5)×areaDiff を踏まえ
  //  base health=1200(=6000/5)、base damage=40(非fixed: damage×areaDiff)。深いエリアほど上昇。
  //  近接フィニッシュは即死しない(isBossType=true=ボス級のクリットダメージ扱い)。
  hunter:     { width: 56, height: 64, speed: 41, health: 1200, damage: 40, experienceValue: 120 }, // 歩き82→41(社長裁定v0.25.2429「歩く距離を半分に」=走れば逃げ切れる)
  // 変異体(叫喚型・イベント専用=通常プールに入れない。useGameLoop のディレクターが同時1体だけ出す)。
  // 役割は周囲の通常敵の一時強化。直接火力は弱め(接触6)、HPも低め(社長指示で60→20)=叫ぶ前に
  // 素早く倒して阻止できる優先処理対象。
  screamer:   { width: 36, height: 36, speed: 55, health: 20, damage: 6, experienceValue: 3 },
  // PACING_PUZZLE.md §6.38(賞金首・B1): 体格=ヘビー級叩き台(パンプキン40〜lab-zombie-3 46帯)。
  // health はここでは実質使わない(CONSTANT_STRENGTH_TYPES=hpMult固定+スポーン後パッチで
  // 2000×timeDifficultyへ上書きされる。§3)。移動=1枚絵グライド(bob最小)なので速度は控えめ。
  // damage(接触)は giantbat(19)基準の叩き台。experienceValue=0(討伐報酬は金箱が担う・§3)。
  'bounty-ranged':  { width: 44, height: 44, speed: 50, health: 2000, damage: 18, experienceValue: 0 },
  'bounty-melee':   { width: 44, height: 44, speed: 50, health: 2000, damage: 18, experienceValue: 0 },
  'bounty-balance': { width: 44, height: 44, speed: 50, health: 2000, damage: 18, experienceValue: 0 },
  'bounty-maiko':   { width: 44, height: 44, speed: 50, health: 2000, damage: 18, experienceValue: 0 },
  // research/GHOST_BOSS.md(守護霊ボス「幻影」): 体格=プレイヤー級(40×56)。
  //  ・speed=130(★社長裁定v0.25.3631「プレイヤー並みにして」): 敵は buildEnemy で
  //    ×ENEMY_SPEED_MULT(2/3)が掛かるため、**実効値がプレイヤー(PLAYER_BASE_SPEED=87)と同等**に
  //    なるよう生値を 87×3/2≈130 で指定する(トールが同じ理由で生値を明示指定している前例)。
  //    固定強度タイプなので areaSpeed は 1。
  //  ・damage=0 = **接触では削らない**(決闘仕様: 技だけがプレイヤーを削る)。
  //  ・health は**プレースホルダ**。CONSTANT_STRENGTH_TYPES + hpMult 固定(下の buildEnemy)で倍率は
  //    一切通らないが、実効HPは**スポーン側が必ず上書きする**(useGameLoop の幻影スポーン1箇所で
  //    guardianPhantomHealth(player.ddaBaseHp)=育成込みの初期プレイヤーHP・research/GROWTH.md v4)。
  //    ENEMY_STATS は import 時評価で焼かれるため、ここに育成を含む値は書けない。
  'guardian-phantom': { width: 40, height: 56, speed: 130, health: GUARDIAN_PHANTOM_PLACEHOLDER_HEALTH, damage: 0, experienceValue: 200 },
  // PACING_PUZZLE.md §10(EXボス「フィル(変異体)」・バッチ1「器」): 帯=スリィエル級(60×30)、
  // speed=70(叩き台)。health=500はプレースホルダ(giantbatの旧仕様と同じ意味=**スポーン直後に
  // STAGE_BOSS_HEALTH_BY_STAGE['stage-ex1']で必ず上書きされる**。CONSTANT_STRENGTH_TYPES編入により
  // その上書きが唯一の実効HP。damage=38は他の天使/裏ボスと同じ叩き台(接触・技はバッチ2)。
  phillboss: { width: 60, height: 30, speed: 70, health: 500, damage: 38, experienceValue: 0 },
  // research/MUTANT_HERO.md(英雄(変異)・中立の騎馬ボス): 判定=足元の矩形 110×60(馬の胴)。
  //  ・damage=0 = **接触では削らない**(人を傷つけるのは赤い予告のある技だけ=中立)。
  //  ・speed は heroTick が自分で動かす(歩き95px/s)ので参照されない。health はスポーン側が上書きする。
  //  ・experienceValue=0。倒れても経験値・コインは落とさない(ドロップ関数を呼ばない=社長「保留で無し」)。
  'mutant-hero': { width: 110, height: 60, speed: 142, health: 2000, damage: 0, experienceValue: 0 },
  // research/LIBERTY_HORDE.md(解放軍群(変異)の旗手・ボス級): 判定=英雄に揃えた足元 110×60。自分では攻撃しない(damage 0)。
  //  ・speed は libertyTick が自分で動かす(周回=英雄と同じ速さ)。health はスポーン側が上書きする(英雄と同じ式)。
  //  ・experienceValue=0(★未決 #2「旗手の報酬」の裁定まで)。
  'mutant-liberty': { width: 110, height: 60, speed: 48, health: 2000, damage: 0, experienceValue: 0 },
  // research/ASTRONAUT_HORDE.md(宇宙飛行群(変異)・ボス級): 判定=解放軍群と同じ足元 110×60。体当たりは無し(damage 0=投げる敵)。
  //  ・speed は astroTick が自分で動かす。health はスポーン側が上書きする(解放軍群と同じ式・初めて画面に入った時)。
  'mutant-astro': { width: 110, height: 60, speed: 70, health: 2000, damage: 0, experienceValue: 0 },
  // research/WRAITH_MUTANT.md §8 A1: 亡霊(変異体)。動かすのは wraithTick、体力はスポーン側(宇宙飛行群と同じ式)。
  'mutant-wraith': { width: 60, height: 50, speed: 80, health: 2000, damage: 0, experienceValue: 0 },
  // research/LAKE_LORD.md §8-4: 湖の主(ボス級)。動かすのは lakeLordTick、体力はスポーン側(亡霊と同じ式)。体の接触ダメージ0・経験値0。
  //  判定の箱は本体も触手も同じ(潜っている間は当たりを一番近い触手へ置く=utils/lakeLordScript)。
  'lake-lord': { width: 100, height: 56, speed: 0, health: HIDDEN_BOSS_HEALTH['lake-lord'], damage: 0, experienceValue: 0 },
  // research/LAB_CRAWLER.md §4: ステージ2の変異塊の代理(攻撃を受ける窓口だけ)。寸法・体力は utils/labCrawlerProxy.ts が
  // 毎フレーム塊に合わせて書く(ここの値は使わない)。動かない・接触ダメージ0・経験値0。
  'lab-crawler': { width: 742, height: 300, speed: 0, health: 37564, damage: 0, experienceValue: 0 },
  // 案山子(変異体対策室の「練習」枠だけ・utils/scarecrow.ts)。体格・体力はゾンビと同じ(のけぞり等の手応えを雑魚と揃える)。
  // 体力は減らない(enemyHealthAfterHit)=値は手応えの物差しにだけ効く。動かない・接触ダメージ0・経験値0。
  scarecrow: { width: 36, height: 36, speed: 0, health: 40, damage: 0, experienceValue: 0 },
};

/** PACING_PUZZLE.md §6.38(賞金首・B1): 4型の集合。texture名=type規約(getTexture(e.type))。 */
export const BOUNTY_ENEMY_TYPES = new Set<EnemyType>(['bounty-ranged', 'bounty-melee', 'bounty-balance', 'bounty-maiko']);
export const isBountyType = (t: EnemyType): boolean => BOUNTY_ENEMY_TYPES.has(t);

/** research/MUTANT_HERO.md: 英雄(変異)か。動かすのは heroTick だけ(updateEnemies の追跡AI・接触は素通り)。 */
export const isMutantHero = (t: EnemyType): boolean => t === 'mutant-hero';
/**
 * 盤面の敵の上限(湧き・上限の間引き・ピンチ判定)に数えるか。research/MUTANT_HERO.md §2-1(品質監査 A-2):
 * 英雄は本編で出撃直後から最後まで遠くの輪を回っているので、数えると**上限の枠を1つずっと食う**(初心者ゾーンの密度まで下がる)。
 */
export const countsTowardEnemyCap = (e: { type: EnemyType; hordeLeaderId?: string }): boolean =>
  e.type !== 'mutant-hero' && e.type !== 'mutant-liberty' && e.type !== 'mutant-astro' && e.type !== 'mutant-wraith' && e.type !== 'lake-lord' && e.hordeLeaderId === undefined // 解放軍群(旗手+取り巻き)も別カウント(LIBERTY_HORDE §6)
  && !isLabCrawlerProxyType(e.type); // ステージ2の変異塊の代理は敵の数に入れない(LAB_CRAWLER §4)
/**
 * research/LAB_CRAWLER.md §4(第2版): ステージ2の変異塊の**代理**か。攻撃を受ける窓口だけの Enemy(描かない・動かない・
 * 接触ダメージ0・撃破/経験値/ドロップ/クエストに入らない・敵の数に数えない)。区分は**ボス級**(isBossType)=ノックバック・
 * 気絶(フィニッシュ)・爆弾の一掃・取り込みの対象外。体勢値は持たない(usesPostureSystem の外)。「ボス戦」には入れない。
 */
export const isLabCrawlerProxyType = (t: EnemyType): boolean => t === 'lab-crawler';
/**
 * 爆発の巻き込み・当たった手応えの絵を測る敵の点(LAB_CRAWLER §4・品質監査A2/A3)。通常=箱の中心(従来どおり1bitも変えない)。
 * 変異塊の代理(幅742)だけは「箱の中で (px,py) に一番近い点」=縁で起きた爆発も届き、爆発・火・血は当たった所に出る。
 */
export const blastAnchorOf = (
  e: { type: EnemyType; x: number; y: number; width: number; height: number }, px: number, py: number,
): { x: number; y: number } =>
  isLabCrawlerProxyType(e.type)
    ? { x: Math.max(e.x, Math.min(e.x + e.width, px)), y: Math.max(e.y, Math.min(e.y + e.height, py)) }
    : { x: e.x + e.width / 2, y: e.y + e.height / 2 };
/**
 * 起点(cx,cy)から単位ベクトル(dx,dy)へ length まで・半幅 halfW の帯が箱に掛かるか(線の攻撃・品質監査2巡目A-2)。
 * 帯の上の点を刻んで、箱までの最短距離が halfW 以内の点があれば掛かる(箱が帯より大きい変異塊の代理のため)。
 */
export const bandHitsBox = (
  cx: number, cy: number, dx: number, dy: number, length: number, halfW: number,
  box: { x: number; y: number; width: number; height: number },
): boolean => {
  const steps = Math.max(2, Math.ceil(length / 24));
  for (let i = 0; i <= steps; i++) {
    const t = (length * i) / steps;
    const px = cx + dx * t, py = cy + dy * t;
    const nx = Math.max(box.x, Math.min(box.x + box.width, px)), ny = Math.max(box.y, Math.min(box.y + box.height, py));
    if ((nx - px) ** 2 + (ny - py) ** 2 <= halfW * halfW) return true;
  }
  return false;
};
/** research/LIBERTY_HORDE.md: 解放軍群の旗手か。動かすのは libertyTick だけ(updateEnemies は素通り)。 */
export const isLibertyBearer = (t: EnemyType): boolean => t === 'mutant-liberty';
/** 体で塞ぐボス(接触ダメージ0=重なると被弾処理だけが走る事故を避ける・英雄 v0.25.4820 と同じ)。 */
export const isBodyWallBoss = (t: EnemyType): boolean => t === 'mutant-hero' || t === 'mutant-liberty' || t === 'mutant-astro' || t === 'mutant-wraith';
/** research/ASTRONAUT_HORDE.md: 宇宙飛行群(変異)か。動かすのは astroTick だけ(updateEnemies は素通り)。 */
export const isMutantAstro = (t: EnemyType): boolean => t === 'mutant-astro';
/** research/WRAITH_MUTANT.md: 亡霊(変異体)か。動かすのは wraithTick だけ(updateEnemies は素通り)。 */
export const isMutantWraith = (t: EnemyType): boolean => t === 'mutant-wraith';
/** research/LAKE_LORD.md: 湖の主か。動かすのは lakeLordTick だけ(updateEnemies は素通り)。 */
export const isLakeLord = (t: EnemyType): boolean => t === 'lake-lord';
/** 列に並んでいる/戻っている取り巻き(通常AIを素通りし、旗手の制御が座標を書く)。 */
export const isHordeFollower = (e: { hordeLeaderId?: string; hordeState?: string }): boolean =>
  e.hordeLeaderId !== undefined && (e.hordeState === 'follow' || e.hordeState === 'return');

/**
 * research/GHOST_BOSS.md: 守護霊ボス「幻影」か。
 *
 * **専用述語を置く理由**(isHiddenBoss と同じ作法): この型は `updateEnemies` の通常追跡AI・接触処理を
 * **素通りさせる**必要がある(動かすのは phantomTick だけ=二重駆動の禁止)。型名の直書きを各所へ
 * 撒くと必ず1箇所取りこぼすので、判定はここ1本にする。
 */
export const isGuardianPhantom = (t: EnemyType): boolean => t === 'guardian-phantom';

// 裏ボス共通判定(完全に同一仕様。stage で見た目/名前だけ変わる)。
// miguel(ゲート2ボス)もここに含める: updateEnemies の通常追跡AIから除外(専用コントローラが座標を
// 直接書き込む)/帯AABB基準の近接判定/BOSS_SPRITE_FIT描画 等、他の裏ボスと共通の土台に乗せるため
// (PACING_PUZZLE.md §5.21-追補8のExplore地図チェックリスト)。
// PACING_PUZZLE.md §6.28(バッチM52・ロットL1): uri/suriel/acrasiel(ゲート2の天使ボス4〜6体目)と
// idol(stage-2隠しボス)を追加。台本(移動/攻撃)はL2/L3の担当だが、hpMult=1固定(=ENEMY_STATSの
// 基本値がそのまま実効値になる。§6.28-1-1)・updateEnemiesの通常AIからの除外は今のうちに揃えておく。
// PACING_PUZZLE.md §10-12#6(フィル編入): phillbossもここへ入れる。理由=「専用コントローラが座標を
// 直接書き込む」型として扱う必要がある(通常追跡AI/分離力/地平線以外のモーションFXから除外し、
// 生のAABB=ENEMY_STATSの帯+BOSS_SPRITE_FITで絵を追従させる)。
// ★v0.25.3721訂正(検収監査#3): バッチ2で phillboss は **isGate2AngelBoss にも入れた**(下の209行=
// angelBossTickがtickする唯一の根拠)。旧コメント「入れない」はバッチ1時点の記述で誤り。
// フィルはゲート2の"関所ボス"ではないが、器としてはゲート2天使と同じディスパッチャに乗っている。
export const isHiddenBoss = (t: EnemyType): boolean => t === 'mimir' || t === 'jormungand' || t === 'skadi' || t === 'thor' || t === 'miguel' || t === 'jibril' || t === 'rafi' || t === 'uri' || t === 'suriel' || t === 'acrasiel' || t === 'idol' || t === 'phillboss';

/**
 * ★**射程を測る相手の矩形 = その敵の当たり判定そのもの**(唯一の出どころ)。
 * 裏ボス/天使/idol は生のAABB、それ以外は足元の「帯」(`enemyHitStrip`)。
 * 近接(`gameStore.enemyMeleeDist`)も銃(`aimEnemyDist2`)もここを見る=**測る相手が1つ**になる。
 */
export const enemyRangeRect = (e: Enemy): { x: number; y: number; width: number; height: number } =>
  usesRawHitBand(e)
    ? { x: e.x, y: e.y, width: e.width, height: e.height }
    : enemyHitStrip(e);

/**
 * ★裏ボスの区分(社長指示2026-12-02「扱い裏ボスでいいです。裏ボスの仕様に併せてください」)。
 * isHiddenBoss(専用の制御が座標を書く12体)+湖の主。区分の仕様(当たりは生の帯・盾をすり抜ける・
 * 盾への接触10/突進30・弾10・ノックバックしない・時間死神を止める・護衛の強敵・光を間引かない・
 * 年表・汎用の発砲から外す)を付ける所はこの述語を読む。
 * ★isHiddenBoss 自体へは入れない: そちらは「裏ボスの描画の枝(bossFixed)・共有の透け bossBehindAlpha・
 *   拠点の一撃陥落」等の湖の主の作り(水面の切り取り・潜行・湖の中だけ)と衝突する所も読んでいるため。
 */
export const isHiddenBossClass = (t: EnemyType): boolean => isHiddenBoss(t) || isLakeLord(t);

/**
 * 当たりが「生の帯」(e.x/y/width/height=ENEMY_STATS の w×h)そのものの敵か(裏ボスの決め方)。
 * それ以外は足元の帯(enemyHitStrip=絵の幅×0.55・高さ×0.5)。
 * 湖の主は**本体が水上に居る間だけ**生の帯(本体の帯=LAKE_LORD_HIT_W×H・絵の足元の帯)。潜っている間の触手は今までどおり
 * enemyHitStrip(触手の絵に合わせた帯・ダメージ0.5倍)。
 */
export const usesRawHitBand = (e: Pick<Enemy, 'type'> & { lakeLord?: { phase: Parameters<typeof lakeLordBodyExposed>[0] } }): boolean =>
  isHiddenBoss(e.type)
  || (isLakeLord(e.type) && e.lakeLord !== undefined && (lakeLordBodyExposed(e.lakeLord.phase) || lakeLordHidden(e.lakeLord.phase)));

// 銃の照準/射程ゲート用の二乗距離(v0.25.2567でweaponUtils.aimDist2の中身をここへ移設=正本)。
// プレイヤー(weaponUtils)と守護霊(ghostDriver)が**同じこの1本**を使う
// (§2.11追補ドクトリン: ルール=式は共有・二重実装しない)。
//
// ★v0.25.3170(社長指摘「そもそも、ボスの中心からの距離しか見てなく無い？ 当たり判定の四隅でみて」):
// **全ての敵で「当たり判定の矩形の最近点」まで**測る。旧実装は `isHiddenBoss`(裏ボス4+天使6+idol)
// **だけ**が最近点で、**giantbat(城ボス/グレン)・pumpkin・lab-zombie-3・hunter・reaper は中心基準**
// だった。この5つは巨体なので、体の縁に立っていても中心までの距離で弾かれる=**射程が実質短くなる**
// (giantbat の帯は約76×70pxなので横からだと約38px、ハンドガン射程176pxの2割強を損していた)。
// v0.25.2567 の是正が「裏ボスだけ」で止まっていた取りこぼし。
export const aimEnemyDist2 = (pcx: number, pcy: number, e: Enemy): number => {
  const r = enemyRangeRect(e);
  const nx = Math.max(r.x, Math.min(pcx, r.x + r.width));
  const ny = Math.max(r.y, Math.min(pcy, r.y + r.height));
  return (pcx - nx) * (pcx - nx) + (pcy - ny) * (pcy - ny);
};

// ゲート2の天使ボス(ミゲル/ジブリル/ラフィ/ウリ/スリィエル/アクラシエル)。裏ボスの部分集合=
// ゲート2から fromEvent スポーンされ、専用コントローラ(bossState機械)で動き、ミゲルの攻撃描画を
// 流用する型。将来の天使を足す時はここ1箇所に追加する。idolはゲート2ではないため含めない。
// PACING_PUZZLE.md §10(フィル・バッチ2): フィルはゲート2ボスではない(最奥ボス)が、angelBossTickの
// 7人目として同じディスパッチャ(runAngelBossTick)に拾わせるためここへ編入する(isHiddenBossとの
// 二重編入は既存6体と同じ形=専用コントローラが座標を書く型+通常AI/生AABBの両方が必要)。
export const isGate2AngelBoss = (t: EnemyType): boolean => t === 'miguel' || t === 'jibril' || t === 'rafi' || t === 'uri' || t === 'suriel' || t === 'acrasiel' || t === 'phillboss';

// Big set-piece enemies. They use a different crit ruleset (no instant melee
// finisher; crits hit much harder instead).
// PACING_PUZZLE.md §6.38 v7(社長裁定2026-08-15「改めて城ボスをコピーして作り直して」): 賞金首4種
// (bounty-*)をフル編入。「ボスの一部だけ借りる」特例パッチ構成(v2/v6)が埋め漏れ(致命の一撃不発・
// 紫解除されず・クリ絞り対象外・ボム/リーパー波及で即死しうる…)を量産したため、**この1テーブルへ
// 入れるだけでボス系の全既定が付く形**に統一する(v7の方針転換)。isBountyType(=isEliteType/
// isArenaSweepProtected/getsDramaticDeath/corpseEligible等で個別に足していた賞金首専用の
// 迂回路)は本表へ入れたことで大半が自動的に不要になる=各所の重複を撤去した(v7実装ログ参照)。
// PACING_PUZZLE.md §9-7#1(社長指示 2026-08-20・監査反映v2): 「同格」を述語1本で機械化する。
// pumpkin(ウェーブ枠のエリート)と driller(削岩型・同じ枠を分け合う「同格」の新型)は、
// isBossType/isEliteType等のpumpkin特別扱いを全てこの述語経由で共有する。
// ★講習(reliefProgram)・囲いミニボス(useGameLoop:3255)・ホードN体目(useGameLoop:3319)・
// botObjective・アイコン等の「pumpkin固有」(§9-7②)はこの述語を通さない=対象外のまま。
// PACING_PUZZLE.md §14-3裁定済み#2(伐採人・logger): pumpkin/driller枠を更に分け合う「同格」の
// 第3の型。isPumpkinTier経由の全ての効きへ自動で乗る(§9-7#1の列挙を参照)。
export const isPumpkinTier = (t: EnemyType): boolean => t === 'pumpkin' || t === 'driller' || t === 'logger';

/**
 * ★個体の印で強個体の区分へ上がるか(唯一の出どころ・CLAUDE.md「敵の仕様は種類(区分)で固める」)。
 * 型ではなく**個体**の印: ①赤い個体(colorTier 'red'・v0.25.3547「強個体です」) ②宿敵(isNamed・社長指示2026-11-14
 * 「宿敵化した敵は強個体化」)。雑魚の型でもこの印があれば強個体の扱い(体勢値・格闘の区分・致命の一撃 等)が全部付く。
 * 型で既に強個体以上の敵には何も足さない(区分を下げない)。型の区分と合わせた判定は bossPosture の `isStrongIndividual`。
 */
export const hasStrongIndividualMark = (e: { colorTier?: EnemyColorTier | string; isNamed?: boolean }): boolean =>
  e.colorTier === 'red' || !!e.isNamed;

/**
 * ★噛みつき(PACING_PUZZLE §12)の対象外にする「**本物のボス**」。
 *
 * ★なぜ `isBossType` を流用しないか(社長報告2026-08-25「通常時の当たり判定が消えて、噛みつき仕様に
 * なった敵と、なってない敵がいるね」「パンプキンとか突っ込むとまだダメージ食らうな」):
 * `isBossType` は **HPバー/体勢値/致命の一撃/崩壊演出をボス扱いにするための別目的の表**で、
 * **パンプキン・削岩型・大コウモリ・実験体3・ハンターというエリート"雑魚"まで入っている**。
 * これを噛みつきの除外に流用していたため、プレイヤーから見て雑魚の敵が
 * 「触れたら痛い」まま残り、社長が見た食い違いになっていた。
 *
 * ★v0.25.3921(社長裁定「まず推薦で入れてみて」): **本物のボスも噛みつきに乗る**ようになった
 * (技の合間のつなぎ=CD長めの近接台本)。よって噛みつきの除外は下の `isBiteExemptType`
 * (賞金首4種 / 死神 / 幻影)だけになり、この述語は**噛みつきの数値(硬直=CD)をボス用に切り替える**
 * ために使う。
 */
/**
 * PACING_PUZZLE.md §14-4(中15・v0.25.4004): 死神(reaper)の型名ベタ書き(114箇所)を集約する述語。
 * v3494「ベタ書きで編入漏れ→実機バグ」の再発防止として、`'reaper'`の直書きチェックはここへ寄せる。
 *
 * - `isReaperFamily(t)`: この敵タイプが死神系(横切り演出/本体とも)か。ボス表・色・射程等、
 *   「型として死神扱いするか」を見る全箇所がここを通る。
 * - `isTerminalReaper(e)`: **完全出現して実際に戦える個体**か(横切り演出の無敵ゴーストを除く)。
 *   `reaperChaser=true` が「本体」の印(§14-4-2・撃破escalationの追加個体にも立てる)。
 *   被弾/ノックバック/距離リサイクル除外/近接対象など「本物として扱ってよいか」を見る全箇所が
 *   ここを通る(旧実装は `type==='reaper' && !reaperChaser` を114箇所中56箇所で直書きしていた)。
 * - `isHangedman(t)`: 死神の技「使者」(§14-4-3)。**isReaperFamilyには含めない**——除外リスト
 *   (計測/カウンター・体勢/湧き帳簿・近接フィニッシュ即死/経験値・ドロップ/スコア)は死神本体とは
 *   別に個別管理する(死神家族の「無敵ゴースト」とは意味が違う=使者は普通に被弾・KBする実体)。
 */
export const isReaperFamily = (t: EnemyType): boolean => t === 'reaper';
export const isTerminalReaper = (e: Pick<Enemy, 'type' | 'reaperChaser'>): boolean =>
  e.type === 'reaper' && e.reaperChaser === true;
export const isHangedman = (t: EnemyType): boolean => t === 'hangedman';

/**
 * ★噛みつきの**対象外**(=従来どおり触れたら痛い)。
 * - **死神**: 無敵の徘徊チェイサー(触れたら終わり、が存在意義)。
 * - **幻影**: プレイヤーの写しで**自前の近接(前隙+踏み込み)を既に持つ**。
 * ★賞金首は**含まない**(社長裁定2026-08-25「賞金首もボスと同様の枠組み」)=ボスと同じく
 * 技の合間だけ噛む。
 * ★PACING_PUZZLE.md §14-4-3(使者・hangedman・★確認=実装判断・最終報告に明記):
 * 噛みつき(§12)は「構え→300ms踏み込み→200ms噛み」の予告つき台本で、通常敵の接触ダメージを
 * これに一本化する再設計だった。しかし使者は社長の言葉どおり「捕まると一撃死」= **触れた瞬間**の
 * 即時ダメージが仕様の核であり、噛みつきの予告遅延を挟むと「捕まった」の意味が変わってしまう。
 * 死神本体と同じ「触れたら終わり」の存在意義を共有するため、ここへ含めて即時の
 * damagePlayer経路(combatTick.tsのplayerEnemyCollisions)へ乗せる。
 */
/**
 * ★★**この表は「噛みつき台本に乗せない型」であって、「触れたら痛い型」ではない**(v0.25.4646 で是正)。
 * 社長質問2026-09-25「**幻影も触れたら痛いの？**」で分かった——**幻影は触れても痛くない**。
 * 接触ダメージの門(`combatTick.applyContactDamage`)は `isBiteSubject` の**手前で**
 * `isGuardianPhantom` を明示 return しており、`ENEMY_STATS['guardian-phantom'].damage` も **0**
 * (research/GHOST_BOSS.md「幻影は接触では削らない」)。幻影が削るのは**自前の技だけ**。
 * ⇒ **平時に触れて痛いのは 使者 の1型**(★死神本体は社長指示2026-11-08「死神触れるとダメージ は無くす」で痛くない=combatTick の接触ループで素通り)。旧: 死神 と 使者 の2型。v0.25.4643 の報告「3型」は誤りだった
 *   (述語を1つだけ見て「門」を語らない)。
 *
 * ★**再確認された裁定(2026-09-25・社長「推薦で」)**: 死神・使者の接触ダメージは**このまま残す**
 * ——上に書かれた存在意義(「触れたら終わり」「捕まると一撃死」)そのものなので。
 * 読みづらさが問題になった時に足すのは**予告**であって、接触ダメージを外すことではない。
 * ※削岩型は最初から入っていない(社長が食らっていたのは溜め0.3秒の噛みつき。v0.25.4645 で600msへ)。
 * ※不変条件は `enemyBite.test.ts`「★重なっただけで痛い敵」が見張る(増えたら落ちる)。
 */
export const isBiteExemptType = (t: EnemyType): boolean =>
  isReaperFamily(t) || isGuardianPhantom(t) || isHangedman(t);

/**
 * ★英雄(変異)に「引き寄せられない」敵=本物のボス(ステージのボス・裏ボス・賞金首・幻影・死神系)と、中立の英雄・旗手。
 * 雑魚・**強個体(パンプキン/削岩型/伐採人)・研究所の大型・ハンター**は英雄に引き寄せられる(research/MUTANT_HERO.md §3-2「雑魚と強個体」)。
 * ★旧実装は `isBossType` で除外していた=**強個体とハンターまで除外**していた(isBossType は強個体を含む別目的の表・英雄の犬で同じ取り違えを直した前例 HERO_DOG §5)。
 */
export const isHeroLureExempt = (t: EnemyType): boolean =>
  isTrueBossType(t) || t === 'giantbat' || isBodyWallBoss(t) || isLakeLord(t);

export const isTrueBossType = (t: EnemyType): boolean =>
  t === 'mimir' || t === 'jormungand' || t === 'skadi' || t === 'thor' ||
  t === 'miguel' || t === 'jibril' || t === 'rafi' || t === 'uri' || t === 'suriel' ||
  t === 'acrasiel' || t === 'idol' || t === 'phillboss' || isReaperFamily(t) ||
  isBountyType(t) || isGuardianPhantom(t);

export const isBossType = (t: EnemyType): boolean =>
  isPumpkinTier(t) || t === 'giantbat' || isReaperFamily(t) || t === 'lab-zombie-3' ||
  t === 'mimir' || t === 'jormungand' || t === 'skadi' || t === 'thor' || t === 'miguel' || t === 'jibril' || t === 'rafi' ||
  t === 'uri' || t === 'suriel' || t === 'acrasiel' || t === 'idol' || t === 'phillboss' || t === 'hunter' || isBountyType(t) ||
  // research/GHOST_BOSS.md: 幻影もボス扱いの全既定(HPバー/体勢値=紫/致命の一撃/崩壊演出/
  // 弾の小突きノックバック耐性…)をこの1テーブルから受け取る。
  isGuardianPhantom(t) ||
  // research/MUTANT_HERO.md: 英雄もボス級(会心・崩れ落ちる死・HPバー・押されなさ)。★「ボス戦」には入れない
  // (ENGAGEABLE_BOSS_TYPES の外=湧き抑制・施設ロック・守護霊召喚・撃破記録が付かない・社長裁定 #1)。
  isMutantHero(t) ||
  // research/LIBERTY_HORDE.md: 解放軍群の旗手もボス級(社長裁定2026-10-04)。英雄と同じく「ボス戦」には入れない。
  isLibertyBearer(t) ||
  // research/ASTRONAUT_HORDE.md: 宇宙飛行群もボス級(社長裁定2026-10-29)。「ボス戦」には入れない。
  isMutantAstro(t) ||
  // research/WRAITH_MUTANT.md: 亡霊もボス級(社長回答2026-10-29)。「ボス戦」には入れない(宇宙飛行群と同じ)。
  isMutantWraith(t) ||
  // research/LAKE_LORD.md §8-4: 湖の主もボス級。「ボス戦」には入れない(亡霊と同じ)。
  isLakeLord(t) ||
  // research/LAB_CRAWLER.md §4: ステージ2の変異塊の代理もボス級の固さ(社長「ノックバックしない・体勢は崩れない」)。「ボス戦」には入れない。
  isLabCrawlerProxyType(t);

/**
 * 囲い/救助イベント開始時の周辺一掃(`beginArenaEvent`/`beginRescueEvent`)で残す(=消さない)個体か。
 * §6.38 v6 B(賞金首)の保護3箇所のうち③。両イベントが同じ条件を複製していたので1箇所へ集約
 * (社長指示「一掃」= reaper/giantbat/pumpkin/裏ボス系/固定敵/クエスト対象は従来どおり残し、
 * 賞金首もここへ追加登録する)。
 */
export const isArenaSweepProtected = (e: Pick<Enemy, 'type' | 'fixed' | 'questTarget'>): boolean =>
  isReaperFamily(e.type) || e.type === 'giantbat' || isPumpkinTier(e.type) ||
  isHiddenBoss(e.type) || isBountyType(e.type) || !!e.fixed || !!e.questTarget
  || survivesEnemySweeps(e); // 案山子(変異体対策室の練習の的)は一掃で消さない

/**
 * ★クリティカルを「ボス式」(=固まらず**移動半減+CD2倍**・v0.25.2422/CRIT-UNIFY §9.2)で受ける型か。
 *
 * 社長指示v0.25.3169「パンプキン、クリティカルもちゃんと固まるように。紫は無い。ボスでは無いので。
 * 研究所レベル3も同じく」。**pumpkin / lab-zombie-3 は `isBossType` には入るが厳密にはボスではない。**
 *
 * なぜこの2体だけ外すのか(後任が「ボスなのに揃っていない」と言って戻さないように):
 * ボス式クリは「5秒の完全停止だとソウル式の**技を読む**戦いが成立しない」という理由で入れた仕組みで、
 * **紫(完全気絶=`applyBossPostureDamage`)へ向かう読み合いとセット**の設計。その紫の入口である
 * `isEngageableBoss` に、この2体は**そもそも入っていない**(=何をしても紫にならない)。
 * つまり「固まらない」不利だけを受け取り、見返りの紫が無い状態だった。⇒ 通常敵と同じ
 * 「クリ=固まる」へ戻す。**ここが唯一の出どころ**(半減窓とCD2倍の両方がこれを見る)。
 */
export const usesBossCrit = (t: EnemyType): boolean =>
  isBossType(t) && !isPumpkinTier(t) && t !== 'lab-zombie-3';

/**
 * ★弾・爆発の「小突きノックバック」で押されない型か(社長裁定v0.25.3494・案A)。
 *
 * 経緯(この関数が生まれた事故): 命中した全弾の共通ノックバック口(useGameLoop.ts)は
 * `type !== 'reaper' && type !== 'giantbat' && type !== 'pumpkin'` という**型名のベタ書き**で
 * 「重量級/ボスは弾では押されない」を表現していた(コメントにも "Heavies/bosses are immovable
 * so they don't get shoved around by chip damage" と明記)。ところが賞金首(bounty-*)も裏ボスも
 * **後から `isBossType` へ編入されたのにこのリストへ足されなかった**ため、実体は「城ボスだけ
 * 押されない」だった。そこへ v0.25.3476「ノックバックしたら技は中断」が乗り、
 * **小ボスは弾1発ごとに技が中断されて何も出せない**という実機バグになった(社長報告v0.25.3494)。
 *
 * ⇒ 型名リストをやめ、**「本当のボス(usesBossCrit)+パンプキン」**を唯一の出どころにする。
 * `pumpkin` を明示で足しているのは、usesBossCrit が(クリの扱いを通常敵へ戻すという別の理由で)
 * pumpkin/lab-zombie-3 を外しているため——**押されなさ**の観点ではパンプキンは従来どおり重量級側。
 * `lab-zombie-3` は従来から押される側なので、ここでは足さない(挙動を勝手に変えない)。
 *
 * 対象は**弾と爆発だけ**(社長裁定の範囲)。シールドバッシュ/犬/救急鞄/踏み鳴らし/四神/
 * スラッシャー追撃のような「押すことが目的の道具」は従来どおりボスも押す=そこで技が中断するのは
 * 意図どおりの挙動。
 */
export const resistsChipKnockback = (t: EnemyType): boolean =>
  usesBossCrit(t) || isPumpkinTier(t);

/** 「最終ボスを討伐した」扱いにしてよいキルか(v0.25.3029・社長裁定「二体」)。
 * グレン形態1(glenForm===1)の死はミッション進行を確定させない(討伐アテンションの後に形態2が湧く)。
 * 従来の散在パターン(type==='giantbat' && !fromEvent)の**唯一の後継**——finaleDefeated/bossKilled/
 * クリアフラグ/年表の判定は必ずこれを通す(監査指摘: 写し漏れ防止)。 */
export const isFinalBossKill = (e: Pick<Enemy, 'type' | 'fromEvent' | 'glenForm'>): boolean =>
  e.type === 'giantbat' && !e.fromEvent && e.glenForm !== 1;

/**
 * 討伐時に「アテンション」(時間停止 + カメラが現地へ寄って戻る)を出す対象か。
 *
 * ★`pumpkin` は除外(社長指示v0.25.2879)。パンプキンは**ウェーブで湧くエリート枠**で、
 * ボス系の中で唯一「1ランに何度も倒す」相手。そのたびに世界が止まってカメラが寄ると、
 * 刈る手触り(§コアループ①秒)が毎回途切れる。**崩壊演出・バナー・スロー・シェイクは残す**ので、
 * 討伐した手応えは維持したまま、進行を止める要素だけを外す。
 */
//
// ★`lab-zombie-3`(研究所レベル3)も除外(社長指示2026-10-10「研究所のレベル3は強個体であって、ボスではない。倒してもアテンションしない」)。
// isBossType には入っているが区分は**強個体**(usesBossCrit の注記と同じ扱い)=強個体の区分仕様に揃える。
export const getsDeathAttention = (t: EnemyType): boolean => isBossType(t) && !isPumpkinTier(t) && t !== 'lab-zombie-3';

// 討伐(KILL)時に「FF風クランブル」統一演出(triggerDramaticDeath・gameStore.ts)を出す対象か。
// ボス系は全員対象。ネームド/クエスト対象も従来どおり劇的な討伐を維持する。
// isNamed は型ではなく個体フラグなので Enemy を受け取る(isHiddenBoss/isBossTypeはEnemyType引数)。
// §6.38 v7(賞金首): 旧v6 A-5では`|| isBountyType(enemy.type)`を個別に足していたが、
// v7でisBossTypeへ賞金首がフル編入されたため`isBossType(enemy.type) && enemy.type !== 'pumpkin'`
// だけで自動的にtrueになる(賞金首はpumpkinではない)。重複登録なので撤去(討伐SE=ボス討伐SE流用
// との整合=劇的死亡を出す、という結論自体は不変)。
// ★`lab-zombie-3`(研究所レベル3)も pumpkin と同じく討伐イベントごと除外(社長「はい」2026-10-10。
//   「研究所のレベル3は強個体であって、ボスではない」→強個体の区分仕様=パンプキンと同じ死に方に揃える)。
// 訓練(M0)#9 の台本のハンター(m0NoReward)は撃破の演出(崩壊・討伐の帯・年表)を出さない=暗転へそのまま入る。
export const getsDramaticDeath = (enemy: Enemy): boolean =>
  !enemy.m0NoReward && (!!enemy.isNamed || !!enemy.questTarget || (isBossType(enemy.type) && !isPumpkinTier(enemy.type) && enemy.type !== 'lab-zombie-3'));

// KILL吹き飛び(死体・SKILL_BUILD_REDESIGN.md §26): この個体が「死体」(corpseUntil付き)か。
// これが唯一の判定=AI/攻撃/照準/被弾/対象選定の全経路がこの1関数で除外する(§26-2)。
export const isCorpse = (e: Pick<Enemy, 'corpseUntil'>): boolean => e.corpseUntil !== undefined;
/** 何も当たらない個体(英雄の昇天中=社長指示2026-10-05)。死体と同じく攻撃・照準の対象から外す。 */
// ステージ2の塊の叩き潰しの登場の生け贄(場面の最中=labBait.active)も同じ扱い: 自動の狙い・攻撃が当たらない(潰される役を最後まで務める・LAB_CRAWLER §11)。
// 亡霊のワープ中(消えて現れるまでの500ms・research/WRAITH_MUTANT.md §8 A3)も同じ。
// ★空中投げで投げられて飛んでいる敵(research/BRAWLER.md §34-6 #5)も、着いて爆撃するまでは何も当たらない(brThrown)。
// ★鞭で絡め取られて振り回されている・投げられて飛んでいる敵(research/WHIP_FOLLOWUP.md §8-7)も同じ: 弾は素通り・狙いから外す・ほかの当たりを受けない(whipHeld)。
// ★本編の孫悟空が2分で跳んで帰る最中(kenkiLeaveAt・utils/kenkiLeave)も同じ: 去り始めたら何も当たらない。
// ★湖の主が突き上げのために触手ごと潜っている間(research/LAKE_LORD.md §4-4・lakeLordHidden)も同じ。
export const isUntouchable = (e: Pick<Enemy, 'bossState' | 'labBait' | 'wraithPhased'> & Pick<Partial<Enemy>, 'brThrown' | 'whipHeld' | 'kenkiLeaveAt' | 'lakeLord'>): boolean => e.bossState === 'hero-ascend' || isJormBurrowState(e.bossState) || !!e.labBait?.active || !!e.wraithPhased || !!e.brThrown || !!e.whipHeld || e.kenkiLeaveAt !== undefined || (e.lakeLord !== undefined && lakeLordHidden(e.lakeLord.phase));

// UNIQUE_WEAPONS.md §19-3(監査A2・A9の是正): 銃の自動照準(weaponUtils.ts の module-local
// `pickTarget`)と**同じ選び方**を、Player型に縛られない座標引数の形へ切り出したもの。
// 「最寄り(=中心距離ではなく aimEnemyDist2=当たり判定の矩形の最近点)・スタン中は最終手段」の
// 2段構えは元の pickTarget と1bit同値(weaponUtils.pickTarget はこの関数へ委譲する)。
// オーナーがプレイヤーとは限らないサブウェポン(金環・守護霊発動)がプレイヤー中心を素通しせず
// 呼べるように、ここへ置く(enemyUtils.ts は gameStore を import しないので循環参照が起きない)。
// maxDist2 を渡すとその外の敵を除外(既定=無制限。銃の自動照準は射程ゲートを別に持つため無制限のまま)。
// ★near2(社長指示2026-11-02「近くにクリティカルの敵がほかにいない場合は、銃でうつ」): スタン中(クリティカル)は最終手段のまま、
// ただし「最終手段」を**近く(near2=射程²)の中で**判断する。旧: 盤上に1体でもスタンしていない敵が居ればそちらを選び、
// それが射程の外だと射程ゲートで撃たない=近くのスタン中の敵を永遠に撃たなかった。
// 順: 近くのスタンしていない敵 → 近くのスタン中の敵 → (近くに誰も居ない時は従来どおり)スタンしていない最寄り → スタン中の最寄り。
// near2 を渡さなければ(=Infinity)従来と1bit同値。
const choosePreferLive = (
  live: Enemy | null, liveD2: number, stunned: Enemy | null, stunnedD2: number, near2: number,
): Enemy | null => {
  if (live && liveD2 <= near2) return live;
  if (stunned && stunnedD2 <= near2) return stunned;
  return live ?? stunned;
};

export const pickNearestTarget = (
  pcx: number, pcy: number, enemies: readonly Enemy[], gameTime: number, maxDist2 = Infinity,
  isBlocked?: (e: Enemy) => boolean, near2 = Infinity,
): Enemy | null => {
  if (isBlocked) return pickNearestUnblocked(pcx, pcy, enemies, gameTime, maxDist2, isBlocked, near2);
  let best: Enemy | null = null;
  let bestD2 = Infinity;
  let bestStunned: Enemy | null = null;
  let bestStunnedD2 = Infinity;
  for (const e of enemies) {
    if (isCorpse(e)) continue;
    if (isUntouchable(e)) continue; // 英雄の昇天中(社長指示2026-10-05)は狙わない=被弾もしない
    const d2 = aimEnemyDist2(pcx, pcy, e);
    if (d2 > maxDist2) continue;
    const stunned = e.stunUntil !== undefined && gameTime < e.stunUntil;
    if (stunned) {
      if (d2 < bestStunnedD2) { bestStunnedD2 = d2; bestStunned = e; }
    } else if (d2 < bestD2) {
      bestD2 = d2; best = e;
    }
  }
  return choosePreferLive(best, bestD2, bestStunned, bestStunnedD2, near2);
};

/**
 * ★`pickNearestTarget` の「遮られている敵は飛ばす」版(社長「推薦で」2026-10-25: 壁や遮蔽物の向こうの敵にはオート射撃しない)。
 * 近い順に並べて、遮られていない最初の1体を返す(スタン中は従来どおり最終手段)。遮りの判定は近い順に、
 * 見つかるまでしか呼ばない=大抵1〜2回で済む。全員遮られていれば null(=撃たない)。
 */
const pickNearestUnblocked = (
  pcx: number, pcy: number, enemies: readonly Enemy[], gameTime: number, maxDist2: number,
  isBlocked: (e: Enemy) => boolean, near2 = Infinity,
): Enemy | null => {
  const live: { e: Enemy; d2: number }[] = [];
  const stunned: { e: Enemy; d2: number }[] = [];
  for (const e of enemies) {
    if (isCorpse(e) || isUntouchable(e)) continue;
    const d2 = aimEnemyDist2(pcx, pcy, e);
    if (d2 > maxDist2) continue;
    (e.stunUntil !== undefined && gameTime < e.stunUntil ? stunned : live).push({ e, d2 });
  }
  const firstOpen = (list: { e: Enemy; d2: number }[]) => {
    list.sort((a, b) => a.d2 - b.d2);
    for (const c of list) if (!isBlocked(c.e)) return c;
    return null;
  };
  const l = firstOpen(live), s = firstOpen(stunned);
  return choosePreferLive(l?.e ?? null, l?.d2 ?? Infinity, s?.e ?? null, s?.d2 ?? Infinity, near2);
};

// KILLされた通常敵が「死体化」の対象になり得るか(ボス系/ネームド/クエスト対象=getsDramaticDeath系は
// 従来どおり対象外・§26-1)。判定は「型」ではなく getsDramaticDeath と同じ安全側の合わせ技:
// isBossType は pumpkin(getsDramaticDeathは false)も含むため、ボス系は型だけで丸ごと除外する。
// §6.38 v7(賞金首): 旧v6 A-5では`&& !isBountyType(enemy.type)`を個別に足していたが、
// v7でisBossTypeへ賞金首がフル編入されたため`!isBossType(enemy.type)`だけで自動的にfalse
// (=対象外)になる。重複登録なので撤去(討伐時は死体化させず即除去=劇的死亡演出と整合、という
// 結論自体は不変)。
// ★v0.25.3704(社長報告「(パンプキンの)ジャンプをカウンターでちょうど倒すと消える」): pumpkin は
// v0.25.3168裁定で討伐イベント(getsDramaticDeath)から除外され、かつ isBossType なのでここでも
// 死体化から除外=**死亡演出が両方とも無い「隙間」に落ちてパッと消えていた**(慣性MUST違反)。
// 討伐イベント無しの裁定はそのまま、死に方は通常敵と同じ死体吹き飛びを与える(pumpkinだけ例外編入)。
// lab-zombie-3 も同じ理由で編入(討伐イベントを外した=死体吹き飛びが無いとパッと消える・2026-10-10)。
export const corpseEligible = (enemy: Pick<Enemy, 'type' | 'isNamed' | 'questTarget'>): boolean =>
  (!isBossType(enemy.type) || isPumpkinTier(enemy.type) || enemy.type === 'lab-zombie-3') && !enemy.isNamed && !enemy.questTarget;
// ★社長指示v0.25.3168「パンプキンは厳密にはボスではないので討伐イベントいらない」:
// pumpkin を**討伐イベントごと**除外する(崩壊/バナー「◯◯を討伐」/閃光/リング/シェイク/スロー)。
// 旧: v0.25.2879 では「時間停止+カメラ寄り(getsDeathAttention)」だけを外し、崩壊やバナーは残していた。
//     今回はその残りも要らない、という裁定。
// ※**ネームド/クエスト対象は先に true になる**ので、宿敵化したpumpkin等が居ても演出は残る
//   (型だけで切ると、そちらまで巻き添えで地味になる)。

// Stage director: which enemy types are eligible at this gameTime, and how
// likely each is to be picked. Modeled after Mad Forest's gentle ramp.
interface EnemyWeight { type: EnemyType; weight: number; }

// エリア補正テーブル v2(社長承認・分布図再構築 DISTRIBUTION_REDESIGN.md②)。
// finalWeight = baseWeight × areaWeight[area]。0 のエリアは候補から除外。
// 添字 = エリア(0 軍備 / 1 研究 / 2 デンジャー / 3 未確認 / 4 深層)。
// 設計原則: 深部でもチャフ(bat/skeleton)を絶滅させない(緩シーン/キルフローの枯渇防止)。
// 深さの恐怖は AREA_BASE_DIFFICULTY(強さ倍率)と重い型の比率で出す。zombieは深部で比率を下げる。
const AREA_WEIGHT: Partial<Record<EnemyType, number[]>> = {
  bat:      [1.0, 0.7, 0.35, 0.25, 0.2 ], // 旧 [1.0,0.7,0,0,0]
  skeleton: [1.0, 1.0, 0.8,  0.5,  0.35], // 旧 [1.0,1.0,0.8,0,0]
  zombie:   [0.6, 1.0, 1.0,  0.9,  0.7 ], // 旧 [0.6,1.0,1.0,1.0,0.8]
  plant:    [0,   1.0, 1.0,  1.0,  1.0 ],
  ghost:    [0,   0,   0.8,  1.0,  1.1 ],
  // PACING_REDESIGN.mdバッチ3完成版(Tank化・社長指示): 通常湧きプールから撤退(全エリア0)。
  // 以後の出現経路はgatePressureの配役投入(0.50/0.65跨ぎ)/講習・狩猟のfeaturedFloor/
  // セットピース/イベントプロデューサーのみ(L4DのTank/Hunterと同じ「意図した瞬間に落とす」設計)。
  // 旧 werewolf [0,0,0.7,1.1,1.2] / pumpkin [0,0,0,0.1,0.3]。
  werewolf: [0,   0,   0,    0,    0   ],
  pumpkin:  [0,   0,   0,    0,    0   ],
  lich:     [0,   0,   0.7,  1.1,  1.2 ], // 重み付けはウェアウルフと同等(社長指示)。出現はステージ4/5(下の allowLich でゲート)。
};

// 型ごとの基礎重み(既存値を定数化)。仕様§6/§7: 型の解禁・比率は時間ではなくエリア補正だけで決める。
// finalWeight = BASE_WEIGHT × AREA_WEIGHT[area]。0 のエリアは候補から除外。
// giantbat / reaper / lab-zombie は通常プールに含めない(§10。別経路で出す)。
const BASE_WEIGHT: Partial<Record<EnemyType, number>> = {
  bat:      100,
  skeleton: 55,
  zombie:   45,
  plant:    14,
  ghost:    45,
  werewolf: 45,
  pumpkin:  22,
  lich:     45, // ステージ4/5(allowLich でゲート)。重みはウェアウルフと同等(社長指示)。
};

// 難易度③(種類軸): escalation で「重い型」の重みを乗算で底上げ(過剰育成なら手強い種類が増える)。
// esc=0 なら 1 倍で現状と完全一致(安全)。
const DDA_TOUGH_TYPES = new Set<EnemyType>(['werewolf', 'pumpkin', 'lich']);
const DDA_VARIETY_ESC_K = 1.8; // esc=1 で重い型の重み ×2.8(私案)
const SCENE_FEATURED_BOOST = 2.5; // シーンで featured 指定した型の重み倍率(乗算バイアス・私案)
const SCENE_SUPPRESSED_MULT = 0.4; // シーンで suppressed 指定した型の重み倍率(社長指示: 緩の時のゾンビ抑え・私案)
// DISTRIBUTION_REDESIGN.md①/PACING_REDESIGN.mdバッチ1.5: featured指定された型は、シーンが
// featuredFloor=true の時だけ、エリア制限(重み0)を無視できる床(0.5)を持つ。無双(mowdown)の
// bat/skeleton等、エリアで本来出現不可の型をシーンの演出として出すための特例。
// バッチ1.5の教訓: floorを常時有効にすると「チャフのための床」が関所シーンの問題児(パンプキン/犬)
// の裏口になり、序盤ゾーンの関所でも出現してしまう事故が起きた。床は floorAllowed=true の呼び出し
// (講習/mowdownシーン)でのみ効かせ、関所シーンは false でエリア規約に完全準拠させる。
const FEATURED_MIN_AREA_WEIGHT = 0.5;
// PACING_REDESIGN.mdバッチ3(最小版): 関所中のgatePressureが「今許可されている問題児」以外を
// 完全ブロック(重み0)するための引数。suppressed(×0.4の部分抑制)とは別物=許可外は0でなければ
// ならない(「suppressed扱い(重み0)」という設計書の指示どおり)。関所以外(緩シーン)では常に空配列。
// 型選択は「現在エリアの areaWeight」で決める(仕様§6)。esc で重い型に重み加算、featured でシーンの強調型に重み加算。
// featured/suppressed は乗算バイアス=エリアで出現不可(重み0)の型は0のまま(エリア規約を尊重)。
// ただし featured は floorAllowed=true の時だけ FEATURED_MIN_AREA_WEIGHT の床を持つ(上記)。
const CHAFF_TYPES: EnemyType[] = ['bat', 'skeleton', 'zombie'];
const selectEnemyType = (area: number, allowLich = false, esc = 0, featured: EnemyType[] = [], suppressed: EnemyType[] = [], floorAllowed = false, blocked: EnemyType[] = [], mix?: ChaffMix): EnemyType => {
  const toughBoost = 1 + Math.max(0, esc) * DDA_VARIETY_ESC_K;
  // baseWeight × エリア補正(featuredはfloorAllowed時のみ床あり) ×(重い型なら toughBoost)×(シーン強調なら SCENE_FEATURED_BOOST)×(シーン抑えなら SCENE_SUPPRESSED_MULT)、blockedは強制0。
  const pool = (Object.entries(BASE_WEIGHT) as [EnemyType, number][])
    .filter(([type]) => type !== 'lich' || allowLich) // lich はステージ4(雪原)/5(戦場)限定
    .map(([type, w]) => {
      if (blocked.includes(type)) return { type, weight: 0 };
      // 洋館通路(corridorSpawnEnabled): 抱卵型(ghost)=緑卵の撒き手は出さない(v0.25.2145・社長指示
      // 「緑卵も出現しないで」。世界生成の卵はsetMinesDisabledで停止済み=残る産卵ソースを湧きから断つ)。
      if (corridorSpawnEnabled && type === 'ghost') return { type, weight: 0 };
      const areaW = (AREA_WEIGHT[type]?.[area]) ?? 0;
      const effAreaW = (floorAllowed && featured.includes(type)) ? Math.max(areaW, FEATURED_MIN_AREA_WEIGHT) : areaW;
      return { type, weight: w * effAreaW * (DDA_TOUGH_TYPES.has(type) ? toughBoost : 1) * (featured.includes(type) ? SCENE_FEATURED_BOOST : 1) * (suppressed.includes(type) ? SCENE_SUPPRESSED_MULT : 1) };
    })
    .filter(e => e.weight > 0);
  // PACING_REDESIGN.mdバッチ3.5-A(チャフ配合): mix指定時は、チャフ3種(bat/skeleton/zombie)の
  // 合計重み(=エリア規約どおりの総量。出現可否/総量は変えない)は保ったまま、内訳だけを役割比率で
  // 置き換える。mix未指定のシーンはこのブロックを素通りし、既存挙動と完全に一致する。
  if (mix) {
    const chaffTotal = pool.filter(e => CHAFF_TYPES.includes(e.type)).reduce((s, e) => s + e.weight, 0);
    if (chaffTotal > 0) {
      const norm = normalizeChaffMix(mix);
      for (const entry of pool) {
        if (entry.type === 'bat') entry.weight = chaffTotal * norm.bat;
        else if (entry.type === 'skeleton') entry.weight = chaffTotal * norm.skeleton;
        else if (entry.type === 'zombie') entry.weight = chaffTotal * norm.zombie;
      }
    }
  }
  if (pool.length === 0) return 'zombie'; // 安全網(zombie は全エリアで出現可)
  const total = pool.reduce((s, p) => s + p.weight, 0);
  let r = spawnRng() * total;
  for (const entry of pool) {
    r -= entry.weight;
    if (r <= 0) return entry.type;
  }
  return pool[pool.length - 1].type;
};

// 研究所スキン(stage-2)専用の湧き選択: 研究所テストで作ったラボ用ゾンビ(Lv1/2/3)のみ。
// 序盤=Lv1中心、中盤でLv2、後半に巨体Lv3がたまに混ざる(時間で難度上昇)。
export const selectLabEnemyType = (gameTime: number): EnemyType => {
  const t = gameTime;
  const pool: EnemyWeight[] = [{ type: 'lab-zombie-1', weight: 100 }];
  if (t >= 45000)  pool.push({ type: 'lab-zombie-2', weight: 45 });  // 0:45
  if (t >= 150000) pool.push({ type: 'lab-zombie-3', weight: 16 });  // 2:30 巨体は控えめ
  if (t >= 150000) pool[0].weight = 55; // 後半は Lv1 を減らして重い個体を増やす
  if (t >= 240000) pool[0].weight = 32;
  const total = pool.reduce((s, p) => s + p.weight, 0);
  let r = spawnRng() * total;
  for (const entry of pool) {
    r -= entry.weight;
    if (r <= 0) return entry.type;
  }
  return pool[pool.length - 1].type;
};

// ---- エリア(距離)モデル ------------------------------------------------------
// 区域: 0 軍備配置(0-1500) / 1 研究対象(1500-3000) / 2 デンジャー(3000-5000) /
//       3 未確認汚染(5000-7500) / 4 深層域(7500-)。距離 = スタート地点(原点)からの距離。
export const AREA_COUNT = 5;
// エリア名(進入バナー・PACING_REDESIGN.mdバッチ2の最深到達telemetry表示で共有)。
export const AREA_ZONE_NAMES = ['軍備配置区域', '研究対象区域', 'デンジャーゾーン', '未確認汚染エリア', '深層域'];
// ★B1 v3(research/THEONE_ROUND2.md §1): 境界の線に焼き付ける英語名(侵入禁止テープの文字。深い側の区域名を書く)。
export const AREA_ZONE_NAMES_EN = ['ARMAMENT ZONE', 'RESEARCH AREA', 'HAZARD ZONE', 'SUSPECTED CONTAMINATION', 'THE DEEP']; // 1つの機関が引いたテープとして語彙を揃える(検収クリエイティブ監査)。社長が直してよい
// 区域境界(px・原点からの距離)。PACING_PUZZLE.md §5.17 M14の「深さの壁」4本と同じ値。
// ★v0.25.4293(社長裁定2026-09-14): 素の値 1500/3000/5000/7500 を WORLD_DIST_SCALE(1.5)で伸ばす
// → 2250/4500/7500/11250。訓練ステージ(M0)は素の値のまま(台本が境界に載っている)=setAreaDistanceScale(false)。
export const AREA_THRESHOLDS_BASE = [1500, 3000, 5000, 7500];
export const AREA_THRESHOLDS = AREA_THRESHOLDS_BASE.map(worldDist);
let areaScaleEnabled = true;
/** 訓練ステージ(M0)では false=区域判定を素の境界(1500/3000/5000/7500)で行う。resetGame が出撃ごとに1回セット。 */
export const setAreaDistanceScale = (enabled: boolean): void => { areaScaleEnabled = enabled; };
export const activeAreaThresholds = (): readonly number[] => (areaScaleEnabled ? AREA_THRESHOLDS : AREA_THRESHOLDS_BASE);
/**
 * ★**原点からの距離 → 区域インデックス。これが唯一の正本。**
 *
 * 世界の距離スケール(×1.5・v0.25.4293)で境界が動くので、**境界の数字をどこかへ写してはいけない**。
 * 実際 `useGameLoop.ts` に同じ判定が素の値(1500/3000/5000/7500)でベタ書きされており、スケール後に
 * **世界へ区域の定義が2つある状態**になっていた(v0.25.4450で一本化)。そこから、区域バナー・
 * 囲いゲート①②・凶悪ハンター・紅き夜・リザルトの最深到達が**全部ひとつ内側の区域で動いていた**。
 * 距離から区域を引きたい時は、必ずこの関数(か `areaIndexForPos`)を呼ぶ。
 */
export const areaIndexForDist = (distPx: number): number => {
  const t = activeAreaThresholds();
  for (let i = t.length - 1; i >= 0; i--) if (distPx >= t[i]) return i + 1;
  return 0;
};

export const areaIndexForPos = (x: number, y: number): number => {
  // 洋館通路(corridorMode・v0.25.2128・社長指示): 拠点/エリア構造なし。裏側のステータスは
  // 全域「未確認汚染エリア」(index3)扱い=難易度1.75倍・未確認の湧き構成・最大敵数10。
  if (corridorSpawnEnabled) return 3;
  return areaIndexForDist(Math.hypot(x, y));
};

// エリア基礎難易度倍率(社長指定)。最終倍率 = エリア基礎 × 色付き倍率(時間スケールは廃止)。
// export: §6.38(賞金首)のHPスポーン後パッチ(2000×実効難易度倍率)が同じ表を引くため。
export const AREA_BASE_DIFFICULTY = [1.0, 1.2, 1.45, 1.75, 2.1];
/**
 * ★深層域の HP・攻撃力(社長指示2026-11-04「深層域はHP・攻撃力が4倍」)。**実際に深層域(区域4)で湧いた個体だけ**に、
 * 上の表の 2.1 に代えて掛ける。時間で迫る仮想区域(timeDifficulty・10分で区域4相当)は表の 2.1 のまま=
 * 浅い場所で10分を過ぎても4倍にはならない(「深層域は」の指示の範囲だけを変える)。速さ・色の率は従来どおり。
 * 固定強度の型(死神・裏ボス・変異体ほか)と研究所の敵は従来どおり対象外。
 */
export const DEEP_ZONE_STRENGTH_MULT = 4;
export const areaStrengthBase = (realArea: number, effArea: number): number =>
  realArea >= 4 ? DEEP_ZONE_STRENGTH_MULT : lerpAreaTable(AREA_BASE_DIFFICULTY, effArea);
/**
 * ★区域ごとの**体力**の倍率(社長指示2026-12-06「エリア毎の敵の硬さをもっと差をつけたい」→
 * 「エリア1 1から1.5 / エリア2 1.5から2 / エリア3 2から2.5 / エリア4 2.5から3 / エリア5 4.5から5」)。
 * 湧いた区域(実エリア)の開始値に、時間で足す: 5:00 で +0.5(社長「5分後がそれで」)・10:00 で +1.0(「10分後はさらに上」=同じ傾きで続ける)・
 * 10:00 以降は据え置き(時間の強さの頭打ち TIME_DIFFICULTY_PEAK_MS と同じ)。
 * 区域の差は時間が経っても残る(旧: 実効エリア max(実,時間) で浅い区域も深い区域の値へ寄っていた)。
 * **攻撃力は従来の areaStrengthBase のまま**(体力だけを分けた)。速さ・色の率・アイテムの段も従来どおり。
 */
export const AREA_HP_START = [1.0, 1.5, 2.0, 2.5, 4.5];
export const AREA_HP_TIME_ADD = 1.0;             // 10:00 で足し切る量(5:00 で +0.5)
export const AREA_HP_TIME_FULL_MS = 10 * 60 * 1000;
export const areaHpBase = (realArea: number, gameTimeMs: number): number => {
  const i = Math.max(0, Math.min(AREA_HP_START.length - 1, Math.floor(realArea)));
  const k = Math.max(0, Math.min(1, dpsSimStrengthTime(gameTimeMs) / AREA_HP_TIME_FULL_MS)); // 強さの時刻(DPSシミュの上書きも同じ1本)
  return AREA_HP_START[i] + AREA_HP_TIME_ADD * k;
};
// エリア別の「速さ」倍率(社長指定v0.25.2317)。敵の移動速度と敵弾の弾速に掛ける。
// 研究対象区域までは等速(1.0)、デンジャー以降で 1.2 → 1.5 → 2.0 と上がる。
// HP/攻撃力(AREA_BASE_DIFFICULTY)とは別軸=「硬さ」ではなく「捌く難しさ」で深さを表現する。
// 固定強度タイプ(ジャイアント/死神/裏ボス/ラボ専用敵)は従来どおり対象外(強さ一定の設計を守る)。
export const AREA_SPEED_MULT = [1.0, 1.0, 1.2, 1.5, 2.0];
// エリアごとの敵最大数(社長指定)。useGameLoop の通常湧き上限に使用。
export const AREA_MAX_ENEMIES = [5, 7, 10, 10, 10];

// この敵タイプはこのエリアで出現可能か。AREA_WEIGHT が 0 のエリアでは無効(=距離リサイクル対象)。
// 定義がないタイプ(ラボ系/reaper)は常に有効(エリア制限なし)。
export const isValidForArea = (type: EnemyType, area: number): boolean => {
  const w = AREA_WEIGHT[type]?.[area];
  return w === undefined || w > 0;
};

const difficultyRankForArea = (area: number): DifficultyRank => {
  switch (area) {
    case 1: return 'strong';
    case 2: return 'elite';
    case 3: return 'danger';
    case 4: return 'danger';
    default: return 'normal';
  }
};

// Global enemy toughness multiplier on top of the difficulty ramp. Bumped so
// fights are chunkier and ammo/positioning matter more. Damage is unaffected.
/**
 * ★湧きの乱数(TEST_HANDOFF/REQUEST-devbridge.md C・`utils/seededRng.ts`)。
 * **`?seed=` が無ければ `Math.random` そのもの**なので、通常プレイの分布は1ビットも変わらない。
 * ★**このファイルの中だけで閉じている**——型の抽選・色個体の抽選・出現辺・初期ずらしを呼ぶ
 * `generateEnemy` の**呼び出し元18箇所は1行も変えていない**(引数を引き回す必要が無い形にした)。
 * ★例外(PACING_PUZZLE.md §17-11 B1b): `welcomeScript.ts` の `welcomeSpawnAt` だけ、湧き位置の
 * 乱数を「既存の通常湧きと同じ流れ」に揃えるためexport経由で読む(再現性を壊さないため専用の
 * 別ストリームを新設しない・設計書の指名どおり)。
 */
export const spawnRng = makeSeededRng('spawn');

const ENEMY_HP_MULT = 5;
// Global enemy speed multiplier — slows the whole bestiary for a more
// deliberate, survival-horror pace (matches the slower player).
const ENEMY_SPEED_MULT = 2 / 3;

// ---- 色付き(影の色)個体 ----------------------------------------------------
// 影の色で表現(本体の見た目は同じ・旧装飾=黒翼/紫角/赤翼/リング等は廃止)。色ごとに強さ倍率(社長指定)。
// ジャイアント未満の一般敵のみ対象。ジャイアント/死神/特別敵には付かない(強さ一定)。
// §5.21-追補7(社長決定v0.25.1574): 攻撃/HPを別テーブルへ分離(旧単一 COLOR_TIER_MULT は廃止)。
const COLOR_TIER_DMG_MULT: Record<EnemyColorTier, number> = { blue: 1.5, purple: 2, red: 3 };
const COLOR_TIER_HP_MULT: Record<EnemyColorTier, number> = { blue: 2, purple: 3, red: 5 };
// PACING_PUZZLE.md §5.15 M15(社長決定・既定ON): 体格拡大は廃止し、本体tint(pixiScene.ts)で
// 見分ける方式へ統一(サイズ差はネームド×1.5の専売にして「大きい=宿敵/色=レア」の2軸を濁らせない)。
// ?raretint=0で旧(体格拡大+影のみ・tintなし)へ復帰(pixiScene.tsの同名パラメータと対で効く)。
const RARE_TINT_ENABLED = typeof window === 'undefined' || new URLSearchParams(window.location.search).get('raretint') !== '0';
const COLOR_TIER_SIZE_MULT: Record<EnemyColorTier, number> = RARE_TINT_ENABLED
  ? { blue: 1, purple: 1, red: 1 }
  : { blue: 1.1, purple: 1.2, red: 1.3 }; // 旧値(青1.1/紫1.2/赤1.3・+10%刻み)
// ★色ティア(青/紫/赤)の抽選だけを通さない型(v0.25.5067・社長報告2026-10-16「ハンターがずっと紫のまま」「普通に遠くを歩いてる時でも紫」)。
// ハンターは専用コントローラ(useGameLoop)で出す**ボス級**なのに、`spawnEnemyAt` の雑魚向け色抽選を素通りして
// 深いエリアでは紫/青/赤のレア個体になっていた(体が常時 0xbb66ff に染まる・HP/攻撃にも色倍率が乗る)。
// エリアによる強さのスケールは従来どおり(CONSTANT_STRENGTH_TYPES には入れない=1bit不変)。色だけ外す。
const COLOR_TIER_EXEMPT_TYPES = new Set<EnemyType>(['hunter']);
// 「強さ一定」タイプ(距離/色でスケールしない)。将来の特別敵もここへ追加して除外する。
const CONSTANT_STRENGTH_TYPES = new Set<EnemyType>(['giantbat', 'reaper', 'hangedman', 'mimir', 'jormungand', 'skadi', 'thor', 'miguel', 'jibril', 'rafi', 'uri', 'suriel', 'acrasiel', 'idol', 'bounty-ranged', 'bounty-melee', 'bounty-balance', 'bounty-maiko',
  // research/GHOST_BOSS.md(幻影・裏ボス方式): エリア/距離/時間/色でスケールしない=色ティア抽選の対象外。
  'guardian-phantom',
  // PACING_PUZZLE.md §10-14#3(フィル): HPはスポーン時にSTAGE_BOSS_HEALTH_BY_STAGE['stage-ex1']で
  // 上書きするのが唯一の実効値。ここへ入れないとエリア/色補正でENEMY_STATSの500(プレースホルダ)が
  // 変動してしまう(上書き前提が崩れる)。
  'phillboss',
  // research/MUTANT_HERO.md(英雄): HPはスポーン時に固定値(上限20000・出てくる時10000)で上書きする(§1b)。
  'mutant-hero',
  // research/LIBERTY_HORDE.md(旗手): 同上。
  'mutant-liberty',
  // research/ASTRONAUT_HORDE.md(宇宙飛行群): 同上(体力はスポーン側が決める)。
  'mutant-astro',
  // research/WRAITH_MUTANT.md(亡霊): 同上。
  'mutant-wraith',
  // research/LAKE_LORD.md(湖の主): 同上。
  'lake-lord']);
// ステージ2(ラボ)専用の敵は固定難易度(エリア/色/時間で変動させない・社長指定)。lab-zombie 本来のステータスを使う。
const LAB_FIXED_TYPES = new Set<EnemyType>(['lab-zombie-1', 'lab-zombie-2', 'lab-zombie-3']);
// エリア → [青影, 紫影, 赤影] の出現確率(絶対値・社長指定)。残りは無色。
const COLOR_RATE_BY_AREA: [number, number, number][] = [
  [0,    0,    0   ], // 軍備配置
  [0.03, 0,    0   ], // 研究対象
  [0.05, 0.01, 0   ], // デンジャー
  [0.07, 0.02, 0.01], // 未確認汚染
  [0.12, 0.06, 0.02], // 深層域
];
// 難易度③(強さ軸): escalation(0..1)で色付き(=強い)個体の出現率を乗算で底上げ。
// esc=0 なら boost=1 で現状と完全一致(安全)。エリア基礎が0(軍備配置)なら 0×boost=0 のまま。
const DDA_COLOR_ESC_K = 2.5;   // esc=1 で色出現率 ×3.5(私案)
const DDA_COLOR_SUM_CAP = 0.85; // 色付き合計確率の上限(無色を必ず一定残す)
// DISTRIBUTION_REDESIGN.md③: rareMult はシーン(緩=0/無双=0.5/関所≥1.2)×Rank増幅の演出レバー。
// レアの基礎率(COLOR_RATE_BY_AREA)は距離のまま=土台。rareMult=1で従来と完全一致。
// noRed=true で**赤の帯だけを0**にする(社長指示2026-08-23・ハーベストのコマ)。赤に当たっていた
// 確率は無色へ落ちる(青・紫の率は変わらない)。判定の根拠は scriptPuzzle.ts の `noRedTierForKoma`。
const rollColorTierForArea = (area: number, esc = 0, rareMult = 1, noRed = false): EnemyColorTier | undefined => {
  const base = COLOR_RATE_BY_AREA[area] ?? COLOR_RATE_BY_AREA[0];
  const boost = (1 + Math.max(0, esc) * DDA_COLOR_ESC_K) * Math.max(0, rareMult);
  let b = base[0] * boost, p = base[1] * boost, red = noRed ? 0 : base[2] * boost;
  const sum = b + p + red;
  if (sum > DDA_COLOR_SUM_CAP) { const s = DDA_COLOR_SUM_CAP / sum; b *= s; p *= s; red *= s; }
  const r = spawnRng();
  if (r < red) return 'red';
  if (r < red + p) return 'purple';
  if (r < red + p + b) return 'blue';
  return undefined;
};

// 錬金術の召喚ユニットが敵タイプの見た目/速度を流用するための取得関数。
export const getEnemyBaseSpeed = (type: EnemyType): number => ENEMY_STATS[type].speed * ENEMY_SPEED_MULT;
export const getEnemyBaseSize = (type: EnemyType): { width: number; height: number } =>
  ({ width: ENEMY_STATS[type].width, height: ENEMY_STATS[type].height });

// resolveEnemyTarget が必要とする最小形(実召喚 Summon のほか、フレアガンの疑似召喚
// FlarePseudoSummon=utils/flareGun.ts も構造的に一致する。§6.6 M29)。
/**
 * research/ESCORT_TARGETED.md §4: 進軍NPC(軍人)を狙う側か。ボスのヘイト表(HATE_TRACKED_BOSS_TYPES)に**入っていない敵全部**
 * =雑魚・強個体(パンプキン/削岩型/伐採人)・ハンター。ボス級はヘイト表(§5=ダメージの割合+近さ)で決めるのでここでは扱わない。
 * 除外(狙いは今のまま): 英雄(変異)・解放軍群の旗手=中立 / 死神系(本体・使者)=プレイヤーを追う終端 / 幻影=プレイヤーの写し(自前の近接を持つ決闘相手)。
 */
export const isEscortAggroMob = (t: EnemyType): boolean =>
  !isHateTrackedBossType(t) && !isBodyWallBoss(t) && !isReaperFamily(t) && !isHangedman(t) && !isGuardianPhantom(t);

export interface SummonTargetLike {
  kind: Summon['kind'];
  /** 守護霊が紐付いているボスのid(v0.25.3862: ボスのヘイト追従で「自分に紐付いた霊か」を見る)。 */
  ghostBossId?: string;
  /** 英雄の犬(hero-dog)が去りかけなら時刻が入る(research/HERO_DOG.md: 去りかけの犬は狙わない)。 */
  expiresAt?: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

// 敵のターゲット解決(錬金術): 既定はプレイヤー中心。aggroRange 内に、プレイヤーより近い
// 通常召喚ユニットがいればそれを狙う(ソフト/局所、ハードヘイト固定にしない)。summons は ≤3 で軽量
// (+フレアガン着弾中は疑似召喚が数個加わる程度)。
export const resolveEnemyTarget = (
  enemy: Enemy,
  player: Player,
  summons: readonly SummonTargetLike[],
  aggroRange: number,
  // シーカー発動中などでプレイヤーを標的にできない場合 true。召喚がいればそれを狙い、
  // いなければ hidden=true(=狙う相手なし。呼び出し側で待機/非発砲にする)。
  playerHidden = false,
  // v0.25.2490(雑魚ヘイト): ghostHateUntil の期限判定に使う現在gameTime。未指定(旧呼び出し)は
  // ラッチ無効=雑魚はゴーストを狙わない側に倒れる(既定候補からの除外は常に効く)。
  gameTimeNow?: number,
  // research/MUTANT_HERO.md §3-2(社長「敵の近くにいたら、敵も彼を狙う」): 画面内に居る英雄(中立)。
  // 雑魚・強個体は、英雄がプレイヤーより近い時は英雄を追う/撃つ(近さだけ・v0.25.5105)。ボスはヘイト側(hateTarget='hero')で英雄を見る。
  // 未指定=英雄なし=従来と1bit同じ。呼び手は英雄が画面外なら渡さない。
  hero?: { id: string; x: number; y: number; width: number; height: number } | null,
  // research/ESCORT_TARGETED.md §4/§5: 進軍NPC(軍人)の候補(画面内で倒れていない・体の中心座標)。
  // 雑魚・強個体・ハンター(isEscortAggroMob)は、気づく距離(aggroRange)の内側でプレイヤー/召喚より近い軍人を追う
  // (今の相手 enemy.targetEscortId に20%の粘着)。ボスは hateTarget が 'escort:<id>' ならその軍人を追う(ヘイトは技のロック時に決まる)。
  // 未指定/空=従来と1bit同じ。
  escorts?: readonly EscortAggroCandidate[],
): { x: number; y: number; isSummon: boolean; hidden: boolean; escortId?: string } => {
  const ex = enemy.x + enemy.width / 2;
  const ey = enemy.y + enemy.height / 2;
  const px = player.x + player.width / 2;
  const py = player.y + player.height / 2;
  if (hero && hero.id !== enemy.id && !isHeroLureExempt(enemy.type)) {
    const hx = hero.x + hero.width / 2, hy = hero.y + hero.height / 2;
    if (mobPrefersHero(ex, ey, hx, hy, playerHidden ? Infinity : px, py)) return { x: hx, y: hy, isSummon: true, hidden: false };
  }
  // v0.25.2490(社長裁定「雑魚はプレイヤーを優先して狙う。守護霊に攻撃されたら守護霊に向く」):
  // 雑魚(非ボス)はゴーストを**既定のターゲット候補に入れない**。ゴースト起因ダメージを受けた個体
  // (ghostHateUntil期限内)だけ、距離を問わずゴーストへ向く(ハードラッチ・被弾のたび5秒更新)。
  // ゴーストが消えていれば通常規則へ戻る。**ボスは従来どおり**(ゴーストのタンク役=既存規則不変)。
  const mobGhostRules = !isBossType(enemy.type);
  if (mobGhostRules && gameTimeNow !== undefined
      && enemy.ghostHateUntil !== undefined && gameTimeNow < enemy.ghostHateUntil) {
    const g = summons.find(s => s.kind === 'ghost-ally');
    if (g) return { x: g.x + g.width / 2, y: g.y + g.height / 2, isSummon: true, hidden: false };
  }
  // research/HERO_DOG.md §5(a): 英雄の犬に噛まれた雑魚・**強個体**(パンプキン/削岩型/伐採人/ハンター)は期限内、犬を追う
  // (去りかけ=expiresAt ありの犬は追わない)。★`isBossType` は強個体を含む別目的の表なので使わない(検収監査A-1)=本物のボスだけ除く。
  const dogRules = !isTrueBossType(enemy.type);
  if (dogRules && gameTimeNow !== undefined
      && enemy.dogHateUntil !== undefined && gameTimeNow < enemy.dogHateUntil) {
    const d = summons.find(s => s.kind === 'hero-dog' && s.expiresAt === undefined);
    if (d) return { x: d.x + d.width / 2, y: d.y + d.height / 2, isSummon: true, hidden: false };
  }
  // ★社長指示2026-08-23「**守護霊が狙う敵は敵からも狙って**」(v0.25.3862)。
  // ボスは `bossHate.ts` のヘイト系(与ダメージのバケツ+粘着)で `hateTarget` を持っており、
  // **技の狙い**(resolveBossHateAim=windup時)は既にそれを見ている。しかし**この関数(=移動/追跡の
  // ターゲット)はヘイトを一切見ておらず距離だけで決めていた**ため、
  // **「撃つのは守護霊、歩いて行くのはプレイヤー」**という食い違いが起きていた。
  // ⇒ ヘイトが守護霊に向いているボスは、**移動の狙いも守護霊**にする(技と移動で主語を揃える)。
  // 守護霊が居ない/紐付きが違う個体なら従来どおり距離規則へ落ちる=1bit不変。
  if (!mobGhostRules && enemy.hateTarget === 'ghost') {
    const g = summons.find(s => s.kind === 'ghost-ally' && (s.ghostBossId === undefined || s.ghostBossId === enemy.id));
    if (g) return { x: g.x + g.width / 2, y: g.y + g.height / 2, isSummon: true, hidden: false };
  }
  // research/HERO_DOG.md(社長指示2026-10-15「ボスのヘイトにも入れる」): ヘイトが英雄の犬に向いているボスは移動の狙いも犬(技と移動で主語を揃える)。
  if (!mobGhostRules && enemy.hateTarget === 'dog') {
    const d = summons.find(s => s.kind === 'hero-dog' && s.expiresAt === undefined);
    if (d) return { x: d.x + d.width / 2, y: d.y + d.height / 2, isSummon: true, hidden: false };
  }
  // research/MUTANT_HERO.md §3-2(社長指示2026-10-17「狙わせる」): ヘイトが英雄に向いているボスは移動の狙いも英雄(画面外=hero 未指定なら距離規則へ)。
  if (!mobGhostRules && enemy.hateTarget === 'hero' && hero && hero.id !== enemy.id) {
    return { x: hero.x + hero.width / 2, y: hero.y + hero.height / 2, isSummon: true, hidden: false };
  }
  // 進軍NPCが狙われているボス(§5): 移動の狙いも軍人へ(技と移動の主語を揃える=v0.25.3862)。倒れた/居なくなったら距離規則へ落ちる。
  if (!mobGhostRules && escorts && escorts.length > 0) {
    const eid = escortIdOfSide(enemy.hateTarget);
    const e = eid !== undefined ? escorts.find(c => c.id === eid) : undefined;
    if (e) return { x: e.x, y: e.y, isSummon: true, hidden: false, escortId: e.id };
  }
  let bestX = px;
  let bestY = py;
  let bestD2 = playerHidden ? Infinity : (px - ex) * (px - ex) + (py - ey) * (py - ey);
  let isSummon = false;
  const aggro2 = aggroRange * aggroRange;
  for (const s of summons) {
    // BOT_AND_GHOST.md G2: ghost-ally(kind='ghost-ally')もヘイトの対象に含める(召喚ユニットと
    // 同じ受け口を流用=新規実装ゼロという設計意図)。ただし実際にヘイトが効くのは、この
    // resolveEnemyTarget を経由する敵AI(通常敵/thor等)だけ。giantbat・idol・angelBossTick系6体は
    // 自分の攻撃対象をプレイヤーへ直接ハードコードしておりここを経由しないため、ゴーストへは
    // 自動で乗らない(★未決として最終報告に記載・本バッチのスコープ外)。
    // research/HERO_DOG.md §5(b): 英雄の犬は雑魚の既定候補に入る(錬金術の通常召喚と同じ)。去りかけの犬は除く。ボスは見ない。
    const isDog = s.kind === 'hero-dog';
    if (isDog && (!dogRules || s.expiresAt !== undefined)) continue;
    if (s.kind !== 'normal' && s.kind !== 'ghost-ally' && !isDog) continue;
    // v0.25.2490: 雑魚(非ボス)の既定候補からゴーストを外す(狙うのは上のラッチ経由のみ)。
    if (s.kind === 'ghost-ally' && mobGhostRules) continue;
    const sx = s.x + s.width / 2;
    const sy = s.y + s.height / 2;
    const d2 = (sx - ex) * (sx - ex) + (sy - ey) * (sy - ey);
    if (d2 <= aggro2 && d2 < bestD2) { bestD2 = d2; bestX = sx; bestY = sy; isSummon = true; }
  }
  // 進軍NPC(軍人)も候補に加える(§4・④距離規則): プレイヤー/召喚のうち最寄りより近い軍人を追う。隠れているプレイヤーは Infinity。
  if (escorts && escorts.length > 0 && isEscortAggroMob(enemy.type)) {
    const pick = chooseEscortAggro(ex, ey, Math.sqrt(bestD2), escorts, enemy.targetEscortId, aggroRange);
    const c = pick !== undefined ? escorts.find(e => e.id === pick) : undefined;
    if (c) return { x: c.x, y: c.y, isSummon: true, hidden: false, escortId: c.id };
  }
  // プレイヤーが隠れていて召喚も射程外 → 標的なし。
  if (playerHidden && !isSummon) return { x: px, y: py, isSummon: false, hidden: true };
  return { x: bestX, y: bestY, isSummon, hidden: false };
};

const buildEnemy = (
  type: EnemyType,
  x: number,
  y: number,
  gameTime: number,
  isWave = false,
  esc = 0, // 難易度③: 強さ(色ティア)escalation。0=現状据え置き。
  rareMult = 1, // DISTRIBUTION_REDESIGN.md③: シーン/Rank連動のレア演出倍率。1=現状据え置き。
  forcedColorTier?: ForcedColorTier, // PACING_PUZZLE.md §5.21 M20 stage③: 抽選を経ずtierを強制指定(囲いゲート1の全個体レア化)。'none'=抽選を通さず色なし固定(§17-11 B1)。
  noRedTier = false, // 社長指示2026-08-23: ハーベストのコマは赤を出さない(forcedColorTier指定時はそちらが優先)。
): Enemy => {
  const stats = ENEMY_STATS[type];
  // 強さ一定タイプ(ジャイアント/死神)＋ラボ専用敵は距離・色・時間でスケールしない(固定難易度・社長指定)。
  const constant = CONSTANT_STRENGTH_TYPES.has(type);
  const fixed = constant || LAB_FIXED_TYPES.has(type);
  const area = areaIndexForPos(x, y);
  const distanceZone = area; // 互換フィールド(0-4)
  // トレジャー抽選用ランク。社長指示v0.25.3328「比例して、アイテムのTier抽選率も」: 時間でも上がる
  // (実効エリアの整数部で段が進む=2:00/4:00/6:00で1段ずつ)。固定強度タイプは従来どおり実エリア。
  const difficultyRank = difficultyRankForArea(
    fixed ? area : Math.floor(effectiveDifficultyArea(area, gameTime)),
  );
  // 色付き(固定難易度タイプには付かない)。色ごとの倍率を強さに乗せる。
  // §5.21-追補7: 攻撃/HPを別倍率で分離(colorDmgMult/colorHpMult → diffDmg/diffHp)。
  const colorTier = (fixed || COLOR_TIER_EXEMPT_TYPES.has(type))
    ? undefined
    : forcedColorTier === 'none'
      ? undefined // §17-11 B1: 'none'=抽選を通さず色なしで固定(undefinedは従来どおり「抽選する」)
      : (forcedColorTier ?? rollColorTierForArea(area, esc, rareMult, noRedTier));
  const colorDmgMult = colorTier ? COLOR_TIER_DMG_MULT[colorTier] : 1;
  const colorHpMult = colorTier ? COLOR_TIER_HP_MULT[colorTier] : 1;
  // 最終倍率 = エリア基礎難易度 × 色付き倍率。固定難易度タイプ = 1。
  // 社長指示v0.25.3328: 時間でも距離の強さ軸に合わせにいく=実効エリア max(実エリア, 仮想エリア(時間))
  // で強さ/速度のテーブルを引く(8:00で最深部相当)。**色付き(レア)率は上の rollColorTierForArea が
  // 実エリアのまま引いている=エリア固定(社長指示)。**
  const effArea = fixed ? area : effectiveDifficultyArea(area, gameTime);
  const areaBase = fixed ? 1 : areaStrengthBase(area, effArea);
  // 社長指定v0.25.2317: エリアが深いほど動きが速くなる(固定強度タイプは対象外)。時間軸も同様に迫る。
  const areaSpeed = fixed ? 1 : lerpAreaTable(AREA_SPEED_MULT, effArea);
  // research/STAGE_DIFFICULTY.md: ステージ難度の階段(雑魚)。**攻撃係数は diffDmg 自体に掛ける**
  // ——接触ダメージ(下の damage:)と敵弾ダメージ(difficultyMultiplier を createEnemyProjectile が読む)の
  // 両方が同時に動く(damage だけに掛けると plant 等の撃つ雑魚の弾が据え置きになる)。
  // 固定型(CONSTANT_STRENGTH_TYPES / LAB_FIXED_TYPES)は下の `fixed ? 1 : diffDmg` のガードで自動的に除外。
  const diffDmg = areaBase * colorDmgMult * stageDiffDmgMult;
  const diffHp = (fixed ? 1 : areaHpBase(area, gameTime)) * colorHpMult; // 体力は区域ごとの表(areaHpBase・社長指示2026-12-06)
  // Reaper は終端個体で別管理。giant/ラボ等の固定タイプは全体底上げ(ENEMY_HP_MULT)のみ維持。
  // reaper と裏ボスは health をそのまま使う(裏ボスは個別HPを直接指定=ENEMY_HP_MULT を掛けない)。
  // research/GHOST_BOSS.md(幻影): 裏ボスと同じ「HPを直接指定」枠=ENEMY_HP_MULT を掛けない
  // (スポーン側が書き込んだHPがそのまま実効HPになる=練習画面の表示と実戦が一致する。
  //  幻影は ENEMY_STATS の値がプレースホルダで、スポーン直後に育成込みの値へ上書きされる)。
  // research/STAGE_DIFFICULTY.md: HP係数は hpMult へ乗算。**非固定(=雑魚)の枝だけ**に掛ける
  // ——固定型(城ボス/賞金首/天使/裏ボス/ラボ敵ほか)はスポーン側の個別適用が担当なので、
  // ここで掛けると二重になる(除外の意図は diffDmg 側の fixed ガードと同じ)。
  const hpMult = (isReaperFamily(type) || isHangedman(type) || isHiddenBossClass(type) || isGuardianPhantom(type)) ? 1 : (fixed ? ENEMY_HP_MULT : diffHp * ENEMY_HP_MULT * stageDiffHpMult);
  const dmgMult = (isReaperFamily(type) || isHangedman(type)) ? 1 : (fixed ? 1 : diffDmg);
  const sizeMult = colorTier ? COLOR_TIER_SIZE_MULT[colorTier] : 1;

  return {
    id: `enemy-${type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    x,
    y,
    width: Math.round(stats.width * sizeMult),
    height: Math.round(stats.height * sizeMult),
    speed: stats.speed * ENEMY_SPEED_MULT * areaSpeed,
    health: stats.health * hpMult,
    maxHealth: stats.health * hpMult,
    damage: Math.round(stats.damage * dmgMult),
    type,
    experienceValue: stats.experienceValue,
    lastHit: 0,
    lastShot: Date.now() - spawnRng() * 1500,
    spawnedAt: gameTime,
    isWave,
    distanceZone,
    difficultyRank,
    difficultyMultiplier: fixed ? 1 : diffDmg,
    colorTier,
    // DISTRIBUTION_REDESIGN.md①: このエリアでは本来出現しない型(featured床/保証出現などで選ばれた)
    // なら、距離リサイクルの「エリア不適合→強制回収」を免除するフラグを立てる。
    ...(isValidForArea(type, area) ? {} : { sceneSpawn: true })
  };
};

// Generate a single enemy at a random point outside the camera viewport but
// close enough that it will plausibly reach the player. Used by both the
// continuous spawner and the wave/elite spawner.
/**
 * 湧く辺(0=上 / 1=右 / 2=下 / 3=左)を乱数1本から決める(research/PC_SUPPORT.md 段2・★未決 #PC-1「左右の湧く距離」)。
 * - 縦持ち(幅 ≤ 高さ)=**上15%・右/下/左 各約28.3%**(社長指示2026-10-18「敵出現は推薦でなおして」の案④)。
 *   上の辺の外から湧いた敵は、画面の上の遠景の帯(地平線のフェード)を歩く間は透けて見えないため、上を減らして
 *   見える辺から来る敵を増やす(旧: 4辺均等=floor(roll*4))。歩く向きへの寄せ(spawnWalkBias)・通路は従来どおり上書きする。
 * - 横長(PC)=辺までの距離に反比例の重み。PC(1280×720)は左右の湧く距離が約780・上下が約500で、均等だと左右から来る敵は
 *   着くまで1.5倍かかり、左右の道中に敵が溜まる(=広い画面で遠くから眺めている時間が長い)。割合を道のりに反比例させて
 *   「歩いて来る途中の数」(割合×道のり)を4辺で揃える(上下 約3割ずつ・左右 約2割ずつ)。
 */
/** 縦持ちで上の辺の外から湧く割合(案④・2026-10-18。旧0.25=4辺均等)。 */
export const PORTRAIT_SPAWN_TOP_RATIO = 0.15;
export const spawnSideFromRoll = (roll: number, viewportW: number, viewportH: number, margin = OFFSCREEN_SPAWN_MARGIN): number => {
  const r = Math.min(0.999999, Math.max(0, roll));
  if (!(viewportW > viewportH)) {
    // 並びは 上 → 右 → 下 → 左(従来の 0..3 の順)。上だけ PORTRAIT_SPAWN_TOP_RATIO、残りを3辺で均等に。
    const rest = (1 - PORTRAIT_SPAWN_TOP_RATIO) / 3;
    return r < PORTRAIT_SPAWN_TOP_RATIO ? 0
      : r < PORTRAIT_SPAWN_TOP_RATIO + rest ? 1
        : r < PORTRAIT_SPAWN_TOP_RATIO + rest * 2 ? 2 : 3;
  }
  const wTB = 1 / (viewportH / 2 + margin); // 上・下
  const wLR = 1 / (viewportW / 2 + margin); // 左・右
  const total = 2 * wTB + 2 * wLR;
  // 並びは 上 → 右 → 下 → 左(従来の 0..3 の順)
  const cuts = [wTB, wTB + wLR, 2 * wTB + wLR];
  const x = r * total;
  return x < cuts[0] ? 0 : x < cuts[1] ? 1 : x < cuts[2] ? 2 : 3;
};

/**
 * 湧きの矩形(spawnBounds=画面×1/目標ズーム)に、目標ズーム z を添えた物(?proj=1 段階6・★#36 の横長の矩形が z を読む)。
 * projZ が無い時は 1(spawnBounds=gameBounds のまま=引いていない)。?proj=0 では付けない。
 */
export interface SpawnBoundsProj extends GameBounds {
  projZ?: number;
  /**
   * research/VIEWPORT_FRAME.md §9-5 ①・§9-6 の2: 実画面が窓より広い分(各辺・world px・目標ズームの倍率込み=viewWindow.withRealScreenReach)。
   * 湧く距離だけこの分遠くする(実画面の外から湧く)。辺の重み・辺に沿った散らばりは窓の寸法のまま。省略=0(窓=画面・テスト・ボット)。
   */
  realPadX?: number;
  realPadY?: number;
}

export const generateEnemy = (
  gameTime: number,
  player: Player,
  gameBounds: GameBounds,
  forcedType?: EnemyType,
  pressureDirection?: { x: number; y: number } | null,
  viewOffsetY = 0, // カメラ下げ量(px)。可視範囲はプレイヤーより上に viewOffsetY ぶん広いので、縦バンドを上へずらす。
  snowStage = false, // ステージ4(雪原)か。lich を湧きプールに含めるか否かのゲート。
  esc = 0, // 難易度③: escalation(0..1)。0=現状据え置き。種類/強さのバイアスに使う。
  featured: EnemyType[] = [], // シーン(SpawnScene)の強調型。selectEnemyType の重みに乗算バイアス。
  suppressed: EnemyType[] = [], // シーン(SpawnScene)の抑え型。重み減(緩の時のゾンビ抑え・社長指示)。
  rareMult = 1, // DISTRIBUTION_REDESIGN.md③: シーン/Rank連動のレア演出倍率。1=現状据え置き。
  floorAllowed = false, // PACING_REDESIGN.mdバッチ1.5: featuredのエリア床を許すシーンか(講習/mowdownのみtrue)。
  blocked: EnemyType[] = [], // PACING_REDESIGN.mdバッチ3: gatePressureで未解禁の問題児を完全ブロック(重み0)。
  mix?: ChaffMix, // PACING_REDESIGN.mdバッチ3.5-A: チャフ(bat/skeleton/zombie)の役割配合。省略=従来どおり。
  // ★v0.25.3546(ピークの赤い個体1体): 色抽選(rollColorTierForArea)を経ずtierを強制指定する。
  // 省略=従来どおり抽選。`spawnEnemyAtWithTier` の generateEnemy 版(あちらは座標指定の兄弟)。
  // 'none'=§17-11 B1(ウェルカム台本): 抽選を通さず色なしで固定。
  forcedColorTier?: ForcedColorTier,
  // ★社長指示2026-08-23(ハーベストは赤を出さない): 抽選から赤の帯だけを外す。省略=従来どおり。
  // forcedColorTier を渡した場合はそちらが優先(強制指定は抽選を経ないため)。
  noRedTier = false,
): Enemy => {
  // 型選択は「プレイヤーが今いるエリア」の補正で行う(湧きはプレイヤー近傍なので実質同じ)。
  const playerArea = areaIndexForPos(player.x + player.width / 2, player.y + player.height / 2);
  const type = forcedType ?? selectEnemyType(playerArea, snowStage, esc, featured, suppressed, floorAllowed, blocked, mix);
  const viewportWidth = gameBounds.width;
  const viewportHeight = gameBounds.height;
  // 可視範囲はワールドと1:1(カメラ幅=gameBounds)。プレイヤーは中央より viewOffsetY 下にいるので、
  // 可視縦バンドの中心は player.y より viewOffsetY 上(=vy0)。そこを基準に上下端の外へ湧かせる。
  let halfW = viewportWidth / 2;
  let halfH = viewportHeight / 2;
  const vy0 = player.y - viewOffsetY; // 可視縦バンドの中心(world Y 近似)
  const margin = OFFSCREEN_SPAWN_MARGIN; // 固定ビュー矩形の外側この距離(全辺一律・社長指示B)
  // ?proj=1 段階6(★#36=§3-9o ア・ケ6): 縦持ち=今の矩形の上下の辺の y だけ E 遠く/横長=基準のスマホを倒した矩形の左右の辺の x だけ E 遠く。
  // 屋外の投影の場面(getProjGameView が組めている時)だけ。?proj=0・屋内・洋館・研究所・M0 はこの矩形は今の式のまま(乱数の引き方・回数も同じ)。
  // 研究所の湧きは呼んだ側(placeLabSpawn)が x/y を置き直す=?proj=1 は行ごとの見える端の外へ(outsideX・projLabSpawnOutsideX)。
  let padX = 0, padY = 0;
  let sideW = viewportWidth, sideH = viewportHeight;
  // 実画面の外から湧く(§9-5 ①): 窓=画面なら 0。辺の割合(sideW/sideH)には入れない=湧き方の比率は今のまま。
  const realPadX = Math.max(0, (gameBounds as SpawnBoundsProj).realPadX ?? 0);
  const realPadY = Math.max(0, (gameBounds as SpawnBoundsProj).realPadY ?? 0);
  if (PROJ_GAME_SPAWN && getProjGameView()) {
    const landscape = viewportWidth > viewportHeight;
    const z = (gameBounds as SpawnBoundsProj).projZ ?? 1;
    // 縦持ちは spawnBounds が既に 1/z 倍(z=1 で渡す)。横長は基準のスマホの寸法を z で割る(寸法は向きだけ読む)。
    const r = projGameSpawnRect(viewportWidth, viewportHeight, landscape ? z : 1);
    halfW = r.halfW; halfH = r.halfH; padX = r.padX; padY = r.padY;
    if (landscape) { sideW = 2 * (halfW + padX); sideH = 2 * (halfH + padY); } // 辺の割合はこの矩形の寸法で(ア)
  }
  const spanW = 2 * halfW, spanH = 2 * halfH; // 辺に沿った散らばり(縦持ちは今の viewportWidth/Height と同じ値)

  const dirMag = pressureDirection
    ? Math.hypot(pressureDirection.x, pressureDirection.y)
    : 0;
  let spawnSide = spawnSideFromRoll(spawnRng(), sideW, sideH, margin);
  // ★引く回数を固定する(TEST_HANDOFF/REQUEST-devbridge.md C・ランの再現性)。
  // 分岐の中で引くと「通路かどうか」「プレイヤーがどちらを向いているか」で流れの位置がズレ、
  // 同じseedでも以降の並びが揃わなくなる。**確率も使い道も従来どおり**で、引く場所を前へ出しただけ。
  const corridorSideRoll = spawnRng();
  const dirBiasRoll = spawnRng();
  // ★歩き続けている方向へ寄せる(PACING_PUZZLE.md §20)。引く回数を固定するため、使わない時も毎回引く。
  const walkUseRoll = spawnRng();
  const walkSideRoll = spawnRng();
  const walkSpreadRoll = spawnRng();
  const walk = currentSpawnWalk();
  const walkPick = corridorSpawnEnabled ? null : pickWalkBiasedSide(walk, walkBiasStrength(walk), walkUseRoll, walkSideRoll);
  if (corridorSpawnEnabled) {
    // 洋館通路: 左右(壁)からは湧かせない。上(奥=side0)主体・一部下(手前=side2)。
    // pressureDirection(移動方向バイアス)は無視=通路の向きに固定。上下端の散布(x/y)は従来式を流用。
    spawnSide = corridorSideRoll < CORRIDOR_SPAWN_TOP_RATIO ? 0 : 2;
  } else if (walkPick) {
    spawnSide = walkPick.side;
  } else if (dirMag > 0.25 && dirBiasRoll < 0.34) {
    const nx = pressureDirection!.x / dirMag;
    const ny = pressureDirection!.y / dirMag;
    spawnSide = Math.abs(nx) > Math.abs(ny)
      ? (nx > 0 ? 1 : 3)
      : (ny > 0 ? 2 : 0);
  }
  let x = 0;
  let y = 0;
  // 辺に沿った位置(0..1)。進む先の辺へ寄せた時だけ正面寄り(三角分布・中心=プレイヤーの正面)。
  const along = (): number => {
    const r = spawnRng();
    return walkPick?.front ? (r + walkSpreadRoll) / 2 : r;
  };
  // (v0.25.2151) v2139の通路湧き距離の深掘り(halfH/CONTEXT_ZOOM_MIN)は撤回=最初の距離へ復帰。
  // 当時「最大引きで湧きが見える」と診断したが実測の真因は敵フェード境界のバグ(v2149で根治)で、
  // 素の halfH+margin(292px)は最大引きの可視半径(190px)より元々外=食い込みは無かった。
  // 各辺の「外側」(半幅/半高+margin)へ。直交方向は画面幅/高いっぱいに散らす(歩いて入ってくる)。
  switch (spawnSide) {
    case 0: // 上辺の外
      x = player.x - halfW + along() * spanW;
      y = vy0 - halfH - margin - padY - realPadY;
      break;
    case 1: // 右辺の外
      x = player.x + halfW + margin + padX + realPadX;
      y = vy0 - halfH + along() * spanH;
      break;
    case 2: // 下辺の外
      x = player.x - halfW + along() * spanW;
      y = vy0 + halfH + margin + padY + realPadY;
      break;
    case 3: // 左辺の外
      x = player.x - halfW - margin - padX - realPadX;
      y = vy0 - halfH + along() * spanH;
      break;
  }
  return buildEnemy(type, x, y, gameTime, false, esc, rareMult, forcedColorTier, noRedTier);
};

// Spawn an enemy at a specific world position (used for Reaper, scripted
// elites, and horde lines). These are tagged isWave so the enemy-cap culler
// gives them a short grace period before they can be removed.
export const spawnEnemyAt = (
  type: EnemyType,
  x: number,
  y: number,
  gameTime: number
): Enemy => buildEnemy(type, x, y, gameTime, true);

// PACING_PUZZLE.md §5.21 M20 stage③(囲いゲート1): 抽選(rollColorTierForArea)を経ずtierを強制指定して
// スポーンする。rareMultを上げても抽選の上限(DDA_COLOR_SUM_CAP)で無色が残りうるため、「全個体を
// 確実にレア化」したい一回限りのイベント湧きにはこちらを使う(spawnEnemyAtの兄弟版)。
// PACING_PUZZLE.md §17-12-d(ウェルカム台本のサークル化): tier を ForcedColorTier へ広げ、
// 'none'(=抽選を通さず色なし固定)も渡せるようにする。既存の呼び手(EnemyColorTierの実値のみを渡す)
// は1つも変えない(挙動不変)。
export const spawnEnemyAtWithTier = (
  type: EnemyType,
  x: number,
  y: number,
  gameTime: number,
  tier: ForcedColorTier
): Enemy => buildEnemy(type, x, y, gameTime, true, 0, 1, tier);

// Hostile projectile profiles. In the Mad Forest port only `plant` shoots —
// everything else is pure melee. Plants spit seeds toward the player on a
// generous cadence so the counter has real targets to time off of.
export const ENEMY_PROJECTILE_DURATION = 4000;

interface FireProfile {
  interval: number;
  range: number;
  speed: number;
  damage: number;
  size: number;
}

/**
 * v0.25.2627(社長報告「これ速さの項目がない」): **弾の性能をボスメーカーから触れるようにするための
 * 上書き置き場。**
 *
 * 事情: 敵弾の speed/damage/size は下の `getEnemyFireProfile` が持つが、**裏ボス〜天使〜アイドルの11体は
 * 全員が同じ1行(speed 320 / damage 20 / size 16)を共有**していた。よってボスごとの数値テーブル
 * (BOSS_MAKER.md §2)には**弾速が入っておらず、メーカーの技欄に「速さ」が出ない**状態だった
 * (追尾弾だけはアイドル固有の実装なので `shape.orbSpeed` として出ていた)。
 *
 * ここに型ごとの上書きを登録できるようにし、ボス側の tuning テーブルから登録する。
 * **登録が無ければ従来どおり**=他ボスの挙動は1バイトも変わらない。
 * ※逆向き(enemyUtils → 各ボスの script)に import すると循環するので、**登録は呼ぶ側から**行う。
 */
const FIRE_PROFILE_OVERRIDES = new Map<string, FireProfile>();
/** 型ごとの発射プロファイルを上書き登録する(同じ参照を渡せば、その場の書き換えが即反映される)。 */
export const registerEnemyFireProfile = (type: string, profile: FireProfile): void => {
  FIRE_PROFILE_OVERRIDES.set(type, profile);
};

export const getEnemyFireProfile = (enemy: Enemy): FireProfile | null => {
  const override = FIRE_PROFILE_OVERRIDES.get(enemy.type);
  if (override) return override;
  if (enemy.type === 'plant') {
    return { interval: 2200, range: 380, speed: 230, damage: 7, size: 12 };
  }
  // ジャイアントバット: 約3秒ごとに弾を撃つ(行動パターンの1つ)。特殊行動(ジャンプ/ダッシュ)中は
  // 呼び出し側(useGameLoop)が aiPhase を見て発砲をスキップする。
  if (enemy.type === 'giantbat') {
    return { interval: 3000, range: 620, speed: 300, damage: 10, size: 14 };
  }
  // 裏ボス: 弾の性能(damage/speed/size)はここで定義するが、発射タイミングは
  // useGameLoop の専用コントローラ(3連発/全方位16発)が直接制御する(interval/range は使わない)。
  // miguel(ゲート2ボス)もこのチェーンに含める(Explore地図チェックリスト)が、バッチ1では弾は
  // 未使用(攻撃1=harai は近接ライン判定のみ)。将来の弾攻撃追加時にそのまま使える置き場として置く。
  // uri/suriel/acrasiel/idol(§6.28・M52 L1)も同じ置き場に追加(台本=実際の発射タイミングはL2/L3の担当)。
  // phillboss(§10・バッチ2): 光槍の扇/エルデの流星が共通赤弾を使う。台本側(phillScript/angelBossTick)
  // が実際の発射タイミング・本数・追尾を持つ=ここは弾の性能(damage/speed/size)の置き場のみ。
  if (enemy.type === 'mimir' || enemy.type === 'jormungand' || enemy.type === 'skadi' || enemy.type === 'thor' || enemy.type === 'miguel' || enemy.type === 'jibril' || enemy.type === 'rafi'
    || enemy.type === 'uri' || enemy.type === 'suriel' || enemy.type === 'acrasiel' || enemy.type === 'idol' || enemy.type === 'phillboss') {
    return { interval: 99999, range: 99999, speed: 320, damage: 20, size: 16 };
  }
  return null;
};

export const createEnemyProjectile = (
  enemy: Enemy,
  player: Player,
  targetX?: number,
  targetY?: number,
  // PACING_PUZZLE.md §6.28-18(バッチM62): スリィエルの環(本体から離れた発射起点)用の任意オーバーライド。
  // 省略時は従来どおり敵本体中心(既存の全呼び出し側は無改変=挙動不変)。
  originX?: number,
  originY?: number,
  /**
   * **技ごとの弾**(社長指示v0.25.2628「弾速度とか個別にしないと」)。
   * 型ごとの既定(`getEnemyFireProfile`)に上書きする。省略時は従来どおり=既存の全呼び出し側は無改変。
   * ★**生成時に効かせる**のが肝: `size` は下で x/y の逆算(中心合わせ)に使うので、
   * 生成後に上書きすると**弾の位置がズレる**。だからここで受け取る。
   */
  profileOverride?: Partial<FireProfile>,
): Projectile => {
  const base = getEnemyFireProfile(enemy) ?? {
    speed: 200, damage: 6, size: 12, interval: 0, range: 0
  };
  const profile = profileOverride ? { ...base, ...profileOverride } : base;
  const ex = originX ?? (enemy.x + enemy.width / 2);
  const ey = originY ?? (enemy.y + enemy.height / 2);
  // 既定はプレイヤー中心(従来挙動と等価)。錬金術で召喚が標的なら呼出側が座標を渡す。
  const px = targetX ?? (player.x + player.width / 2);
  const py = targetY ?? (player.y + player.height / 2);

  const dx = px - ex;
  const dy = py - ey;
  const dist = Math.max(0.001, Math.sqrt(dx * dx + dy * dy));
  const dir = { x: dx / dist, y: dy / dist };
  // 社長指定v0.25.2317: 弾速もエリアで上がる(移動速度と同じ倍率)。撃った個体の湧きエリア
  // (distanceZone)で決まる=生成時に固定。固定強度タイプ(ジャイアント/裏ボス等)は対象外。
  // 社長指示v0.25.3328: 時間軸も同様(個体の湧き時刻 spawnedAt 基準=本体速度と同じ焼き込み)。
  const shooterFixed = CONSTANT_STRENGTH_TYPES.has(enemy.type) || LAB_FIXED_TYPES.has(enemy.type);
  const areaSpeed = shooterFixed
    ? 1
    : lerpAreaTable(AREA_SPEED_MULT, effectiveDifficultyArea(enemy.distanceZone ?? 0, enemy.spawnedAt ?? 0));

  return {
    id: `proj-enemy-${enemy.id}-${Date.now()}-${Math.random()}`,
    x: ex - profile.size / 2,
    y: ey - profile.size / 2,
    width: profile.size,
    height: profile.size,
    speed: profile.speed * areaSpeed,
    damage: Math.round(profile.damage * (enemy.difficultyMultiplier ?? 1)),
    direction: dir,
    weaponType: 'enemy_bolt',
    ownerType: enemy.type,
    ownerId: enemy.id,
    duration: ENEMY_PROJECTILE_DURATION,
    createdAt: Date.now(),
    passthrough: false,
    hitEnemies: [],
    hostile: true,
    reflected: false,
    // GHOST-BULLET-TECH(BOT_AND_GHOST.md §2.9・**記録専用**): 「どのボスの弾技が撃った弾か」。
    // 判定・ダメージ・弾の挙動には一切使わない(被弾時に技別の反応表へ帰属させるだけ)。
    // **発射経路が3つに分かれている**(gameStore/useGameLoop/angelBossTick)ので、呼び出し側ではなく
    // 生成の1箇所で付ける=経路の取りこぼしが構造的に起きない。非ボス(plant等)は undefined。
    srcMoveKey: projectileMoveKeyForEnemy(enemy),
    // ★体勢の削り(research/dps-sim/POSTURE_SPEC.md §6 A4): 打ち返した弾が当たった時に重みを引く「撃った技」のキー(全ボスの弾へ・撃った瞬間の state)。
    postureKey: projectilePostureKeyOf(enemy),
  };
};

// Color palette per type. Used by the renderer for the body fill.
export const getEnemyColor = (type: EnemyType): string => {
  switch (type) {
    case 'bat':      return '#1f1b2c';  // near-black purple
    case 'skeleton': return '#e7e3d3';  // bone white
    case 'lake-lord': return '#5b2f3a'; // 湖の主=赤黒い鱗(崩れ散る粒の色・research/LAKE_LORD.md)
    case 'mutant-wraith': return '#cfc8d6'; // 亡霊(変異体)=くすんだ白布(崩れ散る粒の色・research/WRAITH_MUTANT.md)
    case 'zombie':   return '#5a7a3c';  // sickly green
    case 'plant':    return '#7e2a86';  // pink-purple
    case 'ghost':    return '#cbd5e1';  // pale blue-white
    case 'werewolf': return '#6b3f1d';  // dark brown
    case 'pumpkin':  return '#f97316';  // orange
    case 'driller':  return '#d9a441';  // ヘルメットの琥珀(削岩型・PACING_PUZZLE.md §9-2)
    case 'logger':   return '#c2410c';  // 錆びたチェーンソーの赤茶(伐採人・叩き台=実機調整前提。PACING_PUZZLE.md §14-2)
    case 'giantbat': return '#11122c';  // very dark
    case 'reaper':   return '#0a0a0a';  // pitch black
    case 'lich':     return '#7fb4e6';  // icy blue (ステージ4新型)
    case 'mimir':    return '#7a3b5e';  // 眼の血色がかった紫(裏ボス)
    case 'jormungand': return '#13204a'; // 深い蛇の藍(裏ボス)
    case 'skadi':    return '#bfe6ff';  // 氷の蒼白(裏ボス)
    case 'thor':     return '#8b1a1a';  // 血の赤褐色(裏ボス・トール)
    case 'miguel':   return '#6b21a8';  // 濃い紫(ゲート2ボス・天使名ボス「ミゲル」)
    case 'jibril':   return '#6d28d9';  // 濃い紫(ゲート2ボス・天使名ボス「ジブリル」・ステージ3)
    case 'rafi':     return '#7c3aed';  // 紫(ゲート2ボス・天使名ボス「ラフィ」・ステージ4)
    case 'uri':      return '#b91c1c';  // 血の赤(ゲート2ボス・天使名ボス「ウリ」・ステージ5・炎の光輪+血濡れの大剣)
    case 'suriel':   return '#a16207';  // 金褐色(ゲート2ボス・天使名ボス「スリィエル」・ステージ6・金の環)
    case 'acrasiel': return '#7e22ce';  // 結晶の紫(ゲート2ボス・天使名ボス「アクラシエル」・EX)
    case 'idol':     return '#f472b6';  // ピンク(stage-2隠しボス「idol」・等身大の人間)
    case 'phillboss': return '#f5e6c8'; // 光の乳白(EXボス「フィル(変異体)」・PACING_PUZZLE.md §10-12#6)
    case 'hunter':   return '#d9cfc4';  // 蒼白い肉色(ハンター変異体)
    case 'screamer': return '#8fae4f';  // くすんだ毒々しい緑(叫喚型)
    default:         return '#dc2626';
  }
};

// RE-style spawn cadence: a sparse, deliberate trickle, not a swarm. One
// enemy at a time, slow interval, so the field stays at ~5-10 bodies under
// the hard cap (see useGameLoop) instead of the VS wall-of-enemies.
export const getEnemySpawnInterval = (gameTime: number): number => {
  // ~2000ms at start → ~1200ms floor by ~26 minutes.
  const base = Math.max(1200, 2000 - gameTime / 2000);
  return base + Math.random() * 300;
};

export const getEnemySpawnCount = (): number => {
  // Always one body per spawn tick — density is governed by the cap.
  return 1;
};
