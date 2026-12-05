// M26 Step3(PACING_PUZZLE.md §6.2): 天使(ゲート2ボス=ミゲル/ジブリル/ラフィ/ウリ/スリィエル/アクラシエル)
// コントローラの純関数抽出。useGameLoop.ts に直書きされていた専用ミニコントローラを、実プレイ
// (useGameLoop)とヘッドレス(playtestDriver)の両方から呼べる形へ移設(実装精度の規律4/ M17 combatTick
// と同じ流儀)。
// - シミュレーション(移動・攻撃判定・ダメージ・弾/火/骨刃の生成・カウンター報酬)はここで store を直接叩く。
// - 音(playSfx)だけ AngelSfx コールバックで注入(audioManagerはヘッドレスでimportしない縛りのため)。
//   視覚エフェクト(リング等)は store のプールAPI=ヘッドレスでも無害なので直接呼ぶ。
//
// PACING_PUZZLE.md §6.28 バッチM53/M55/M57/M61/M62/M63(ロットL2): 6体ぶんのソウル式台本を追加。
// §6.26(ジャイアント)で確立した4チャンネル分解(windup/active/recover)と掟W1〜W7を継承する。
// 既存3体(ミゲル/ジブリル/ラフィ)は挙動を書き換えるため、変更前の実装をそのまま
// `run<boss>TickLegacy` として残し、`?<boss>script=0` で丸ごとフォールバックできるようにしてある
// (giantScriptの`?giantscript=0`と同じ作法・CLAUDE.md「仕様変更のルール」)。新規3体(ウリ/スリィエル/
// アクラシエル)は現状「棒立ち」(台本が無い)なので、フォールバックは「tickを呼ばない」だけで足りる。
//
// 時間の単位(重要・§6.28-1-0): このファイルの天使勢は「壁時計系」。定数はそのまま実効msで書く
// (giantbatのようにENEMY_ATTACK_SPEED_MULTを掛けも割りもしない)。
import { noteCounterCam } from './camLensLink'; // 画角の演出(research/TRUE_CAMERA.md §9)
import { bossLowHpCdMult } from './bossLowHpCd';
import { counterMoveKeyOf } from './postureChip'; // ★体勢の削り: カウンターの技のキー(research/dps-sim/POSTURE_SPEC.md)
import { brawlerStopOnlyNow } from './brawlerCombo'; // 格闘の食らいの固まり(ボス級も・research/BRAWLER.md §11-1)
import { COUNTER_CUT_GAP_MS } from './counterCut';
import { counterClashPoint } from './counterClash';
import type { Enemy, EnemyClockStash } from '../types/game';
// ★§16-H: 硬直中は行動の時計を止める(述語と預かりの仕組みは全敵で1本を共有する)。
import { isEnemyFrozenForClocks, tickModuleClockFreeze } from './enemyClocks';
import { GLOW_R_L } from './glowTiers';
import {
  isCounterActive, // ★カウンター成立の唯一の判定(v0.25.3926・刃が出ている間だけ)
  useGameStore, counterReplyDamage, enemyDeathLabel, counterMasterAwakenBuffPatch, applyCounterMasterRefund,
  BOSS_CRIT_DAMAGE_MULT, COUNTER_HITSTOP_MS, COUNTER_SHAKE_MS, COUNTER_ZOOM_MAG,
  MELEE_FINISH_SLOW_MS, MELEE_FINISH_SLOW_HOLD_MS, bossSlowMult, bossCritCdMult,
  shieldGuardsPlayerArea, shieldGuardsPlayerLine, currentFriendlyShield, noteShieldBeam, // research/SHIELD_BLOCK.md: シールドで技を防ぐ
  brawlerGuardCounterFx, // 格闘の構えの受け(research/BRAWLER.md §8-5)
  takeBrawlerBeamCut, // 格闘の構えで受けられた光線の中断(research/BRAWLER.md §12-3d)
  abilityInvulnPatch, INVULN_MS, // 技の無敵(sourceId 付きの攻撃も弾く)
} from '../store/gameStore';
import { splitBeamAtShield, beamStripsHit, type BeamShieldSplit } from '../world/shieldBlock'; // research/SHIELD_BLOCK.md §2/§8: レーザー=壁(光線の幅)
import { getActiveGun, counterMasteryKeyOf } from './weaponUtils';
import { masteryMultOf } from './mastery';
import { withMastery } from './masteryRun';
import { createEnemyProjectile, isGate2AngelBoss, spawnEnemyAt } from './enemyUtils';
import { rectsOverlap } from '../world/obstacles';
import { airHopEase01 } from './airHop';
import { distToSegment } from './levelUpGate';
// v0.25.3496: 帯(drawAngelZoneCapsule=四角)の判定は四角そのもの。ビーム/レーザー(線)はdistToSegmentのまま。
import { distToBandRect } from './geometry';
// ★v0.25.3591: カウンター成立域(赤い予告の図形)の宣言表=全系統で1箇所(counterReach.ts)。
import { counterReachShapeFor, inCounterReach, isCounterOpportunityNow } from './counterReach';
// research/AI_HUMANIZE.md B1(コマ台帳・記録専用): 天使7州(miguel/uri/suriel)の州満了エッジに1行差す。
import { settleEpisode, type CounterReachShape } from './habitEpisode';
// research/AI_HUMANIZE.md B2 ★未決#14(社長裁定2026-09-02=(a)): 天使7州の実図形は葉モジュール
// episodeShape.ts へ1本化(記録側=ここ・再生側=ghostDriver が同じ関数を呼ぶ。数値の複製なし)。
import { episodeShapeFor } from './episodeShape';
import { phaseForHealth, phaseJustChanged, BOSS_ALERT_SFX_KEY } from './bossScript';
import { notifyCounterHit, notifyMoveCounter } from './playerTraits'; // BOT_AND_GHOST.md G1/G4a(計測専用・挙動不変)
import { recordCritHit } from './botTelemetry'; // PACING_PUZZLE.md §7-11c(4): クリ計測口(計測専用・挙動不変)
import { consumeGhostCounterClaim, applyGhostCounterEffect, type GhostCounterFire } from './ghostCounter'; // v0.25.2480: 守護霊カウンターの合流
import { isBodySlamNow } from './enemyBite'; // ★カウンター憲法(v0.25.3947): 面成立は体当たり技の最中のみ
import { npcSfxDistGain } from './npcSfx'; // v0.25.2480: 守護霊カウンターSEの距離減衰
import { hitThirdParties, hitHeroShape, type ThirdPartyShape } from './heroBlast';
import { hitEscortShape } from './escortHit'; // research/MUTANT_HERO.md §4-2: 守護霊と英雄にも同じ形で当てる
import {
  pickMiguelMoveWithRain, miguelSwordRainReady, planMiguelSwordRain, stepMiguelSwordRain,
  MIGUEL_SWORDRAIN_CD_MS, MIGUEL_SWORDRAIN_HP_FRAC, type MiguelSwordRainLive,
} from './miguelScript';
import {
  pickJibrilMove, jibrilVolleyMode, JIBRIL_PHASE_HP_THRESHOLD, JIBRIL_EDGE_STICK_MS,
  planTrinityTriangle, pickTrinityRotation, pickTrinityBodyIndex, trinityLanceEnd, planTrinityTimes, trinityFlightMs,
  trinityPhasedWindow, TRINITY_MIN_CENTER_PX,
  type JibrilMove,
} from './jibrilScript';
import {
  pickRafiMove, RAFI_PHASE_HP_THRESHOLD, type RafiMove,
  rafiFlankFacing, rafiFlankBehindPoint, rafiFlankPickLanding,
  rafiFlankSlashCount, rafiFlankSlashWindupMs,
} from './rafiScript';
import { rafiSlamImpactFor } from './rafiFlankSlam'; // 挟み斬りの叩きつけの段ごとの重さ(音・揺れだけ)
import { pickUriMove, uriSweepInnerRadius, URI_PHASE_HP_THRESHOLD } from './uriScript';
import {
  URI_FIRE, uriRetreatTarget, uriRetreatEase, uriOrbitPosition, planUriRingFlames, planUriSweepFlames,
  takeDueUriFlames, mergeUriFlames, uriFlameHot, uriFireRingReady, uriSweepFlamesEnabled, fitUriFlamesToArena, uriFlameR,
} from './uriFireRing';
import {
  pickSurielMove, surielRingCount, SURIEL_PHASE_HP_THRESHOLD,
  SURIEL_QUADRING_CD_MS, SURIEL_RING2_DELAY_MS, surielRingshotTimes,
  surielQuadLaps, surielQuadRingHits, surielQuadStartAngles, surielQuadLapPos, surielQuadGapPos,
} from './surielScript';

/** 半音→再生速度(四重の金環の周ごとのピッチ・環の射出の2本目)。 */
const semitoneRate = (n: number): number => Math.pow(2, n / 12);
/** 四重の金環の周ごとのピッチ(半音・クリエイティブ監査2026-11-30): +0 / +2 / +4 / +7。 */
const SURIEL_QUAD_PITCH_SEMITONES: readonly number[] = [0, 2, 4, 7];
/** 環の射出 Phase2 の2本目の発射音(半音・同上): −2。 */
const SURIEL_RING2_PITCH_SEMITONES = -2;
import {
  pickAcrasielMove, acrasielPhaseForHealth, isSpikeGapSector, acrasielCounterAccepted,
  planAcrasielPattern, acrasielSectorPolygon, acrasielPolygonHitsCircle, acrasielSpikeGapCount,
  acrasielGazeAngles, acrasielBurstShardAngles, acrasielSpearShardAngles, acrasielSpikeWaveCount,
  acrasielNextWaveGapMask,
  ACRASIEL_SPEAR_FLIGHT_MS, ACRASIEL_WARP_ACTIVE_MS, ACRASIEL_GAZE_ACTIVE_MS,
} from './acrasielScript';
import {
  pickPhillMove, phillPhaseForHealth, phillRequiredMoveReady, phillRequiredMoveDamage,
  phillSummonSpawnCount, PHILL_REQUIRED_GAP_MS, PHILL_SUMMON_CAP,
  phillLightrainDrawAt, phillLightrainHitTimes,
  type PhillMoveGates, type PhillMove,
} from './phillScript';
import { resolveBossHateAim, resolveBossLockedHateAim, type ResolvedHateAim } from './bossHate'; // BOT_AND_GHOST.md §2.8 G2.5
import { bossNeutralDelayMs, bossRebuildIdForEnemy } from './bossRebuild';
// v0.25.2609(ボス動き横断監査・バッチ2): 硬直=パニッシュ窓の床。本作の「1発」=カウンター1サイクル
// (COUNTER_WINDOW 400ms + COUNTER_COOLDOWN 420ms = 820ms)なので、硬直がそれ未満だと
// 「硬直はあるがプレイヤーは1発も入れられない」=休符が存在しないのと同じ。監査で天使の硬直の
// 大半(300〜750ms)が該当した。**定数の宣言側を withRecoverFloor で包む**ことで、元の数字を
// 履歴として残したまま床を1箇所で保証する(呼び出し箇所は一切変えない)。
// ★v0.25.3564: 硬直の床を掛ける場所は `angelScript.ts`(テーブルの既定値)へ移った。
// 天使6体の技の数値はそこが正本=判定(このファイル)も描画(pixiScene)も同じ実体を読む。
import {
  ANGEL_COMMON_TUNING as AN_C,
  ANGEL_MIGUEL_TUNING as MG_T, ANGEL_JIBRIL_TUNING as JB_T, ANGEL_RAFI_TUNING as RF_T,
  ANGEL_URI_TUNING as UR_T, ANGEL_SURIEL_TUNING as SR_T, ANGEL_ACRASIEL_TUNING as AC_T,
  ANGEL_PHILL_TUNING as PH_T,
} from './angelScript';
import { choreographyRecoverMs, planBossChoreography, type ChoreographyBoss } from './bossChoreography';
// v0.25.2617(idolTick.tsと同じ理由): プレイヤーの移動クランプと**同じ純関数**を使う。
// `playableArea.ts` は「行ける帯」の唯一の出どころ。天使はここ(applyPatch)を通っていなかった
// (CLAUDE.md「アクターを動かす時は必ずclampRectToPlayableAreaを通す」・v0.25.2615-2617の
// 3連続事故の再発防止・v0.25.2895)。
import { clampRectToPlayableArea, type PlayableAreaCtx } from '../world/playableArea';
// PACING_PUZZLE.md §10-20#6(EX舞台の洋館通路化「関所も同方式(推薦)」): スリィエルの周回AI
// (orbitRadius≒250)が素の通路幅±170で壁に貼り付いて破綻するのを防ぐため、天使6体共通のこの
// クランプにもexStageを渡す。isExStageRun()は他ステージ(EX以外)では常にfalse=M6含め無変化。
import { isExStageRun } from './exStage';
import { renderedViewRect } from './spawnRefill'; // 三位の槍: 頂点を今の画面の中へ収める
import { exPhillNorthCenterLimitY } from '../world/exHall'; // §10-20-FB1-1: フィルの上端クランプ
import { BOSS_SPRITE_FIT } from '../pixi/renderSpec'; // ★検収監査#4: fit値はロジック層(ここ)が持つ
// 剣ボスの踏み込み(社長指示v0.25.3524)。慣性つきの位置だけを返す純関数(判定には一切触らない)。
import { planSwordLunge, isSwordLungeLive, swordLungeCenterAt } from './swordLunge';
import { newMoveHistory, type NewMoveHistory } from './newMovePreRoll';

// --- 音の注入(ヘッドレスはNOOP) -------------------------------------------
export interface AngelSfx {
  // gain(省略時=等倍)は守護霊カウンター(v0.25.2480)の距離減衰用。プレイヤー成立は従来どおり引数なし=等倍。
  counter: (gain?: number) => void;  // カウンター成立(playSfx('counter'))
  reward: (gain?: number) => void;   // 反撃ヒット(playSfx('headshot'))
  sweep: () => void;    // 払い/縦払い実行(playSfx('thor-sweep'))
  // §6.28共通: 予告SE(全技共通=hunter-alert流用・§6.26-9 #5)。溜め(windup)へ入った瞬間に1回。
  // gain(省略時=等倍): 挟み斬りの2回目の踏み切り・3回目の溜めの頭は小さめ(0.7)で鳴らす。
  alert: (gain?: number) => void;
  // ラフィの挟み斬りの着地(跳びかかりの着地SE 'jump-land' の流用)。
  land: () => void;
  // ラフィの挟み斬りの叩きつけ(帯へ刃を叩きつける重い一撃・既存の素材 'heavy-impact' を低く流用)。rate=再生速度(段ごとに低く)。
  // withLand=true(3段目)は着地の音('jump-land')も重ねる(跳んだ着地の land とは別に数える)。
  slam: (rate?: number, withLand?: boolean) => void;
  // v0.25.3700(社長指示・プレイヤー近似流用): 技SEの追加分。全て () => void。
  shot: (rate?: number) => void;      // 弾発射(playSfx('handgun-fire'))。rate=再生速度(ピッチ・省略=等倍)
  thrust: () => void;    // 突き(playSfx('thor-thrust'))
  dashSlash: () => void; // ダッシュ斬り(playSfx('katana-dash'))
  slashHit: () => void;  // 斬撃命中(playSfx('slash-damage'))
  beam: (rate?: number) => void;      // ビーム/凝視発射(playSfx('heavy-impact'))。rate=再生速度(ピッチ・省略=等倍)
  iceBurst: () => void;  // 結晶/氷起爆(playSfx('skadi-ice'))
  throw: () => void;     // 投擲(playSfx('boomerang-throw'))
  swordRise: () => void; // ミゲル「剣雨十字」の始まり: 剣が空へ上がる音(playSfx('whip-swing'))
  summon: () => void;    // ★v0.25.フィルバッチ2: 召喚(playSfx('summon')・§10-3の6)
  // ★v0.25.3741(社長提供SE): フィルの天の光スポットライト予兆。skylight=祝福 / skylightLow=裁きの光
  // (同素材のピッチ下げ=「少し音を低く(音量ではなく)」)。
  skylight: () => void;
  skylightLow: () => void;
}
export const NOOP_ANGEL_SFX: AngelSfx = {
  counter: () => {}, reward: () => {}, sweep: () => {}, alert: () => {},
  shot: () => {}, thrust: () => {}, dashSlash: () => {}, slashHit: () => {}, beam: () => {}, iceBurst: () => {}, throw: () => {},
  summon: () => {}, skylight: () => {}, skylightLow: () => {}, land: () => {}, slam: () => {}, swordRise: () => {},
};
void BOSS_ALERT_SFX_KEY; // (呼び出し側=useGameLoop.tsがplaySfx(BOSS_ALERT_SFX_KEY)をalertへ配線する)

// --- ボスごとのフォールバック(`?<boss>script=0`・giantScriptと同じ作法) -----------------------
const scriptFlag = (name: string): boolean =>
  typeof window === 'undefined' || new URLSearchParams(window.location.search).get(name) !== '0';
export const MIGUEL_SCRIPT_ENABLED = scriptFlag('miguelscript');
export const JIBRIL_SCRIPT_ENABLED = scriptFlag('jibrilscript');
export const RAFI_SCRIPT_ENABLED = scriptFlag('rafiscript');
// ★uri/suriel/acrasiel のフラグは撤去(v0.25.2893)。この3体はLegacy実装が無く、`?uriscript=0` は
// 「旧実装へ戻す」ではなく**tickを丸ごと止める=ボスが凍結して倒せなくなる**footgunだった。

// --- 定数(このファイルに残るのは「場の幾何」と「旧実装(Legacy)専用」だけ) ---------------------
// ★v0.25.3564(ボスメーカー横展開・第3弾): 天使6体の**技の数値は `src/utils/angelScript.ts` の
//   テーブルへ移した**(BOSS_MAKER.md §2-2「台本はコード / 数字はテーブル」)。既定値は現行値と
//   完全一致=挙動は1バイトも変わらない。**判定(ここ)と描画(pixiScene)は同じテーブルを読む**
//   ので、画面で動かした値がそのまま両方に効く(スカラーの再exportは数値のコピー=効かない)。
//   ここへ新しい数値定数を足す前に、それがテーブル側に載るべきものでないか確認すること。
const GATE_ARENA_RADIUS = 300;          // ゲートアリーナ半径(useGameLoop.tsと同値)
// ★社長指示2026-09-10「ゆっくりでも動いて欲しい」。アクラシエルは脚が無く speed:0(§6.28-19)だが、
// 棒立ちのまま一歩も動かないと画面の中で死んでいる。**歩かせるのではなく、結晶が浮いてにじり寄る**。
// プレイヤー(104.4px/s)には遠く及ばない速さ=逃げ切れるが、立ち止まっていると詰められる圧が出る。
// 動くのは chase の間だけ(技の最中は掟W2「静止しない攻撃を作らない」/W6「硬直中は完全静止」)。
const ACRASIEL_DRIFT_SPEED = 26;     // px/s(浮遊の最高速)
const ACRASIEL_DRIFT_ACCEL = 1.6;    // 1/s(慣性MUST=目標速度へ寄る速さ。動き出しと止まりに加減速)
const ACRASIEL_DRIFT_STOP_PX = 120;  // これより近ければ寄るのをやめる(密着し続けない)
// ★社長報告2026-09-10「全体的に技がよけやすすぎて簡単すぎる」。数字で見ると主因は**技の間**だった。
// 共通の技間は BOSS_NEUTRAL_LEDGER_MS = 1500ms(天使6+フィル+裏4+トール共通)で、これに
// リード+実行+硬直が乗るため **1技のサイクルが3.0〜4.4秒**、そのうち判定が出ているのは
// 240〜350msだけ=**9割以上の時間、何もされない**。段11(最上段)の圧としては緩すぎる。
// アクラシエルだけ短くする(共通値は他10体に効くので動かさない)。★叩き台=実機で社長が詰める前提。
const ACRASIEL_NEUTRAL_MS = 600;
// ★v0.25.4203(社長「全部の技を見直して激ムズ派手に」)で足した弾の威力。★叩き台=実機で社長が詰める。
// 天使11体が共有する既定の弾は damage 20 だが、**破片は本数が多い**(槍は3方向×6本=18発)ので
// そのまま使うと多重命中で即死する。破片は「かすり」の重み、視線は「元の1発より軽い代わりに本数」。
// ★社長指示2026-09-11「アクラシエルの弾全部弾速あげて」。天使11体が共有する既定は speed 320
// (プレイヤー104.4px/sの約3倍)。**共有値を動かすと他10体に効く**ので、アクラシエルの4経路
// (単眼レーザー/爆発の破片/転移の破片/槍の破片)にだけ上書きで渡す。★叩き台=実機で社長が詰める。
const ACRASIEL_BULLET_SPEED = 480;                                       // 既定320の1.5倍
const ACRASIEL_GAZE_BEAM_DAMAGE = 14;                                    // 単眼レーザー1本(元は20が1本)
const ACRASIEL_GAZE_PROFILE = { damage: ACRASIEL_GAZE_BEAM_DAMAGE, speed: ACRASIEL_BULLET_SPEED } as const;
const ACRASIEL_SHARD_PROFILE = { damage: 10, size: 12, speed: ACRASIEL_BULLET_SPEED } as const;        // 爆発/転移の破片(8発)
const ACRASIEL_SPEAR_SHARD_PROFILE = { damage: 8, size: 11, speed: ACRASIEL_BULLET_SPEED } as const;   // 槍の破片(18発)
const acrasielNextAction = (t: number, boss: Enemy): number => t + ACRASIEL_NEUTRAL_MS * freshCritCdMult(boss.id, t);

/** ★v0.25.3588(社長報告「ジブリルのランタンレーザー3連、予告線が規定通りの流星になってない」):
 *  ランスの発射時刻は「縁に到着した時」で事前に確定しないため、描画の流星が消え切るタイミングを
 *  同期できなかった(旧: minWindup基準でprogが先に1へ到達→赤が消えた後にレーザーが来る)。
 *  射出時点で**直線飛行と仮定した縁到着時刻**を見積もって焼く(旋回で実際は多少遅れる=描画側が
 *  「発射までは消し切らない」ガードで吸収)。純関数(発射判定そのものは従来どおり=挙動不変)。 */
export const estimateLanceFireAt = (
  x0: number, y0: number, dir: number, homeX: number, homeY: number, bornAt: number,
): number => {
  const px = x0 - homeX, py = y0 - homeY;
  const dx = Math.cos(dir), dy = Math.sin(dir);
  const b = px * dx + py * dy;
  const c = px * px + py * py - GATE_ARENA_RADIUS * GATE_ARENA_RADIUS;
  const disc = b * b - c;
  const distToRim = disc >= 0 ? Math.max(0, -b + Math.sqrt(disc)) : GATE_ARENA_RADIUS;
  const flightMs = (distToRim / Math.max(1, JB_T.lance.lanternSpeed)) * 1000;
  return bornAt + Math.max(JB_T.lance.minWindup, flightMs);
};
/**
 * research/TELEGRAPH_FIXES.md E03: ランスの発射までの残り時間を**毎フレーム今の位置から**引き直す(描画用の純関数・
 * 発射の判定そのものは変えない)。発射の条件は「縁に着いた かつ minWindup を過ぎた」または「州の安全上限 capHit」
 * (tickJibril の lance 州と同じ)。時計は `gameTime`(= L.bornAt と同じ store の時計)。
 * 縁までの距離=今の位置から進行方向 `L.dir` の光線がアリーナの円と交わるまでの長さ(estimateLanceFireAt と同じ式)。
 */
export const lanceRemainingMs = (
  L: { x: number; y: number; dir: number; bornAt: number },
  home: { x: number; y: number },
  gameTime: number,
  bossStateUntil: number,
): number => {
  const px = L.x - home.x, py = L.y - home.y;
  const rd = Math.hypot(px, py);
  let distToRim: number;
  if (rd >= GATE_ARENA_RADIUS - 1e-6) {
    distToRim = 0;
  } else {
    const dx = Math.cos(L.dir), dy = Math.sin(L.dir);
    const b = px * dx + py * dy;
    const c = px * px + py * py - GATE_ARENA_RADIUS * GATE_ARENA_RADIUS;
    const disc = b * b - c;
    distToRim = disc >= 0 ? Math.max(0, -b + Math.sqrt(disc)) : GATE_ARENA_RADIUS;
  }
  const flightMs = (distToRim / Math.max(1, JB_T.lance.lanternSpeed)) * 1000;
  const minLeft = JB_T.lance.minWindup - (gameTime - L.bornAt);
  return Math.max(0, Math.min(bossStateUntil - gameTime, Math.max(minLeft, flightMs)));
};
const ORBIT_RADIUS_CORRECT = 4;         // 半径補正の寄せ係数(=THOR_ORBIT_RADIUS_CORRECT)
const HARAI_TRIGGER_DIST = 250;         // 斬り系を出せる距離(同値・旧実装専用)
// §6.28共通: フェーズ移行の一瞬だけHPバーを点滅させる長さ(ジャイアントのGIANT_PHASE_FLASH_MSと同値)。
const ANGEL_PHASE_FLASH_MS = 1200;
const MIGUEL_ORBIT_MARGIN = 20;         // 縁のマージン(6体の maxR が読む「場」の寸法)
// --- 旧実装(`?<boss>script=0` の runXxxTickLegacy)専用。フォールバックは変更前の姿を保つのが
//     役目なので、テーブル化しない(可変にすると「戻す先」が動いてしまう)。 -------------------
const MIGUEL_VOLLEY_CHANCE_LEGACY = 0.6;
const JIBRIL_HANDGUN_DIST = 300;
const JIBRIL_SNIPE_SHOTS = 3;
const JIBRIL_CLOSE_SHOTS = 5;
const JIBRIL_SNIPE_GAP_MS = 1000;
const JIBRIL_SNIPE_SPEED_MULT = 2;
const JIBRIL_LANTERN_CHANCE_LEGACY = 0.4;
const RAFI_HANDGUN_DIST = 300;
// (帯の判定自体は surielMoveEligible 側=surielScript.ts が持つ。ここでは未使用の確認用)
const SURIEL_RINGSPIN_TRIGGER_RANGE = 140; // surielScript.SURIEL_RINGSPIN_RANGE と同値
void SURIEL_RINGSPIN_TRIGGER_RANGE;

// --- ラン単位の状態(useGameLoopの各refの移設。両呼び出し側がラン開始時に作り直す) ---
export interface AngelBossState {
  miguelSlow: { slowUntil: number; nextAt: number };
  miguelVolley: { nextShotAt: number; shots: number };
  jibril: { hits: number; lastHitSeen: number; lastWarpHits: number; volleyMode: 'snipe' | 'close'; lastScriptMove: JibrilMove | undefined; shots: number; nextShotAt: number; nextFireAt: number; edgeSince: number | undefined; lanceStartAt: number; lanceLaunched: number };
  rafi: { rejumps: number; boneLeft: number; boneNextAt: number; nextStepAt: number; stepUntil: number; stepDx: number; stepDy: number };
  uri: { shots: number; nextShotAt: number };
  suriel: { gazeShots: number; ring2SfxFor?: number; ring2SettledFor?: number }; // ring2SfxFor/ring2SettledFor=環の射出2本目の発射SE・コマ確定を済ませた技(aiStartedAt)。gazeShots=★v0.25.3590 凝視10連射の発数カウンタ(他はEnemy側のringX/Y等に永続化)
  /** フィル(§10・バッチ2)。CDは4大技それぞれ個別+裁きの光/羽根の檻の共通4秒ゲート(§10-14#7)。 */
  phill: {
    lightrainReadyAt: number; goldringReadyAt: number; judgmentReadyAt: number; cageReadyAt: number;
    requiredReadyAt: number;
    lightrainQueue: { x: number; y: number; at: number }[];
    lancefanVolley: number; lancefanNextAt: number;
    meteorHomingIds: string[];
    /**
     * ★PACING_PUZZLE.md §16-H(硬直中は全ての時計が止まる)。**Enemy に無い時計**(上の5本の
     * `*ReadyAt`)を硬直の間だけ預かる袋。書き手は `tickModuleClockFreeze` だけ。
     * `lightrainQueue[].at` は**予告済みの命中予約**(除外3)なので預けない=1msも動かさない。
     */
    clockFreeze?: EnemyClockStash;
  };
}
export const createAngelBossState = (): AngelBossState => ({
  miguelSlow: { slowUntil: 0, nextAt: 0 },
  miguelVolley: { nextShotAt: 0, shots: 0 },
  jibril: { hits: 0, lastHitSeen: 0, lastWarpHits: 0, volleyMode: 'snipe', lastScriptMove: undefined, shots: 0, nextShotAt: 0, nextFireAt: 0, edgeSince: undefined, lanceStartAt: 0, lanceLaunched: 0 },
  rafi: { rejumps: 0, boneLeft: 0, boneNextAt: 0, nextStepAt: 0, stepUntil: 0, stepDx: 0, stepDy: 0 },
  uri: { shots: 0, nextShotAt: 0 },
  suriel: { gazeShots: 0 }, // ★v0.25.3590
  phill: {
    lightrainReadyAt: 0, goldringReadyAt: 0, judgmentReadyAt: 0, cageReadyAt: 0, requiredReadyAt: 0,
    lightrainQueue: [], lancefanVolley: 0, lancefanNextAt: 0, meteorHomingIds: [],
  },
});

// カウンター成立の共通処理(旧miguelCounterHit/rafiCounterHit)。演出+プレイヤー無敵+反撃ダメージ。
// 後退(counter-leap)は呼び出し側がpatchで行う(ミゲルのみ)。
// v0.25.2480: ghost(守護霊カウンター成立)付きで呼ばれた時は、プレイヤー専用の副作用
// (G1/G4a計測notify・コンボ・無敵/CDリファンド/lastCounterSuccessTime・triggerHitImpact(停止+ズーム)・
// markMeleeSwingFx・強glow95)をスキップし、共通ヘルパで確定クリ+青/金FX+SE距離減衰だけを出す。
// ボスの状態遷移(chase復帰/counter-leap)は呼び出し側の従来patch=プレイヤー成立と同一。
/**
 * ★カウンター成立の共通処理。**この関数には多重発火の防止が無い**(コンボ+1・SE・ヒットストップ・
 * CD返還・反撃ダメージ・体幹削りが呼ぶたびに全部走る)ので、**呼ぶ側が「1回だけ」を保証すること**。
 *
 * v0.25.3128(社長報告「スリィエルのカウンターすると多段カウンターするけどなぜ?」)の再発防止メモ:
 * 判定が出続ける技(環の射出/回転斬/大薙ぎ/払い/棘/爆発…)は**毎フレーム**範囲内かを見る。
 * 旧実装は成立時に `countered = true` を立てるだけで、**技の状態もカウンター窓も変えていなかった**
 * ため、窓が閉じるまで毎フレーム成立し続けていた(体幹が一瞬で削れて紫になる副作用つき)。
 * ⇒ 今は成立と同時に `bossState='chase'` で**技を中断**する(溜め/硬直のカウンターと同じ扱い)。
 * **判定が出続ける技をこの先足す時も、成立したら必ず状態を進めること。**
 */
// 戻り値: true=居合一閃で返した(research/KATANA_TSUBAME.md §5-5)。呼び手は主を弾き返す/跳び退かせる動きを出さない(技の中断は出す)。
const angelCounterHit = (boss: Enemy, bcx: number, hitX: number, hitY: number, sfx: AngelSfx, ghost?: GhostCounterFire): boolean => {
  // ★カウンターで終わるのは出していた1手だけ(社長指示2026-10-01「その台本の中の1つを終了して
  // 間を設ける」)。台本の残りは捨てない=間が明けたら chooseScriptMove が残りから出す。
  // (旧: 残り手を破棄して新しい始動から組み直していた。)
  if (ghost) {
    applyGhostCounterEffect(boss, hitX, hitY, ghost, (key, gain) => (key === 'counter' ? sfx.counter(gain) : sfx.reward(gain)));
    return false;
  }
  // ★居合一閃: 刀の居合の構えの窓なら主の手前へ移って抜ける一閃で返す(反撃のダメージは出さない・体勢と会心の数えは量0で残す)。
  const iai = useGameStore.getState().tryKatanaIaiCounter(boss.id);
  // BOT_AND_GHOST.md G1(計測専用・挙動不変): miguel/jibril/rafi/uri/suriel/acrasielの6体が
  // 共通で通るこの1箇所で、カウンター成立をplayerTraitsへ通知する。v0.25.5043: 相手IDを渡す(窓の概算の外でも落とさない)。
  notifyCounterHit(boss.id);
  notifyMoveCounter(); // G4a(§2.9・記録専用): 成立⑦=技への反応表へも通知(天使6体はG4b対象=表キー未定義・現状no-op)
  const st = useGameStore.getState();
  const cp = st.player;
  const pnow = Date.now();
  st.addMeleeFinishCombo(1);
  // ★格闘の構えの窓の中は通常カウンターの演出(青・スロー・全停止・音)を出さず、白金の受けだけ出す(research/BRAWLER.md §8-5)。効果は残す。
  if (!brawlerGuardCounterFx(hitX, hitY, [{ id: boss.id, type: boss.type }])) {
    sfx.counter();
    st.spawnGlow(hitX, hitY, GLOW_R_L, 'rgba(56,189,248,', 360);
    st.triggerHitImpact(COUNTER_HITSTOP_MS, COUNTER_SHAKE_MS, 0 /* 揺れは damageEnemy(counter)→registerImpact・v0.25.4286 */, COUNTER_ZOOM_MAG);
    st.markMeleeSwingFx();
    st.spawnRing(hitX, hitY, 14, 135, 'rgba(56,189,248,0.9)', 3, 360);
    st.spawnBurst(hitX, hitY, '#38bdf8', 14);
    st.spawnCallout(hitX, hitY - 12, 'Counter!', '#e0f2ff', { bg: 0x2563eb, holdMs: MELEE_FINISH_SLOW_HOLD_MS, duration: MELEE_FINISH_SLOW_MS });
    noteCounterCam(hitX, hitY); // 画角の演出の合図(TRUE_CAMERA.md §9-3c・`?camfx` 無しは何もしない)
    { const cl = counterClashPoint(cp.x + cp.width / 2, cp.y + cp.height / 2, hitX, hitY); st.spawnCounterShatter(cl.x, cl.y); } // カウンターした地点
  }
    useGameStore.setState(stt => ({ player: {
    ...stt.player, invulnerable: true, invulnerableTime: pnow, lastCounterSuccessTime: pnow,
    ...abilityInvulnPatch(stt.player, pnow, INVULN_MS), // 技の無敵(カウンター成立の1秒=INVULN_MS で外れる被弾の無敵と同じ長さ)=sourceId 付きの攻撃(噛みつき・掴み)も受けない
    // 覚醒(Lv3・v0.25.3303): 成立後3秒間 全攻撃+30%(成立7箇所共通のパッチ)。
    ...counterMasterAwakenBuffPatch(stt.player, stt.gameTime),
  } }));
  applyCounterMasterRefund(pnow); // カウンターマスター: 近接・サブウェポン・リロードの残りを前倒し(未所持は何もしない)
  const counterBase = getActiveGun(cp)?.damage ?? 12;
  const counterMk = counterMasteryKeyOf(cp); // 熟練度: カウンターの反撃=装備している近接の手段(格闘=brawler/それ以外=装備している近接武器)
  const dmg = iai ? 0 : counterReplyDamage(counterBase, cp, BOSS_CRIT_DAMAGE_MULT) * masteryMultOf(cp, counterMk);
  withMastery(counterMk, () => useGameStore.getState().damageEnemy(boss.id, dmg, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, { moveKey: counterMoveKeyOf(boss) })); // ★体勢: 防いだ技の重み(中断前の state)
  recordCritHit('guaranteed', true); // §7-11c(4): カウンター反撃(確定クリ・天使6体は常にボス)
  if (dmg > 0) useGameStore.getState().spawnDamageNumber(bcx, boss.y, dmg, true, { enemyId: boss.id });
  sfx.reward();
  useGameStore.getState().spawnRing(hitX, hitY, 8, 46, 'rgba(253,224,71,0.95)', 3, 300);
  useGameStore.getState().spawnBurst(hitX, hitY, '#fde047', 10);
  useGameStore.getState().spawnGlow(hitX, hitY, 34, 'rgba(253,224,71,', 240);
  return iai;
};

// ★カウンター憲法(社長裁定2026-08-26「攻撃判定と窓が重なった時だけがカウンター成立」・v0.25.3947):
// このヘルパ(87箇所の面成立の合流点)は、**体をぶつけに行く技の最中(isBodySlamNow=接触判定が
// 生きている=ミゲルの踏み込み等)だけ**成立を返す。溜め/硬直/追尾中/事後窓は攻撃判定ゼロ=全て不成立。
// 各ハンドラ内の isCounterActive 直判定(判定時の置換カウンター)・爆風パリィ・弾反射はヘルパ不経由
// =1bitも変わらない。過去の裁定(W7 v3128 / v3131 / v3591の着地円・事後窓 / §10-12#16)は本憲法が上書き。
const bodyOverlapNow = (boss: Enemy): { overlap: boolean; counterActive: boolean } => {
  if (!isBodySlamNow(boss, useGameStore.getState().gameTime)) return { overlap: false, counterActive: false };
  const cp = useGameStore.getState().player;
  return {
    overlap: rectsOverlap({ x: boss.x, y: boss.y, width: boss.width, height: boss.height }, { x: cp.x, y: cp.y, width: cp.width, height: cp.height }),
    counterActive: isCounterActive(cp, Date.now()),
  };
};

/**
 * ★v0.25.3591(監査 research/COUNTER_REACH_AUDIT.md): **赤い予告の図形=カウンターの成立域**。
 * `bodyOverlapNow` と同じ形を返すので、体の重なりで見ていた州はキーを渡すだけで図形reachへ移せる。
 * どの州がどの図形かは counterReach.ts の宣言表が正本(キーは天使だけ**boss.typeで引く**——
 * 'sweep-windup' 等の州名が6体で衝突し、寸法が別テーブルだから)。
 */
const reachOverlapNow = (boss: Enemy, state: string): { overlap: boolean; counterActive: boolean } => {
  // ★カウンター憲法(v0.25.3947): bodyOverlapNow と同じゲート(上のコメント参照)。
  if (!isBodySlamNow(boss, useGameStore.getState().gameTime)) return { overlap: false, counterActive: false };
  const cp = useGameStore.getState().player;
  const bcx = boss.x + boss.width / 2, bcy = boss.y + boss.height / 2;
  return {
    overlap: inCounterReach(
      counterReachShapeFor(`${boss.type}:${state}`, {
        bcx, bcy,
        pcx: cp.x + cp.width / 2, pcy: cp.y + cp.height / 2,
        aiFromX: boss.aiFromX, aiFromY: boss.aiFromY, aiTargetX: boss.aiTargetX, aiTargetY: boss.aiTargetY,
      }),
      { x: cp.x, y: cp.y, width: cp.width, height: cp.height },
      { x: boss.x, y: boss.y, width: boss.width, height: boss.height },
    ),
    counterActive: isCounterActive(cp, Date.now()),
  };
};

// v0.25.2480(DEVELOPMENT_LOG v0.25.2479★未決1解消): 守護霊カウンター請求(ghostCounter.ts)の
// 天使6体側の消費。成立州はプレイヤーと同一=各tickの bodyOverlapNow 分岐が存在する州(全windup/recover)。
// 概算(isBossCounterableNowApprox=語尾判定)との差分は次の2つだけ(全9tickの分岐を全数確認済み):
//  - jibril 'warp-recover': プレイヤー不可の州(カウンター分岐なし)→ 明示除外(判定を広げない)。
//  - acrasiel 'warp-out': プレイヤー可だが語尾に載らない → ゴーストの請求自体が積まれない(狭い側=許容)。
//  - v0.25.3131追加: jibril 'lantern' / 'volley' も**プレイヤー可になった**が語尾に載らない
//    → 上と同じ「狭い側」。守護霊はこの2州でカウンターを取らない(取り逃すだけ=誤爆はしない)。
//    広げるには概算(語尾判定)ではなく州名リストの集約が要るので、ここでは記録に留める(★未決のまま)。
// 同フレームにプレイヤーの成立(overlap&&窓)が立っている時はプレイヤー優先(体験を1bitも変えない)。
/**
 * ★写し修正(社長裁定2026-08-27「はい」・GHOST_PARITY_LEDGER.md ★仕様 重4の解消):
 * 天使の**振り技(判定時置換)**の守護霊分岐の共通部。プレイヤーと同じ図形判定は各ハンドラが
 * **自分のローカル変数(帯・円)そのもの**で行い(二重実装しない)、ここは
 * ①紐付き守護霊の体(中心+半径=プレイヤーの pr と同じ流儀)の提供
 * ②成立時の請求消費+効果(青Counter!+確定クリ)——だけを共通化する。
 * 技の中断(chase+nextActionDelay)はプレイヤー成立と同じ形で呼び出し側が patch する。
 * ※旧実装は消費側が「体の重なり」だけで、振り技はプレイヤー(帯の中で成立)と食い違っていた=
 *   守護霊が縁74pxで待つ限り実質成立ゼロだった(検収監査・重4)。
 */
const ghostAllyBodyFor = (bossId: string): { x: number; y: number; r: number } | null => {
  const g = useGameStore.getState().summons.find(su => su.kind === 'ghost-ally' && su.ghostBossId === bossId);
  if (!g) return null;
  return { x: g.x + g.width / 2, y: g.y + g.height / 2, r: Math.max(g.width, g.height) / 2 };
};
/**
 * research/MUTANT_HERO.md §4-2: 同じ形・同じダメージで守護霊と英雄にも当てる(プレイヤーの判定は不変)。
 * その振りがカウンターで中断された時(プレイヤー成立=守護霊の請求を消費しない/守護霊成立=請求を消費済み)は、
 * 守護霊には当てない(英雄だけ)。プレイヤー優先の規則を崩さないため。
 */
const hitOthers = (counteredNow: boolean, s: ThirdPartyShape, amount: number, srcId: string, key: string): void => {
  if (counteredNow) { hitHeroShape(s, amount, srcId, key); hitEscortShape(s, amount, srcId, key); } // 進軍NPC(ESCORT_TARGETED §3)も英雄と同じ扱い=カウンターの有無に左右されない
  else hitThirdParties(s, amount, srcId, key);
};

const fireGhostStrikeCounter = (
  boss: Enemy, hitX: number, hitY: number,
  sfx: { counter: (gain?: number) => void; reward: (gain?: number) => void },
): boolean => {
  const gClaim = consumeGhostCounterClaim(boss.id, Date.now());
  if (gClaim === null) return false;
  const st = useGameStore.getState();
  const pcx = st.player.x + st.player.width / 2, pcy = st.player.y + st.player.height / 2;
  applyGhostCounterEffect(boss, hitX, hitY,
    { claim: gClaim, sfxGain: npcSfxDistGain(hitX, hitY, pcx, pcy, st.camera, st.gameBounds) },
    (key, gain) => (key === 'counter' ? sfx.counter(gain) : sfx.reward(gain)));
  return true;
};

const takeGhostAngelCounter = (boss: Enemy): GhostCounterFire | null => {
  // ★カウンター憲法(v0.25.3947)→★v0.25.3962修正(社長報告「守護霊がカウンターとれなくなってる」):
  // v3947の絞りは isBodySlamNow(体当たり中)**かつ**旧approx(語尾-windup/-recover)で、体当たり州は
  // 語尾を持たないため**両立する州が存在せず守護霊の天使カウンターが全滅**していた。憲法の基準
  // 「判定が生きている間だけ」に正しく揃える=**実行中の成立州(isCounterOpportunityNow)か
  // 体当たり中(isBodySlamNow)**なら請求を消費できる。面成立(溜め/硬直)は引き続き不成立。
  if (!isCounterOpportunityNow(boss) && !isBodySlamNow(boss, useGameStore.getState().gameTime)) return null;
  if (boss.type === 'jibril' && boss.bossState === 'warp-recover') return null;
  if (boss.wraithPhased) return null; // 三位の槍で消えている間(居ない)は守護霊も取れない
  const { overlap, counterActive } = bodyOverlapNow(boss);
  if (overlap && counterActive) return null; // プレイヤー成立が同フレームに立つ→各州の分岐に譲る
  // ★判定時置換ミラー(社長裁定2026-08-27・GHOST_PARITY_LEDGER.md ★仕様v2 §成立地点4/監査M5):
  // 位置条件=プレイヤーの成立式(bodyOverlapNow=**生の矩形の重なり**)と同形を守護霊で再評価する
  // (体を置き換えただけ・M2「置換する元の判定が使っている体をそのまま使う」)。
  // 旧v3962は州ゲート+請求存在だけで、守護霊がどこに居ても成立していた(面成立の残り)。
  const gState = useGameStore.getState();
  const gGhost = gState.summons.find(su => su.kind === 'ghost-ally' && su.ghostBossId === boss.id);
  if (!gGhost) return null;
  if (!rectsOverlap(
    { x: boss.x, y: boss.y, width: boss.width, height: boss.height },
    { x: gGhost.x, y: gGhost.y, width: gGhost.width, height: gGhost.height },
  )) return null;
  const claim = consumeGhostCounterClaim(boss.id, Date.now());
  if (claim === null) return null;
  const st = useGameStore.getState();
  const pcx = st.player.x + st.player.width / 2, pcy = st.player.y + st.player.height / 2;
  const bcx = boss.x + boss.width / 2, bcy = boss.y + boss.height / 2;
  return { claim, sfxGain: npcSfxDistGain(bcx, bcy, pcx, pcy, st.camera, st.gameBounds) };
};

// CRIT-UNIFY §9.2: クリ窓中(boss.bossSlowUntil)は次行動CDに×2(bossCritCdMult・純関数はgameStore.ts)。
// 窓外・非ボスは×1=無改変。カウンター成立(angelCounterHit)の直後・同フレームでCDを組む経路が
// あるため、渡された引数(フレーム先頭のstaleスナップショット)ではなく、その時点の最新状態を
// idで読み直す(damageEnemyのcrit適用=bossSlowUntilの反映を取りこぼさない)。
// ★体力が半分未満のボスは×0.7(bossLowHpCdMult・社長指示2026-11-30)も同じ口で掛ける
// (この関数は天使の「次の行動まで」と技ごとの CD の両方が通る=1箇所で全員に効く)。
const freshCritCdMult = (bossId: string, t: number): number => {
  const fresh = useGameStore.getState().enemies.find(e => e.id === bossId);
  return fresh ? bossCritCdMult(fresh, t) * bossLowHpCdMult(fresh) : 1;
};
// 呼び出し側は自分のboss個体を渡す(6体共通のこの1関数だけを直せば全員に効く)。
const nextActionDelay = (t: number, boss: Enemy): number => {
  const profileId = bossRebuildIdForEnemy(boss.type);
  // このコントローラに来る6体は全て台帳に載る。未知型だけ安全側の0.9秒へ落とす。
  const neutralMs = profileId ? bossNeutralDelayMs(profileId, boss.bossPhase ?? 1) : 900;
  return t + neutralMs * freshCritCdMult(boss.id, t);
};

const chooseScriptMove = <T extends string>(
  boss: Enemy,
  bossId: ChoreographyBoss,
  phase: number,
  fallback: () => T | null,
): { move: T | null; remaining: string[] } => {
  const [queued, ...rest] = boss.bossScriptQueue ?? [];
  if (queued) return { move: queued as T, remaining: rest };
  const move = fallback();
  return { move, remaining: move ? planBossChoreography(bossId, move, phase).slice(1) : [] };
};

/**
 * ★今日の新技の先振り(utils/newMovePreRoll.ts・社長指示2026-11-30「ちゃんとバラして」)の履歴。
 * `unlocked`=体力などの条件で出せる段にいるか(出せない間は数えない)。数え始めを patch へ書き戻す。
 */
const newMoveHistoryFor = (boss: Enemy, patch: Partial<Enemy>, unlocked: boolean, now: number): NewMoveHistory => {
  const nm = newMoveHistory(boss.newMoveSinceAt, boss.newMoveWasLast, unlocked, now);
  if (nm.sinceAt !== boss.newMoveSinceAt) patch.newMoveSinceAt = nm.sinceAt;
  return nm.history;
};
/** 技を始めた時: 新技なら数え直し、直前の技が新技だったかを残す(次の抽選で連発しないため)。 */
const markNewMove = (patch: Partial<Enemy>, isNew: boolean, now: number): void => {
  patch.newMoveWasLast = isNew;
  if (isNew) patch.newMoveSinceAt = now;
};

const scriptOrNeutralAt = (t: number, boss: Enemy): number =>
  (boss.bossScriptQueue?.length ?? 0) > 0 ? t : nextActionDelay(t, boss);

// =================================================================================================
// ボスメーカー: 技の個別再生(▸)の要求箱(BOSS_MAKER.md §6-1・v0.25.3564)
// =================================================================================================
// 置き場所は idolTick.ts の pendingPlay / bountyTick.ts の pendingBountyPlay と同型: パネル(React)は
// 各tickのローカル変数を持てないので、**モジュール変数の要求箱**を経由し、tickが引き取る。
// ★この箱は BossMakerPanel からしか書かれない=**通常プレイでは常に null**(毎フレームの追加費用は
//   bool 2つの比較だけ。天使6体の実プレイ挙動は1バイトも変わらない)。
//
// ★掟(v0.25.3563で確立): 技の**遷移コードを複製しない**。各tickの chase 分岐にあった「技を始める」
//   部分は `begin*` の束(各tick内のローカル関数)へ切り出してあり、**実戦の抽選と▸の再生が
//   同じ1本を通る**。条件(距離帯・CD・重みの抽選)は呼び出し側に残る=▸は条件をバイパスして
//   begin* を直接叩ける(部屋は訓練場)。写すと「メーカーでは出るのに実戦で出ない(逆も)」が静かに生まれる。

/** ▸で再生できる技のキー(パネルのボタンと1対1)。 */
export type AngelMoveKey =
  | 'mg-harai' | 'mg-dash' | 'mg-volley' | 'mg-swordrain'
  | 'jb-volley' | 'jb-lantern' | 'jb-consecrate' | 'jb-lance' | 'jb-warp' | 'jb-trinity'
  | 'rf-bone' | 'rf-jump' | 'rf-sweep' | 'rf-roll' | 'rf-flank'
  | 'ur-sweep' | 'ur-downslash' | 'ur-thrust' | 'ur-bolt' | 'ur-firering'
  | 'sr-ringshot' | 'sr-ringspin' | 'sr-sweep' | 'sr-gaze' | 'sr-quadring'
  | 'ac-spike' | 'ac-spear' | 'ac-warp' | 'ac-burst' | 'ac-gaze'
  | 'ph-lightrain' | 'ph-lancefan' | 'ph-wingslash' | 'ph-wingthrust' | 'ph-wingcombo'
  | 'ph-summon' | 'ph-goldring' | 'ph-judgment' | 'ph-cage' | 'ph-meteor' | 'ph-ringtoss'
  | 'ph-dive' | 'ph-feathershot';

/**
 * どのボスがどの技を持つか。**パネルの playables と、再生時の取り違え防止の両方がこれを読む**
 * (1つの出どころ=「ボタンは出ているのに何も起きない」を原理的に作らない)。
 */
export const ANGEL_MOVES_BY_TYPE: Readonly<Record<string, readonly AngelMoveKey[]>> = {
  miguel: ['mg-harai', 'mg-dash', 'mg-volley', 'mg-swordrain'], // mg-swordrain=剣雨十字(HP50%以下)
  jibril: ['jb-volley', 'jb-lantern', 'jb-consecrate', 'jb-lance', 'jb-warp', 'jb-trinity'],
  rafi: ['rf-bone', 'rf-jump', 'rf-sweep', 'rf-roll', 'rf-flank'], // rf-roll=★v0.25.3592 ロール台本 / rf-flank=挟み斬り
  uri: ['ur-sweep', 'ur-downslash', 'ur-thrust', 'ur-bolt', 'ur-firering'], // ur-firering=炎輪(2026-11-30)
  suriel: ['sr-ringshot', 'sr-ringspin', 'sr-sweep', 'sr-gaze', 'sr-quadring'],
  acrasiel: ['ac-spike', 'ac-spear', 'ac-warp', 'ac-burst', 'ac-gaze'],
  // フィル(§10・バッチ2): 技14(実在13・#13は落とされ番号だけ14まで進む。§10-13)。
  phillboss: [
    'ph-lightrain', 'ph-lancefan', 'ph-wingslash', 'ph-wingthrust', 'ph-wingcombo',
    'ph-summon', 'ph-goldring', 'ph-judgment', 'ph-cage', 'ph-meteor', 'ph-ringtoss',
    'ph-dive', 'ph-feathershot',
  ],
};

/**
 * ラフィの抽選結果(RafiMove)→ 技キー。実戦の抽選はこの1本を通る(フィルの `PHILL_MOVE_TO_KEY` と同じ作法)。
 * ★社長報告2026-09-28(天使の攻撃パターン棚卸し)で見つかった取りこぼしの是正: 旧式は三項演算子で
 *   roll を 'rf-jump' へ落としていた(v0.25.3592 でロール台本を足した時にここだけ直し漏れ)=**実戦でロールが1度も出ず、
 *   Phase1の近距離(ロールしか選べない帯)では必ず跳んでいた**。表にして全技の対応をテストで固定する。
 */
export const RAFI_MOVE_TO_KEY: Readonly<Record<RafiMove, AngelMoveKey>> = {
  bone: 'rf-bone', jump: 'rf-jump', sweep: 'rf-sweep', roll: 'rf-roll', flank: 'rf-flank',
};

interface AngelPlayRequest { move: AngelMoveKey; solo: boolean; loop: boolean }
let pendingAngelPlay: AngelPlayRequest | null = null;
/** 単独再生の実行中(=停止中でも tick を進めてよい)。技が終わったら false へ戻る。 */
let angelSoloActive = false;
/** ループ再生中の技(null=1回で止まる)。 */
let angelLoopMove: AngelMoveKey | null = null;

/**
 * 技を1つだけ再生する。solo=停止中でもこの技が終わるまで進めて、終わったらまた止まる。
 * ループ中の技をもう一度押した時は**ループだけを止める**(進行中の技は最後まで再生してから止まる)
 * ——賞金首と同じ扱い。停止中に絵が技の途中で凍りつくのを避けるため。
 */
export const requestAngelMovePlay = (move: AngelMoveKey, opts?: { solo?: boolean; loop?: boolean }): void => {
  if (angelLoopMove === move) { angelLoopMove = null; return; }
  pendingAngelPlay = { move, solo: opts?.solo ?? false, loop: opts?.loop ?? false };
};
/** 停止中でも tick を回す必要があるか(useGameLoop のポーズ判定が読む)。 */
export const angelPlaybackActive = (): boolean => angelSoloActive || pendingAngelPlay !== null;
/** 画面表示用(どの技をループ中か)。verbは天使には無いので常に null。 */
export const getAngelPlayback = (): { verb: string | null; loop: string | null } =>
  ({ verb: null, loop: angelLoopMove });
/**
 * 全部消す(ラン開始時のリセット経路)。★`createAngelBossState()` に副作用として入れてはいけない
 * ——`useRef(createAngelBossState())` の引数は毎レンダー評価されるので、パネルが再描画するたびに
 * 要求箱が空になり「▸を押しても技が1フレームで止まる」になる(idolTick.ts v0.25.2625の実バグ)。
 */
export const clearAngelPlayback = (): void => {
  pendingAngelPlay = null; angelSoloActive = false; angelLoopMove = null;
};

/**
 * 要求箱の引き取り。**始めたら true**(その1フレームは通常の分岐を飛ばす)。
 * 引数の `start` は各tickの begin* 束への入口(=実戦と同じ1本)。
 */
const takeAngelPlay = (
  boss: Enemy, type: string, start: (move: AngelMoveKey) => void,
): boolean => {
  if (pendingAngelPlay === null) return false;
  const req = pendingAngelPlay;
  pendingAngelPlay = null;
  if (!(ANGEL_MOVES_BY_TYPE[type] ?? []).includes(req.move)) {
    clearAngelPlayback(); // 別のボスの技キー(取り違え)。握り潰さず再生状態ごと消す。
    return false;
  }
  void boss;
  angelSoloActive = req.solo;
  angelLoopMove = req.loop ? req.move : null;
  start(req.move);
  return true;
};

/**
 * 単独再生の立ち下がり。**chaseへ戻ったら終わり**(ループONなら次フレームにもう一度)。
 * ディスパッチャが tick の**前後2回**呼ぶ=2重の保険:
 *  - 前(tick冒頭): 気絶/カウンター/割り込みで技が消された時の受け皿。これが無いと
 *    angelSoloActive が立ちっぱなしになり **⏸(停止)が二度と効かなくなる**。
 *  - 後(tick直後): 技がchaseへ戻ったそのフレームで終える=停止中に余分な1フレームだけ歩かない。
 */
const settleAngelPlayback = (bossState: string | undefined): void => {
  if (!angelSoloActive || pendingAngelPlay !== null) return;
  if ((bossState ?? 'chase') !== 'chase') return;
  if (angelLoopMove !== null) pendingAngelPlay = { move: angelLoopMove, solo: true, loop: true };
  else angelSoloActive = false;
};

/** 今の「行ける帯」の文脈(applyPatch のクランプ・挟み斬りの着地点の先読み・ウリの炎の置き場所が同じ1本を読む)。 */
const currentPlayableCtx = (): PlayableAreaCtx => {
  const st0 = useGameStore.getState();
  return {
    farBackdrop: st0.farBackdrop,
    labTheme: st0.stageTheme === 'lab' && !st0.indoorMode,
    corridorMode: st0.corridorMode,
    m0AdvanceLimitX: st0.m0AdvanceLimitX, m0LeftLimitX: st0.m0LeftLimitX,
    corridorRunInActive: st0.corridorRunInActive,
    exStage: st0.corridorMode && isExStageRun(), // §10-20#6: EXだけ広間の横幅拡大を受ける
  };
};

const applyPatch = (id: string, patch: Partial<Enemy>): void => {
  if (Object.keys(patch).length === 0) return;
  // v0.25.2617と同じ理由: **プレイヤーが行けない場所へボスを出さない**(idolTick.tsのクランプと
  // 同じ純関数を同じように通す=「行ける帯」の定義が1本のまま)。6体分のtickが全てここを通るので、
  // 共通ヘルパー1箇所で足りる。
  if (patch.x !== undefined || patch.y !== undefined) {
    const st0 = useGameStore.getState();
    const boss = st0.enemies.find(e => e.id === id);
    if (boss) {
      const ctx = currentPlayableCtx();
      const c = clampRectToPlayableArea(patch.x ?? boss.x, patch.y ?? boss.y, boss.width, boss.height, ctx);
      patch.x = c.x; patch.y = c.y;
      // §10-20-FB1-1(実機FB「フィルの戦場が端っこ過ぎる...ボスも上端は越えない程度に」):
      // フィルだけ、スプライト上端が可視域上端を越えない北限(中心y)を追加で適用。
      // 判定はここ(world/store側の可動クランプ)で完結=pixiSceneには判定を置かない。
      if (boss.type === 'phillboss' && ctx.exStage) {
        const phFit = BOSS_SPRITE_FIT.phillboss;
        const limitCenterY = exPhillNorthCenterLimitY(
          st0.player.y + st0.player.height / 2, st0.viewZoom, boss.width, st0.gameBounds.height,
          phFit.w, phFit.aspect, phFit.cy,
        );
        const curCenterY = patch.y + boss.height / 2;
        if (curCenterY < limitCenterY) patch.y = limitCenterY - boss.height / 2;
      }
    }
  }
  useGameStore.setState(stt => ({ enemies: stt.enemies.map(e => e.id === id ? { ...e, ...patch } : e) }));
};

// ============================================================================================
// --- ミゲル(§6.28-4 バッチM53) --------------------------------------------------------------
// ============================================================================================
/**
 * 剣雨十字の2段目(横払い)の線。1段目(縦払い)の帯 from→to の中点を中心に、画面の水平向き・長さ range。
 * 2本が同じ点で直交する=いつでも「十」に読める(社長指示「ミゲルは当然10と読めるように振って」)。
 */
export const miguelCrossHaraiLine = (
  tateFromX: number, tateFromY: number, tateToX: number, tateToY: number, range: number,
): { fromX: number; fromY: number; toX: number; toY: number } => {
  const cx = (tateFromX + tateToX) / 2, cy = (tateFromY + tateToY) / 2;
  return { fromX: cx - range / 2, fromY: cy, toX: cx + range / 2, toY: cy };
};

export const runMiguelTick = (
  miguel: Enemy, s: AngelBossState, newGameTime: number, deltaTime: number, moveSpeedMult: number,
  sfx: AngelSfx, onPlayerDeath: (x: number, y: number) => void,
): void => {
  const store = useGameStore.getState();
  const player = store.player;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const mcx = miguel.x + miguel.width / 2, mcy = miguel.y + miguel.height / 2;
  const bossMoveDt = deltaTime * moveSpeedMult;
  const mHomeX = miguel.homeX ?? mcx, mHomeY = miguel.homeY ?? mcy;
  const st = miguel.bossState ?? 'chase';
  const patch: Partial<Enemy> = {};

  // 「移動中、たまにゆっくり歩く」(トールのSLOWWALKと同型)。
  if (s.miguelSlow.nextAt === 0) {
    s.miguelSlow.nextAt = newGameTime + MG_T.slowWalk.minGapMs + Math.random() * (MG_T.slowWalk.maxGapMs - MG_T.slowWalk.minGapMs);
  }
  if (st === 'chase' && newGameTime >= s.miguelSlow.nextAt) {
    s.miguelSlow.slowUntil = newGameTime + MG_T.slowWalk.ms;
    s.miguelSlow.nextAt = newGameTime + MG_T.slowWalk.minGapMs + Math.random() * (MG_T.slowWalk.maxGapMs - MG_T.slowWalk.minGapMs);
  }
  const slowWalkActive = newGameTime < s.miguelSlow.slowUntil;
  const meleeDashActive = newGameTime - (miguel.meleeHitAt ?? -Infinity) <= MG_T.meleeDash.ms;
  const orbitSpeedMult = (meleeDashActive ? MG_T.meleeDash.mult : 1) * (slowWalkActive ? MG_T.slowWalk.mult : 1);
  const halfSize = miguel.height / 2;
  const orbitRadius = GATE_ARENA_RADIUS - MIGUEL_ORBIT_MARGIN - halfSize;

  // 旋回運動(固定のhome中心をCCWで回る)。
  const miguelOrbitMove = (): void => {
    const relX = mcx - mHomeX, relY = mcy - mHomeY;
    const curDist = Math.hypot(relX, relY) || 1;
    const curAngle = Math.atan2(relY, relX);
    // ボスのクリ半減(社長指示v0.25.2422)。他の移動語彙は移動の入口で掛けているのに、
    // ミゲルの旋回だけ抜けていた(v0.25.2895)。
    const angularSpeed = (MG_T.orbit.speed * orbitSpeedMult * bossSlowMult(miguel, newGameTime)) / orbitRadius;
    const newAngle = curAngle - angularSpeed * bossMoveDt; // CCW=角度を減らす向き(Y-down)
    const correctedDist = curDist + (orbitRadius - curDist) * Math.min(1, ORBIT_RADIUS_CORRECT * bossMoveDt);
    patch.x = mHomeX + Math.cos(newAngle) * correctedDist - miguel.width / 2;
    patch.y = mHomeY + Math.sin(newAngle) * correctedDist - miguel.height / 2;
  };

  const miguelCounterHit = (hitX: number, hitY: number, ghost?: GhostCounterFire): boolean => {
    // 剣雨十字: 斬りをカウンターされたら2段目は出さない(降り始めた剣の雨はそのまま降らせる)。
    if (miguel.mCrossCombo) patch.mCrossCombo = false;
    if (angelCounterHit(miguel, mcx, hitX, hitY, sfx, ghost)) {
      // 居合一閃(§5-5 の 2): 技は中断するが跳び退かない(主を通り道から外さない)。
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
      return true;
    }
    const lx = mcx - pcx, ly = mcy - pcy;
    const ll = Math.hypot(lx, ly) || 1;
    patch.bossState = 'counter-leap';
    patch.bossStateUntil = newGameTime + AN_C.counterLeapMs;
    patch.aiFromX = mcx; patch.aiFromY = mcy;
    patch.aiTargetX = pcx + (lx / ll) * orbitRadius;
    patch.aiTargetY = pcy + (ly / ll) * orbitRadius;
    return false;
  };

  // BOT_AND_GHOST.md §2.8 G2.5: windup開始点でだけ呼ぶ(毎フレーム評価しない)。
  const miguelHateAim = (): ResolvedHateAim => resolveBossHateAim(miguel, { x: pcx, y: pcy }, store.summons, newGameTime);
  const miguelLockedAim = (): ResolvedHateAim => resolveBossLockedHateAim(miguel, { x: pcx, y: pcy }, store.summons);

  const lockHaraiLine = (): void => {
    const aim = miguelHateAim();
    patch.hateTarget = aim.side;
    const rx = mcx - aim.x, ry = mcy - aim.y;
    const rl = Math.hypot(rx, ry) || 1;
    const tx0 = -ry / rl, ty0 = rx / rl;
    patch.aiFromX = aim.x - tx0 * (MG_T.harai.range / 2);
    patch.aiFromY = aim.y - ty0 * (MG_T.harai.range / 2);
    patch.aiTargetX = aim.x + tx0 * (MG_T.harai.range / 2);
    patch.aiTargetY = aim.y + ty0 * (MG_T.harai.range / 2);
  };

  // --- 技の開始(begin*)。実戦の抽選(下のchase分岐)と ボスメーカーの▸個別再生が**同じ1本**を通る ---
  const beginMiguelDash = (): void => {
    patch.bossState = 'mdash-windup';
    patch.bossStateUntil = newGameTime + MG_T.dash.windup;
    patch.aiFromX = mcx; patch.aiFromY = mcy;
    // 終点=狙い対象の位置。溜め開始でロック(掟W4)。BOT_AND_GHOST.md §2.8 G2.5。
    const dashAim = miguelHateAim();
    patch.aiTargetX = dashAim.x; patch.aiTargetY = dashAim.y; patch.hateTarget = dashAim.side;
  };
  const beginMiguelHarai = (): void => {
    patch.mCrossCombo = false;
    patch.bossState = 'harai-windup';
    patch.bossStateUntil = newGameTime + MG_T.harai.windup;
    lockHaraiLine();
  };
  const beginMiguelVolley = (): void => {
    const volleyAim = miguelHateAim();
    patch.bossState = 'volley-windup';
    patch.bossStateUntil = newGameTime + MG_T.volley.windup;
    patch.hateTarget = volleyAim.side;
  };
  /** 縦払いの溜めを始める(狙いは溜め開始のプレイヤーでロック=掟W4)。払い→縦払い/剣雨十字の1段目が共有する1本。 */
  const beginMiguelTateWindup = (): void => {
    patch.bossState = 'tate-windup';
    patch.bossStateUntil = newGameTime + MG_T.harai.windup;
    const tateAim = miguelHateAim();
    patch.aiFromX = tateAim.x;
    patch.aiFromY = tateAim.y - MG_T.harai.range / 2;
    patch.aiTargetX = tateAim.x;
    patch.aiTargetY = tateAim.y + MG_T.harai.range / 2;
    patch.hateTarget = tateAim.side;
  };
  /**
   * 剣雨十字(miguelScript.ts): ①7本の剣の雨の予約(紫・カウンター不可・剣ごとに別の時刻)
   * ②十文字の1段目=縦払いの溜め。2段目(横払い)は縦払いが振り切った所で始める(mCrossCombo)。
   */
  const beginMiguelSwordRain = (): void => {
    // 落とす範囲=今プレイヤーを閉じ込めている拘束サークル(本編のゲート2は home 中心・GATE_ARENA_RADIUS と同じ)。
    // 練習/デバッグの出現経路はサークルの中心・半径が違うので、在ればそれを読む(無ければ home と GATE_ARENA_RADIUS)。
    const ae = store.activeEvent;
    const arena = ae && ae.kind !== 'rescue' && ae.confinesPlayer !== false
      ? { x: ae.x, y: ae.y, r: ae.radius } : { x: mHomeX, y: mHomeY, r: GATE_ARENA_RADIUS };
    // 予約は store の配列へ**追加で積む**(ボスメーカーで連打しても、溜め途中の紫を消さない)。威力は予約の時点で焼く。
    const dmg = Math.max(1, Math.round(miguel.damage * MG_T.swordrain.damageMult));
    const planned: MiguelSwordRainLive[] = planMiguelSwordRain(newGameTime, { x: arena.x, y: arena.y }, arena.r, { x: pcx, y: pcy })
      .map(sw => ({ ...sw, id: miguelSwordRainSeq++, enemyId: miguel.id, damage: dmg }));
    const allRain = [...useGameStore.getState().miguelSwordRain, ...planned];
    useGameStore.setState({ miguelSwordRain: allRain });
    patch.mSwordRainThreats = swordRainThreatsFor(allRain, miguel.id);
    sfx.swordRise();
    patch.mSwordRainReadyAt = newGameTime + MIGUEL_SWORDRAIN_CD_MS * freshCritCdMult(miguel.id, newGameTime);
    patch.mCrossCombo = true;
    beginMiguelTateWindup();
  };
  /** 選ばれた技を始める(予告SEは全技共通=旧実装のとおり分岐の手前で1回)。 */
  const startMiguelMove = (k: AngelMoveKey): void => {
    sfx.alert();
    markNewMove(patch, k === 'mg-swordrain', newGameTime);
    if (k !== 'mg-swordrain') patch.mCrossCombo = false;
    if (k === 'mg-dash') beginMiguelDash();
    else if (k === 'mg-harai') beginMiguelHarai();
    else if (k === 'mg-swordrain') beginMiguelSwordRain();
    else beginMiguelVolley();
  };

  const miguelFullStun = miguel.bossFullStunUntil !== undefined && newGameTime < miguel.bossFullStunUntil;
  let mGhostFire: GhostCounterFire | null = null;
  if (miguelFullStun) {
    patch.bossState = 'chase';
    patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  } else if ((mGhostFire = takeGhostAngelCounter(miguel)) !== null) {
    // v0.25.2480: 守護霊カウンター成立。効果はプレイヤー成立と同一(counter-leapまでmiguelCounterHitが設定)。
    miguelCounterHit(mcx, mcy, mGhostFire);
  } else if (takeAngelPlay(miguel, 'miguel', startMiguelMove)) {
    // ボスメーカー ▸: 条件(距離帯/CD/抽選)をバイパスして技を1つ始める(部屋は訓練場)。
    // 通常プレイでは要求箱が常に null なのでここへは来ない。
  } else if (st === 'chase') {
    miguelOrbitMove();
    if (newGameTime >= (miguel.bossNextActionAt ?? 0)) {
      const dist = Math.hypot(pcx - mcx, pcy - mcy);
      const dashReady = newGameTime >= (miguel.mDashReadyAt ?? 0);
      const rainReady = miguelSwordRainReady(miguel.health, miguel.maxHealth, newGameTime, miguel.mSwordRainReadyAt);
      const scripted = chooseScriptMove(miguel, 'miguel', 2, () => pickMiguelMoveWithRain(dist, dashReady, rainReady, Math.random,
        newMoveHistoryFor(miguel, patch, miguel.maxHealth > 0 && miguel.health <= miguel.maxHealth * MIGUEL_SWORDRAIN_HP_FRAC, newGameTime)));
      const move = scripted.move;
      patch.bossScriptQueue = scripted.remaining;
      if (!move) { applyPatch(miguel.id, patch); return; }
      startMiguelMove(move === 'dash' ? 'mg-dash' : move === 'harai' ? 'mg-harai' : move === 'swordrain' ? 'mg-swordrain' : 'mg-volley');
    }
  } else if (st === 'volley-windup') {
    const { overlap, counterActive } = bodyOverlapNow(miguel);
    if (overlap && counterActive) {
      miguelCounterHit(mcx, mcy);
    } else if (newGameTime >= (miguel.bossStateUntil ?? 0)) {
      patch.bossState = 'volley';
      patch.bossStateUntil = newGameTime + AN_C.burst.shots * AN_C.burst.gapMs;
      s.miguelVolley.nextShotAt = newGameTime; s.miguelVolley.shots = 0;
    }
  } else if (st === 'harai-windup' || st === 'tate-windup') {
    // 溜め: カウンター可能。溜め終了で実行へ。
    // ★踏み込み(社長指示v0.25.3524): 溜めの**最後の180ms**で1回だけ計画を立て、以後は時計から
    // 位置を引く。判定(aiFrom/aiTarget)はロック済みで**1ミリも動かさない**——動くのは本体だけ。
    const lungeMove = st === 'harai-windup' ? 'harai' : 'tate';
    if (!isSwordLungeLive(miguel.bossLunge, lungeMove, newGameTime)
      && (miguel.bossStateUntil ?? newGameTime) - newGameTime <= AN_C.lungeLeadMs) {
      const lfx = miguel.aiFromX ?? mcx, lfy = miguel.aiFromY ?? mcy;
      const ltx = miguel.aiTargetX ?? mcx, lty = miguel.aiTargetY ?? mcy;
      const planned = planSwordLunge(
        lungeMove, mcx, mcy, (lfx + ltx) / 2, (lfy + lty) / 2,
        MG_T.lunge.standoffPx, MG_T.lunge.maxPx,
        newGameTime, AN_C.lungeLeadMs + MG_T.harai.active,
      );
      if (planned !== null) patch.bossLunge = planned;
    }
    const liveLunge = patch.bossLunge ?? miguel.bossLunge;
    if (isSwordLungeLive(liveLunge, lungeMove, newGameTime)) {
      const lc = swordLungeCenterAt(liveLunge, newGameTime);
      patch.x = lc.x - miguel.width / 2; patch.y = lc.y - miguel.height / 2;
    }
    const { overlap, counterActive } = bodyOverlapNow(miguel);
    // research/AI_HUMANIZE.md B2 ★未決#14(社長裁定2026-09-02=(a)): 州満了=帯(実行で使うのと同じ
    // aiFrom/aiTarget×MG_T.harai.halfWidth。tate-windupも同じtuning=向きが縦か横かの違いだけ)。
    // 図形は episodeShape.ts へ1本化(記録側・再生側が同じ関数=数値の複製なし)。
    const habitBand: CounterReachShape | null = episodeShapeFor('miguel', st, miguel);
    if (overlap && counterActive) {
      // ★検収是正(§1-0例外・中6): 溜め中カウンター成立による州中断もコマを確定する
      // (T=州の満了予定時刻のまま。天使系はここが無いと成立コマが構造的に1件も録れない)。
      settleEpisode({
        gameTime: miguel.bossStateUntil ?? newGameTime, enemyType: 'miguel', state: st,
        bcx: mcx, bcy: mcy, pcx, pcy,
        aiFromX: miguel.aiFromX, aiFromY: miguel.aiFromY, aiTargetX: miguel.aiTargetX, aiTargetY: miguel.aiTargetY,
        bossRect: { x: miguel.x, y: miguel.y, width: miguel.width, height: miguel.height },
        liveShape: habitBand ?? undefined,
        playerHealth: player.health, playerMaxHealth: player.maxHealth,
        lastDamagedAtGame: player.lastDamagedAtGame,
      });
      miguelCounterHit(mcx, mcy);
    } else if (newGameTime >= (miguel.bossStateUntil ?? 0)) {
      settleEpisode({
        gameTime: newGameTime, enemyType: 'miguel', state: st,
        bcx: mcx, bcy: mcy, pcx, pcy,
        aiFromX: miguel.aiFromX, aiFromY: miguel.aiFromY, aiTargetX: miguel.aiTargetX, aiTargetY: miguel.aiTargetY,
        bossRect: { x: miguel.x, y: miguel.y, width: miguel.width, height: miguel.height },
        liveShape: habitBand ?? undefined,
        playerHealth: player.health, playerMaxHealth: player.maxHealth,
        lastDamagedAtGame: player.lastDamagedAtGame,
      });
      patch.bossState = st === 'harai-windup' ? 'harai' : 'tate';
      patch.bossStateUntil = newGameTime + MG_T.harai.active;
      sfx.sweep();
    }
  } else if (st === 'harai' || st === 'tate') {
    // ★踏み込みの続き(v0.25.3524): 溜めの終盤で始めた1本の動きを、振り切りまで同じ計画で出し切る
    // (状態が変わっても時計は繋がっているので、境目で速度が飛ばない=慣性が途切れない)。
    if (isSwordLungeLive(miguel.bossLunge, st, newGameTime)) {
      const lc = swordLungeCenterAt(miguel.bossLunge, newGameTime);
      patch.x = lc.x - miguel.width / 2; patch.y = lc.y - miguel.height / 2;
    }
    // 実行: ロック済みライン上のみ判定(点-線分距離のカプセル)。
    const fx0 = miguel.aiFromX ?? mcx, fy0 = miguel.aiFromY ?? mcy;
    const tx0 = miguel.aiTargetX ?? mcx, ty0 = miguel.aiTargetY ?? mcy;
    const pr = Math.max(player.width, player.height) / 2;
    let countered = false;
    if (distToBandRect({ x: pcx, y: pcy }, { x: fx0, y: fy0 }, { x: tx0, y: ty0 }, MG_T.harai.halfWidth) <= pr
      && !shieldGuardsPlayerLine(mcx, mcy, 'miguel')) { // research/SHIELD_BLOCK.md §1-1: 払い/縦の起点=ミゲルの中心の影なら盾が防ぐ(カウンター判定より前)
      const cp = useGameStore.getState().player;
      if (isCounterActive(cp, Date.now())) {
        miguelCounterHit((fx0 + tx0) / 2, (fy0 + ty0) / 2);
        countered = true;
        // v0.25.3128(案A): 技を中断=カウンター1回につき1成立に揃える。
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
      } else {
        const died = useGameStore.getState().damagePlayer(miguel.damage, `${enemyDeathLabel(miguel.type)}の${st === 'harai' ? '払い' : '縦払い'}`, pcx, pcy, undefined, undefined, st === 'harai' ? 'miguel-harai' : 'miguel-tate', undefined, miguel.id); // G4a計測タグ(記録専用) / 末尾=被弾反撃の相手
        sfx.slashHit(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
        if (died) onPlayerDeath(pcx, pcy);
      }
    }
    // ★写し修正(2026-08-27裁定「はい」): 守護霊も**同じ帯**で判定時置換(プレイヤー優先=!countered)。
    if (!countered) {
      const gb = ghostAllyBodyFor(miguel.id);
      if (gb && distToBandRect({ x: gb.x, y: gb.y }, { x: fx0, y: fy0 }, { x: tx0, y: ty0 }, MG_T.harai.halfWidth) <= gb.r
        && fireGhostStrikeCounter(miguel, gb.x, gb.y, sfx)) {
        countered = true;
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
        if (miguel.mCrossCombo) patch.mCrossCombo = false; // 剣雨十字: 守護霊が止めた時も2段目を出さない
      }
    }
    // research/MUTANT_HERO.md §4-2: 同じ形で守護霊と英雄にも当てる(プレイヤーの判定は不変・プレイヤーの被弾/カウンターに関係なく毎回)。
    hitOthers(countered, { kind: 'capsule', fx: fx0, fy: fy0, tx: tx0, ty: ty0, hw: MG_T.harai.halfWidth }, miguel.damage, miguel.id, st === 'harai' ? 'miguel-harai' : 'miguel-tate');
    if (!countered && newGameTime >= (miguel.bossStateUntil ?? 0)) {
      if (st === 'harai' && miguel.mCrossCombo) {
        // 剣雨十字の締め(縦→横の2段目が振り切った)。横払いの硬直で締める。
        patch.mCrossCombo = false;
        patch.bossState = 'harai-recover';
        patch.bossStateUntil = newGameTime + choreographyRecoverMs(MG_T.harai.tateRecover, (miguel.bossScriptQueue?.length ?? 0) > 0);
      } else if (st === 'tate' && miguel.mCrossCombo) {
        // 剣雨十字の2段目=横払いの溜め。社長指示「ミゲルは当然10と読めるように振って」:
        // 向きは画面の水平に固定し、中心は1段目(縦払い)の帯の中心(=ロック済みの aiFrom/aiTarget の中点)に置く
        // → 2本が同じ点で直交して、ミゲルの位置に関係なく必ず「十」に読める。長さ・半幅は払いの値のまま。
        sfx.alert();
        patch.bossState = 'harai-windup';
        patch.bossStateUntil = newGameTime + MG_T.harai.windup;
        const cross = miguelCrossHaraiLine(fx0, fy0, tx0, ty0, MG_T.harai.range);
        patch.aiFromX = cross.fromX; patch.aiFromY = cross.fromY;
        patch.aiTargetX = cross.toX; patch.aiTargetY = cross.toY;
      } else if (st === 'harai') {
        sfx.alert();
        // 縦払いも同じ狙いロック(掟W4)。BOT_AND_GHOST.md §2.8 G2.5。
        beginMiguelTateWindup();
      } else {
        patch.bossState = 'tate-recover';
        patch.bossStateUntil = newGameTime + choreographyRecoverMs(MG_T.harai.tateRecover, (miguel.bossScriptQueue?.length ?? 0) > 0);
      }
    }
  } else if (st === 'tate-recover' || st === 'harai-recover') { // harai-recover=剣雨十字の締め
    const { overlap, counterActive } = bodyOverlapNow(miguel);
    if (overlap && counterActive) {
      miguelCounterHit(mcx, mcy);
    } else if (newGameTime >= (miguel.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, miguel);
    }
  } else if (st === 'volley') {
    miguelOrbitMove();
    if (s.miguelVolley.shots < AN_C.burst.shots && newGameTime >= s.miguelVolley.nextShotAt) {
      const aim = miguelLockedAim();
      useGameStore.getState().addProjectile(createEnemyProjectile(miguel, player, aim.x, aim.y));
      sfx.shot(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
      s.miguelVolley.shots += 1;
      s.miguelVolley.nextShotAt = newGameTime + AN_C.burst.gapMs;
    }
    if (newGameTime >= (miguel.bossStateUntil ?? 0)) {
      patch.bossState = 'volley-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(MG_T.volley.recover, (miguel.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'volley-recover') {
    const { overlap, counterActive } = bodyOverlapNow(miguel);
    if (overlap && counterActive) {
      miguelCounterHit(mcx, mcy);
    } else if (newGameTime >= (miguel.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, miguel);
    }
  } else if (st === 'mdash-windup') {
    const { overlap, counterActive } = bodyOverlapNow(miguel);
    if (overlap && counterActive) {
      miguelCounterHit(mcx, mcy);
    } else if (newGameTime >= (miguel.bossStateUntil ?? 0)) {
      patch.bossState = 'mdash-move';
      patch.bossStateUntil = newGameTime + MG_T.dash.moveMs + MG_T.dash.strikeMs;
      patch.aiStartedAt = newGameTime;
      sfx.dashSlash(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
    }
  } else if (st === 'mdash-move') {
    const fx0 = miguel.aiFromX ?? mcx, fy0 = miguel.aiFromY ?? mcy;
    const tx0 = miguel.aiTargetX ?? mcx, ty0 = miguel.aiTargetY ?? mcy;
    // ★v0.25.3195(社長報告「突進、カウンターしても素通りなので攻撃くらっちゃう事故が多い」+
    // 指示「カウンターでノックバック+中断位置戻し」): カウンター成立時の共通処理。
    // ①技を中断 ②**来た方向へ弾き返す**(プレイヤー中心から突進方向の逆へ MIGUEL_DASH_COUNTER_PUSHBACK_PX)
    // =体を素通りして背後から斬る、を物理的に不可能にする。位置はアリーナ内へクランプ。
    const dashCountered = (hx: number, hy: number): void => {
      if (miguelCounterHit(hx, hy)) { patch.mDashReadyAt = newGameTime + MG_T.dash.cdMs * freshCritCdMult(miguel.id, newGameTime); return; } // 居合一閃: 弾き返さない(§5-5 の 2)
      let bdx = tx0 - fx0, bdy = ty0 - fy0;
      const bl = Math.hypot(bdx, bdy) || 1; bdx /= bl; bdy /= bl;
      let px2 = pcx - bdx * AN_C.dashCounterPushbackPx;
      let py2 = pcy - bdy * AN_C.dashCounterPushbackPx;
      const rel = Math.hypot(px2 - mHomeX, py2 - mHomeY);
      const maxRm = GATE_ARENA_RADIUS - MIGUEL_ORBIT_MARGIN - miguel.height / 2;
      if (rel > maxRm) { px2 = mHomeX + ((px2 - mHomeX) / rel) * maxRm; py2 = mHomeY + ((py2 - mHomeY) / rel) * maxRm; }
      patch.x = px2 - miguel.width / 2; patch.y = py2 - miguel.height / 2;
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
      patch.mDashReadyAt = newGameTime + MG_T.dash.cdMs * freshCritCdMult(miguel.id, newGameTime);
    };
    // ★突進の通過中もカウンターを取れる(旧: 到達時の斬り抜けカプセルでしか判定せず、
    // 体が重なった瞬間に構えていても「素通り」していた)。
    {
      const { overlap, counterActive } = bodyOverlapNow(miguel);
      if (overlap && counterActive) {
        dashCountered(mcx, mcy);
        applyPatch(miguel.id, patch);
        return;
      }
    }
    const elapsed = newGameTime - (miguel.aiStartedAt ?? newGameTime);
    const moveT = Math.max(0, Math.min(1, elapsed / MG_T.dash.moveMs));
    const nx = fx0 + (tx0 - fx0) * moveT, ny = fy0 + (ty0 - fy0) * moveT;
    patch.x = nx - miguel.width / 2;
    patch.y = ny - miguel.height / 2;
    let countered = false;
    if (elapsed >= MG_T.dash.moveMs) {
      // 到達=斬り抜け1回(既存の払いカプセルを長さ190で流用・設計書指定どおり)。
      let dirx = tx0 - fx0, diry = ty0 - fy0;
      const dl = Math.hypot(dirx, diry) || 1; dirx /= dl; diry /= dl;
      const sx = nx, sy = ny, ex = nx + dirx * MG_T.harai.range, ey = ny + diry * MG_T.harai.range;
      const pr = Math.max(player.width, player.height) / 2;
      if (distToBandRect({ x: pcx, y: pcy }, { x: sx, y: sy }, { x: ex, y: ey }, MG_T.harai.halfWidth) <= pr
        && !shieldGuardsPlayerLine(sx, sy, 'miguel')) { // research/SHIELD_BLOCK.md §1-1: 斬り抜けの起点=ミゲルの中心(sx,sy)の影なら盾が防ぐ
        const cp = useGameStore.getState().player;
        if (isCounterActive(cp, Date.now())) {
          dashCountered((sx + ex) / 2, (sy + ey) / 2);
          countered = true;
        } else {
          const died = useGameStore.getState().damagePlayer(miguel.damage, `${enemyDeathLabel(miguel.type)}の踏み込み`, pcx, pcy, undefined, undefined, 'miguel-mdash', undefined, miguel.id); // G4a計測タグ(記録専用) / 末尾=被弾反撃の相手
          if (died) onPlayerDeath(pcx, pcy);
        }
      }
      // ★写し修正(2026-08-27裁定「はい」): 斬り抜けカプセルを守護霊でも同じ幾何で判定時置換
      // (プレイヤー優先=!countered。中断はプレイヤーのdashCounteredではなくchase復帰の共通形)。
      if (!countered) {
        const gb = ghostAllyBodyFor(miguel.id);
        if (gb && distToBandRect({ x: gb.x, y: gb.y }, { x: sx, y: sy }, { x: ex, y: ey }, MG_T.harai.halfWidth) <= gb.r
          && fireGhostStrikeCounter(miguel, gb.x, gb.y, sfx)) {
          countered = true;
          patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
        }
      }
      // research/MUTANT_HERO.md §4-2: 同じ形で守護霊と英雄にも当てる(プレイヤーの判定は不変・プレイヤーの被弾/カウンターに関係なく毎回)。
      hitOthers(countered, { kind: 'capsule', fx: sx, fy: sy, tx: ex, ty: ey, hw: MG_T.harai.halfWidth }, miguel.damage, miguel.id, 'miguel-mdash');
    }
    if (!countered && newGameTime >= (miguel.bossStateUntil ?? 0)) {
      patch.bossState = 'mdash-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(MG_T.dash.recover, (miguel.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'mdash-recover') {
    const { overlap, counterActive } = bodyOverlapNow(miguel);
    if (overlap && counterActive) {
      miguelCounterHit(mcx, mcy);
      patch.mDashReadyAt = newGameTime + MG_T.dash.cdMs * freshCritCdMult(miguel.id, newGameTime);
    } else if (newGameTime >= (miguel.bossStateUntil ?? 0)) {
      patch.mDashReadyAt = newGameTime + MG_T.dash.cdMs * freshCritCdMult(miguel.id, newGameTime);
      patch.bossState = 'chase';
      patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, miguel);
    }
  } else if (st === 'counter-leap') {
    const fx0 = miguel.aiFromX ?? mcx, fy0 = miguel.aiFromY ?? mcy;
    const tx0 = miguel.aiTargetX ?? mcx, ty0 = miguel.aiTargetY ?? mcy;
    const t = Math.max(0, Math.min(1, 1 - ((miguel.bossStateUntil ?? newGameTime) - newGameTime) / AN_C.counterLeapMs));
    patch.x = (fx0 + (tx0 - fx0) * t) - miguel.width / 2;
    patch.y = (fy0 + (ty0 - fy0) * t) - miguel.height / 2;
    if (newGameTime >= (miguel.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
    }
  } else {
    patch.bossState = 'chase';
    patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
  }

  applyPatch(miguel.id, patch);
};

// --- ミゲル(旧・?miguelscript=0 専用フォールバック=変更前の実装をそのまま保持) -----------------
export const runMiguelTickLegacy = (
  miguel: Enemy, s: AngelBossState, newGameTime: number, deltaTime: number, moveSpeedMult: number,
  sfx: AngelSfx, onPlayerDeath: (x: number, y: number) => void,
): void => {
  const store = useGameStore.getState();
  const player = store.player;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const mcx = miguel.x + miguel.width / 2, mcy = miguel.y + miguel.height / 2;
  const bossMoveDt = deltaTime * moveSpeedMult;
  const mHomeX = miguel.homeX ?? mcx, mHomeY = miguel.homeY ?? mcy;
  const st = miguel.bossState ?? 'chase';
  const patch: Partial<Enemy> = {};

  if (s.miguelSlow.nextAt === 0) {
    s.miguelSlow.nextAt = newGameTime + MG_T.slowWalk.minGapMs + Math.random() * (MG_T.slowWalk.maxGapMs - MG_T.slowWalk.minGapMs);
  }
  if (st === 'chase' && newGameTime >= s.miguelSlow.nextAt) {
    s.miguelSlow.slowUntil = newGameTime + MG_T.slowWalk.ms;
    s.miguelSlow.nextAt = newGameTime + MG_T.slowWalk.minGapMs + Math.random() * (MG_T.slowWalk.maxGapMs - MG_T.slowWalk.minGapMs);
  }
  const slowWalkActive = newGameTime < s.miguelSlow.slowUntil;
  const meleeDashActive = newGameTime - (miguel.meleeHitAt ?? -Infinity) <= MG_T.meleeDash.ms;
  const orbitSpeedMult = (meleeDashActive ? MG_T.meleeDash.mult : 1) * (slowWalkActive ? MG_T.slowWalk.mult : 1);
  const halfSize = miguel.height / 2;
  const orbitRadius = GATE_ARENA_RADIUS - MIGUEL_ORBIT_MARGIN - halfSize;

  const miguelOrbitMove = (): void => {
    const relX = mcx - mHomeX, relY = mcy - mHomeY;
    const curDist = Math.hypot(relX, relY) || 1;
    const curAngle = Math.atan2(relY, relX);
    // ボスのクリ半減(社長指示v0.25.2422)。他の移動語彙は移動の入口で掛けているのに、
    // ミゲルの旋回だけ抜けていた(v0.25.2895)。
    const angularSpeed = (MG_T.orbit.speed * orbitSpeedMult * bossSlowMult(miguel, newGameTime)) / orbitRadius;
    const newAngle = curAngle - angularSpeed * bossMoveDt;
    const correctedDist = curDist + (orbitRadius - curDist) * Math.min(1, ORBIT_RADIUS_CORRECT * bossMoveDt);
    patch.x = mHomeX + Math.cos(newAngle) * correctedDist - miguel.width / 2;
    patch.y = mHomeY + Math.sin(newAngle) * correctedDist - miguel.height / 2;
  };

  const miguelCounterHit = (hitX: number, hitY: number, ghost?: GhostCounterFire): boolean => {
    if (angelCounterHit(miguel, mcx, hitX, hitY, sfx, ghost)) {
      // 居合一閃(§5-5 の 2): 技は中断するが跳び退かない(主を通り道から外さない)。
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
      return true;
    }
    const lx = mcx - pcx, ly = mcy - pcy;
    const ll = Math.hypot(lx, ly) || 1;
    patch.bossState = 'counter-leap';
    patch.bossStateUntil = newGameTime + AN_C.counterLeapMs;
    patch.aiFromX = mcx; patch.aiFromY = mcy;
    patch.aiTargetX = pcx + (lx / ll) * orbitRadius;
    patch.aiTargetY = pcy + (ly / ll) * orbitRadius;
    return false;
  };

  const miguelFullStun = miguel.bossFullStunUntil !== undefined && newGameTime < miguel.bossFullStunUntil;
  let mGhostFire: GhostCounterFire | null = null;
  if (miguelFullStun) {
    patch.bossState = 'chase';
    patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  } else if ((mGhostFire = takeGhostAngelCounter(miguel)) !== null) {
    // v0.25.2480: 守護霊カウンター成立(旧実装フォールバックでも同作法)。
    miguelCounterHit(mcx, mcy, mGhostFire);
  } else if (st === 'chase') {
    miguelOrbitMove();
    if (newGameTime >= (miguel.bossNextActionAt ?? 0)) {
      const canHarai = Math.hypot(pcx - mcx, pcy - mcy) <= HARAI_TRIGGER_DIST;
      if (!canHarai || Math.random() < MIGUEL_VOLLEY_CHANCE_LEGACY) {
        patch.bossState = 'volley';
        patch.bossStateUntil = newGameTime + AN_C.burst.shots * AN_C.burst.gapMs;
        s.miguelVolley.nextShotAt = newGameTime; s.miguelVolley.shots = 0;
      } else {
        patch.bossState = 'harai-windup';
        patch.bossStateUntil = newGameTime + MG_T.harai.windup;
        const rx = mcx - pcx, ry = mcy - pcy;
        const rl = Math.hypot(rx, ry) || 1;
        const tx0 = -ry / rl, ty0 = rx / rl;
        patch.aiFromX = pcx - tx0 * (MG_T.harai.range / 2);
        patch.aiFromY = pcy - ty0 * (MG_T.harai.range / 2);
        patch.aiTargetX = pcx + tx0 * (MG_T.harai.range / 2);
        patch.aiTargetY = pcy + ty0 * (MG_T.harai.range / 2);
      }
    }
  } else if (st === 'harai-windup' || st === 'tate-windup') {
    const { overlap, counterActive } = bodyOverlapNow(miguel);
    if (overlap && counterActive) {
      miguelCounterHit(mcx, mcy);
    } else if (newGameTime >= (miguel.bossStateUntil ?? 0)) {
      patch.bossState = st === 'harai-windup' ? 'harai' : 'tate';
      patch.bossStateUntil = newGameTime + MG_T.harai.active;
      sfx.sweep();
    }
  } else if (st === 'harai' || st === 'tate') {
    const fx0 = miguel.aiFromX ?? mcx, fy0 = miguel.aiFromY ?? mcy;
    const tx0 = miguel.aiTargetX ?? mcx, ty0 = miguel.aiTargetY ?? mcy;
    let lux = tx0 - fx0, luy = ty0 - fy0;
    const lul = Math.hypot(lux, luy) || 1; lux /= lul; luy /= lul;
    const lineLen = Math.hypot(tx0 - fx0, ty0 - fy0);
    const tproj = Math.max(0, Math.min(lineLen, (pcx - fx0) * lux + (pcy - fy0) * luy));
    const cxp = fx0 + lux * tproj, cyp = fy0 + luy * tproj;
    const pr = Math.max(player.width, player.height) / 2;
    let countered = false;
    if (Math.hypot(pcx - cxp, pcy - cyp) <= MG_T.harai.halfWidth + pr
      && !shieldGuardsPlayerLine(mcx, mcy, 'miguel')) { // research/SHIELD_BLOCK.md §1-1: ミゲルの中心の影なら盾が防ぐ
      const cp = useGameStore.getState().player;
      if (isCounterActive(cp, Date.now())) {
        miguelCounterHit(cxp, cyp);
        countered = true;
        // v0.25.3128(案A): 技を中断=カウンター1回につき1成立に揃える。
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
      } else {
        const died = useGameStore.getState().damagePlayer(miguel.damage, `${enemyDeathLabel(miguel.type)}の${st === 'harai' ? '払い' : '縦払い'}`, cxp, cyp, undefined, undefined, st === 'harai' ? 'miguel-harai' : 'miguel-tate', undefined, miguel.id); // G4a計測タグ(記録専用) / 末尾=被弾反撃の相手
        if (died) onPlayerDeath(pcx, pcy);
      }
    }
    // ★写し修正(2026-08-27裁定「はい」): 守護霊も同じライン投影で判定時置換(プレイヤー優先)。
    if (!countered) {
      const gb = ghostAllyBodyFor(miguel.id);
      if (gb) {
        const gproj = Math.max(0, Math.min(lineLen, (gb.x - fx0) * lux + (gb.y - fy0) * luy));
        const gcxp = fx0 + lux * gproj, gcyp = fy0 + luy * gproj;
        if (Math.hypot(gb.x - gcxp, gb.y - gcyp) <= MG_T.harai.halfWidth + gb.r
          && fireGhostStrikeCounter(miguel, gcxp, gcyp, sfx)) {
          countered = true;
          patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
        }
      }
    }
    // research/MUTANT_HERO.md §4-2: 同じ形で守護霊と英雄にも当てる(プレイヤーの判定は不変・プレイヤーの被弾/カウンターに関係なく毎回)。
    hitOthers(countered, { kind: 'test', hits: (hx, hy, hr) => distToSegment({ x: hx, y: hy }, { x: fx0, y: fy0 }, { x: tx0, y: ty0 }) <= MG_T.harai.halfWidth + hr, fx: fx0, fy: fy0 }, miguel.damage, miguel.id, st === 'harai' ? 'miguel-harai' : 'miguel-tate');
    if (!countered && newGameTime >= (miguel.bossStateUntil ?? 0)) {
      if (st === 'harai') {
        patch.bossState = 'tate-windup';
        patch.bossStateUntil = newGameTime + MG_T.harai.windup;
        patch.aiFromX = pcx;
        patch.aiFromY = pcy - MG_T.harai.range / 2;
        patch.aiTargetX = pcx;
        patch.aiTargetY = pcy + MG_T.harai.range / 2;
      } else {
        patch.bossState = 'chase';
        patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
      }
    }
  } else if (st === 'volley') {
    miguelOrbitMove();
    if (s.miguelVolley.shots < AN_C.burst.shots && newGameTime >= s.miguelVolley.nextShotAt) {
      useGameStore.getState().addProjectile(createEnemyProjectile(miguel, player));
      sfx.shot(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
      s.miguelVolley.shots += 1;
      s.miguelVolley.nextShotAt = newGameTime + AN_C.burst.gapMs;
    }
    if (newGameTime >= (miguel.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
    }
  } else if (st === 'counter-leap') {
    const fx0 = miguel.aiFromX ?? mcx, fy0 = miguel.aiFromY ?? mcy;
    const tx0 = miguel.aiTargetX ?? mcx, ty0 = miguel.aiTargetY ?? mcy;
    const t = Math.max(0, Math.min(1, 1 - ((miguel.bossStateUntil ?? newGameTime) - newGameTime) / AN_C.counterLeapMs));
    patch.x = (fx0 + (tx0 - fx0) * t) - miguel.width / 2;
    patch.y = (fy0 + (ty0 - fy0) * t) - miguel.height / 2;
    if (newGameTime >= (miguel.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
    }
  } else {
    patch.bossState = 'chase';
    patch.bossNextActionAt = nextActionDelay(newGameTime, miguel);
  }

  applyPatch(miguel.id, patch);
};

// ============================================================================================
// --- ジブリル(§6.28-6 バッチM55) ------------------------------------------------------------
// ============================================================================================
export const runJibrilTick = (
  jibril: Enemy, s: AngelBossState, newGameTime: number, deltaTime: number, moveSpeedMult: number,
  sfx: AngelSfx,
): void => {
  const store = useGameStore.getState();
  const player = store.player;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const jcx = jibril.x + jibril.width / 2, jcy = jibril.y + jibril.height / 2;
  const bossMoveDt = deltaTime * moveSpeedMult;
  const jHomeX = jibril.homeX ?? jcx, jHomeY = jibril.homeY ?? jcy;
  const maxR = GATE_ARENA_RADIUS - MIGUEL_ORBIT_MARGIN - jibril.height / 2;
  const st = jibril.bossState ?? 'chase';
  const patch: Partial<Enemy> = {};
  const jr = s.jibril;
  const jibrilHateAim = (): ResolvedHateAim => resolveBossHateAim(jibril, { x: pcx, y: pcy }, store.summons, newGameTime);
  const jibrilLockedAim = (): ResolvedHateAim => resolveBossLockedHateAim(jibril, { x: pcx, y: pcy }, store.summons);

  if (jibril.lastHit && jibril.lastHit !== jr.lastHitSeen) {
    jr.hits += 1;
    jr.lastHitSeen = jibril.lastHit;
  }
  const retreatMove = (): void => {
    const ax = jcx - pcx, ay = jcy - pcy;
    const al = Math.hypot(ax, ay) || 1;
    // ボスのクリ半減(社長指示v0.25.2422)。他の移動語彙は移動の入口で掛けているのに、
    // ジブリルの後退だけ抜けていた(v0.25.2895)。
    const spd = JB_T.retreat.speed * (jr.hits >= JB_T.retreat.hitsFaster ? JB_T.retreat.fastMult : 1) * bossSlowMult(jibril, newGameTime);
    let nx = jcx + (ax / al) * spd * bossMoveDt;
    let ny = jcy + (ay / al) * spd * bossMoveDt;
    const rx = nx - jHomeX, ry = ny - jHomeY;
    const rl = Math.hypot(rx, ry);
    if (rl > maxR) { nx = jHomeX + (rx / rl) * maxR; ny = jHomeY + (ry / rl) * maxR; }
    patch.x = nx - jibril.width / 2;
    patch.y = ny - jibril.height / 2;
  };
  const jibrilCounterHit = (hx: number, hy: number, ghost?: GhostCounterFire): boolean => angelCounterHit(jibril, jcx, hx, hy, sfx, ghost);

  // --- 技の開始(begin*)。実戦の抽選(下のchase分岐/縁ハメ潰しの転移)と ボスメーカーの▸個別再生が
  //     **同じ1本**を通る(遷移を複製しない・BOSS_MAKER.md §6-1)。 -----------------------------
  // 連射の型(狙撃/近距離)は「直前の技」で決まるので、chase側が決めた値をここへ渡す
  // (▸から直接始めた時は距離だけで決める=実戦の既定と同じ関数を通る)。
  let volleyModeNext: 'snipe' | 'close' | null = null;
  const beginJibrilConsecrate = (): void => {
    patch.bossState = 'consecrate-windup';
    patch.bossStateUntil = newGameTime + JB_T.consecrate.windup;
  };
  const beginJibrilLantern = (): void => {
    const aim = jibrilHateAim();
    patch.bossState = 'lantern-windup';
    patch.bossStateUntil = newGameTime + JB_T.lantern.windup;
    patch.hateTarget = aim.side;
  };
  const beginJibrilLance = (): void => {
    // v0.25.3199(社長指示・仕様変更): ランタンが本体からサークルの端へ飛び、その間に赤ラインを
    // 引いていく(旋回制限つき追従=ミーミル追尾レーザーと同じ「追尾型テレグラフ」)。
    // v0.25.3204(社長指示): 1秒置きに3本。1本目はここで即射出、以降はlance-windup内で追加射出。
    const aim = jibrilHateAim();
    jr.lanceStartAt = newGameTime;
    jr.lanceLaunched = 1;
    const dir0 = Math.atan2(aim.y - jcy, aim.x - jcx);
    patch.lanceLanterns = [{
      x: jcx, y: jcy,
      dir: dir0,
      bornAt: newGameTime,
      estFireAt: estimateLanceFireAt(jcx, jcy, dir0, jHomeX, jHomeY, newGameTime), // ★v0.25.3588
    }];
    patch.hateTarget = aim.side;
    patch.bossState = 'lance-windup';
    patch.bossStateUntil = newGameTime + JB_T.lance.windupCapMs; // 安全上限(通常は各自縁到着で発射)
  };
  /**
   * 三位の槍(社長指示2026-11-30「三体に分身(2体絵だけの偽物、90%不透明)三角形に配置され、対角線へ同時にランスを1本ずつ」
   * +「分身時は一瞬消えてランダム出現」)。溜めの頭で一瞬消え、居ない間を置いて、プレイヤーを囲む正三角形の3頂点に
   * 本体1+偽物2が同時に現れる。3体は頂点から中心(=消え始めのヘイト対象の位置・ふだんはプレイヤー)を通る向きへランタンを放ち、
   * 縁に着いた瞬間に3本同時にレーザー(既存のランスの絵・幅・威力)。偽物は jibrilTrinity の中だけの絵。
   * 赤い線は**消え始めた瞬間から**3本とも出す(出る前から「どこから来るか」が読める=掟②)・消え切り=撃つ瞬間(掟③)。
   */
  const beginJibrilTrinity = (): void => {
    const st0 = useGameStore.getState();
    // 中心=今のヘイト対象(ふだんはプレイヤー・守護霊/軍人/英雄を狙っている時はそちら)。他の技と同じ狙いの口(品質監査 #5)。
    const aim = jibrilHateAim();
    const center = { x: aim.x, y: aim.y };
    // 可視域=今の描画の画面(カメラ×ズーム)。カメラはプレイヤーの真ん中とは限らない(アリーナで寄せる)ので実物を読む。
    const view = renderedViewRect(st0.camera.x, st0.camera.y, st0.gameBounds.width, st0.gameBounds.height, st0.viewZoom || 1);
    const ctx: PlayableAreaCtx = {
      farBackdrop: st0.farBackdrop,
      labTheme: st0.stageTheme === 'lab' && !st0.indoorMode,
      corridorMode: st0.corridorMode,
      m0AdvanceLimitX: st0.m0AdvanceLimitX, m0LeftLimitX: st0.m0LeftLimitX,
      corridorRunInActive: st0.corridorRunInActive,
      exStage: st0.corridorMode && isExStageRun(),
    };
    // 本体を置ける点か: アリーナ(後退と同じ maxR)・行ける帯(clampRectToPlayableArea が動かさない)・可視域(絵の半分の余白)。
    const fits = (p: { x: number; y: number }): boolean => {
      if (Math.hypot(p.x - jHomeX, p.y - jHomeY) > maxR) return false;
      const c = clampRectToPlayableArea(p.x - jibril.width / 2, p.y - jibril.height / 2, jibril.width, jibril.height, ctx);
      if (Math.abs(c.x - (p.x - jibril.width / 2)) > 0.5 || Math.abs(c.y - (p.y - jibril.height / 2)) > 0.5) return false;
      // 狙った相手の真下(手前)には立たない: 絵は足元から上へ伸びるので、真下の頂点に立つと相手を丸ごと隠す(撮った画で確認)。
      if (p.y > center.y && Math.abs(p.x - center.x) < jibril.width * 1.2) return false;
      // 横の余白は箱の1.2倍=体の中心と足元が画面に入れば十分(端の偽物の翼は少し切れてよい・設計チャット判断)。
      // 1.8倍ではスマホ縦(幅約405px)で半径が約104pxまで縮み、3体がプレイヤーを覆った(撮った画で確認)。
      const mx = jibril.width * 1.2, myTop = jibril.height * 1.6, myBot = jibril.height * 2;
      return p.x >= view.left + mx && p.x <= view.right - mx && p.y >= Math.max(view.top, view.horizonY) + myTop && p.y <= view.bottom - myBot;
    };
    const plan = planTrinityTriangle(center, JB_T.trinity.radius, pickTrinityRotation(), fits);
    // どう回しても縮めても収まらない時(狭い通路など)は、頂点ごとにアリーナ→行ける帯へ押し込む(applyPatch と同じ純関数)。
    // 押し込んだ先が中心に寄り過ぎたら、中心から最低 TRINITY_MIN_CENTER_PX 離す(頂点と中心が重なると線の向きが決まらない・相手に重なる)。
    const clampVert = (x0: number, y0: number): { x: number; y: number } => {
      let x = x0, y = y0;
      const rx = x - jHomeX, ry = y - jHomeY, rl = Math.hypot(rx, ry);
      if (rl > maxR) { x = jHomeX + (rx / rl) * maxR; y = jHomeY + (ry / rl) * maxR; }
      const c = clampRectToPlayableArea(x - jibril.width / 2, y - jibril.height / 2, jibril.width, jibril.height, ctx);
      return { x: c.x + jibril.width / 2, y: c.y + jibril.height / 2 };
    };
    const verts = plan.fitted ? plan.verts : plan.verts.map((v, i) => {
      const a = clampVert(v.x, v.y);
      const dx = a.x - center.x, dy = a.y - center.y, dl = Math.hypot(dx, dy);
      if (dl >= TRINITY_MIN_CENTER_PX) return a;
      // 向きは元の頂点の向き(押し込みで潰れていれば三角形の角度)へ、中心から最低距離ぶん出す。
      const ang = dl > 1e-3 ? Math.atan2(dy, dx) : plan.rotation + (i * Math.PI * 2) / 3;
      return clampVert(center.x + Math.cos(ang) * TRINITY_MIN_CENTER_PX, center.y + Math.sin(ang) * TRINITY_MIN_CENTER_PX);
    });
    const ends = verts.map(v => trinityLanceEnd(v, center, { x: jHomeX, y: jHomeY }, GATE_ARENA_RADIUS));
    const flight = trinityFlightMs(verts.map((v, i) => Math.hypot(ends[i].x - v.x, ends[i].y - v.y)), JB_T.lance.lanternSpeed, JB_T.lance.minWindup);
    const times = planTrinityTimes(newGameTime, JB_T.trinity, flight);
    patch.jibrilTrinity = {
      ...times, cx: center.x, cy: center.y, fromX: jcx, fromY: jcy,
      verts, ends, bodyIdx: pickTrinityBodyIndex(),
    };
    patch.lanceLanterns = [];
    patch.jTrinityReadyAt = newGameTime + JB_T.trinity.cdMs * freshCritCdMult(jibril.id, newGameTime);
    patch.hateTarget = aim.side;
    patch.bossState = 'trinity-windup';
    patch.bossStateUntil = times.fireAt;
    // 当たらない旗(wraithPhased)は溜めの中で「絵の濃さが0.5を切った時〜現れて0.5を超えた時」だけ立てる(trinityPhasedWindow)。
    // 消える瞬間の光(転移と同じ金の輪+ランタンの色の光)。
    st0.spawnRing(jcx, jcy, 8, 70, 'rgba(255,207,92,0.85)', 3, 300);
    st0.spawnFlash('rgba(255,214,140,0.12)', 140);
  };
  const beginJibrilVolley = (): void => {
    const aim = jibrilHateAim();
    jr.volleyMode = volleyModeNext ?? jibrilVolleyMode(Math.hypot(pcx - jcx, pcy - jcy));
    patch.bossState = 'volley-windup';
    patch.bossStateUntil = newGameTime + JB_T.volley.windup;
    patch.hateTarget = aim.side;
  };
  const beginJibrilWarp = (): void => {
    patch.bossState = 'warp-windup';
    patch.bossStateUntil = newGameTime + JB_T.warp.windup;
    jr.lastWarpHits = jr.hits;
    jr.edgeSince = undefined;
  };
  /** 選ばれた技を始める(予告SEは全技共通=旧実装のとおり分岐の手前で1回)。 */
  const startJibrilMove = (k: AngelMoveKey): void => {
    sfx.alert();
    markNewMove(patch, k === 'jb-trinity', newGameTime);
    if (k === 'jb-consecrate') beginJibrilConsecrate();
    else if (k === 'jb-lantern') beginJibrilLantern();
    else if (k === 'jb-lance') beginJibrilLance();
    else if (k === 'jb-warp') beginJibrilWarp();
    else if (k === 'jb-trinity') beginJibrilTrinity();
    else beginJibrilVolley();
  };

  const healthFrac = jibril.maxHealth > 0 ? jibril.health / jibril.maxHealth : 1;
  const phase = phaseForHealth(healthFrac, [JIBRIL_PHASE_HP_THRESHOLD]) as 1 | 2;
  patch.bossPhase = phase;
  patch.bossPhaseFlashUntil = phaseJustChanged(jibril.bossPhase, phase) ? newGameTime + ANGEL_PHASE_FLASH_MS : jibril.bossPhaseFlashUntil;

  // §6.28-6 #5追補: アリーナ縁に3秒張り付いたら強制転移(縁ハメ潰し)。
  //
  // ==== v0.25.2609(ボス動き横断監査・バッチ0) 永久ワープの是正 ================================
  // 実測(ヘッドレス180秒×3ペルソナ): **ワープ58回に対し攻撃はわずか1回**。ワープ状態の滞在28.0%。
  // 原因は「縁ハメ潰しの安全弁を、ジブリル自身の中立移動が踏み続けていた」こと:
  //   ① 中立(chase)の retreatMove() は**常にプレイヤーから離れる**うえ、位置は maxR へ厳密に
  //      クランプされる ⇒ 開幕数秒で縁へ到達したあと**構造的に二度と縁から離れられない**。
  //   ② よって edgeStuckMs は延々と積み上がり、3秒ごとに強制転移が発火。
  //   ③ しかも強制転移は「今何をしていても」割り込むため、**溜め中/連射中の技が毎回キャンセル**され、
  //      次の行動ゲート(2200〜4200ms=平均3200ms)は転移周期(3100ms)より長いので、
  //      技を選ぶ前に次の転移が来る。=「ほぼワープしかしない・追いかけ回すだけ」の正体。
  // 修理(社長承認の (a)+(b)。(c)=中立移動そのものの作り直しは横展開バッチへ):
  //   (a) 縁の滞在は**中立(chase)に居る間だけ**数える。技の実行中は数えない
  //       (=技を出している間は「ハメられている」状態ではない)。
  //   (b) 強制転移は**中立(chase)からのみ**発火する。進行中の技は必ず完走させる。
  // これで安全弁は本来の役目(プレイヤーが縁へ押し込んで殴り続ける状況の打破)だけに戻る。
  const distFromHome = Math.hypot(jcx - jHomeX, jcy - jHomeY);
  const atEdge = st === 'chase' && distFromHome >= maxR - 2; // (a)
  if (atEdge) { if (jr.edgeSince === undefined) jr.edgeSince = newGameTime; } else { jr.edgeSince = undefined; }
  const edgeStuckMs = atEdge && jr.edgeSince !== undefined ? newGameTime - jr.edgeSince : 0;
  const warpTriggered = (jr.hits - jr.lastWarpHits >= JB_T.warp.hits) || edgeStuckMs >= JIBRIL_EDGE_STICK_MS;

  const jibrilFull = jibril.bossFullStunUntil !== undefined && newGameTime < jibril.bossFullStunUntil;
  let jGhostFire: GhostCounterFire | null = null;
  if (jibrilFull) {
    patch.bossState = 'chase';
    patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  } else if (warpTriggered && st === 'chase') {
    // (b) 中立からのみ発火(旧: st !== 'warp-*' =実質どの状態からでも割り込んでいた)。
    // 被弾10回による転移(JIBRIL_HITS_WARP)も同じ扱い=技を完走してから転移する。
    startJibrilMove('jb-warp');
  } else if ((jGhostFire = takeGhostAngelCounter(jibril)) !== null) {
    // v0.25.2480: 守護霊カウンター成立(転移割り込みより後=プレイヤー時と同じ優先順)。
    // 'warp-recover'はプレイヤー不可の州のためtakeGhostAngelCounterが除外済み。
    jibrilCounterHit(jcx, jcy, jGhostFire);
    patch.bossState = 'chase';
    patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
  } else if (takeAngelPlay(jibril, 'jibril', startJibrilMove)) {
    // ボスメーカー ▸(通常プレイでは要求箱が常に null なのでここへは来ない)。
  } else if (st === 'warp-windup') {
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
      const dx = jHomeX - pcx, dy = jHomeY - pcy;
      const dl = Math.hypot(dx, dy) || 1;
      const wx = jHomeX + (dx / dl) * maxR, wy = jHomeY + (dy / dl) * maxR;
      // ★v0.25.4441(クリエイティブ監査#8): 転移に**金の魔法陣**を入れたので、旧の**紫**リング/
      // フラッシュをそのまま残すと「紫リング+紫フラッシュ+金の陣」が同時に出る。**金へ揃える。**
      useGameStore.getState().spawnRing(jcx, jcy, 8, 60, 'rgba(255,207,92,0.8)', 3, 300);
      patch.x = wx - jibril.width / 2; patch.y = wy - jibril.height / 2;
      useGameStore.getState().spawnRing(wx, wy, 8, 70, 'rgba(255,207,92,0.9)', 3, 340);
      useGameStore.getState().spawnFlash('rgba(120,86,20,0.18)', 240);
      patch.bossState = 'warp-recover';
      patch.bossStateUntil = newGameTime + JB_T.warp.recover;
    }
  } else if (st === 'warp-recover') {
    if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    }
  } else if (st === 'chase') {
    retreatMove();
    if (newGameTime >= (jibril.bossNextActionAt ?? 0)) {
      const dist = Math.hypot(pcx - jcx, pcy - jcy);
      const consecrateReady = phase === 2 && newGameTime >= (jibril.jConsecrateReadyAt ?? 0);
      const previousMove = (jibril.bossScriptQueue?.length ?? 0) > 0 ? jr.lastScriptMove : undefined;
      const trinityReady = newGameTime >= (jibril.jTrinityReadyAt ?? 0);
      const scripted = chooseScriptMove(jibril, 'jibril', phase, () => pickJibrilMove(phase, dist, consecrateReady, Math.random, trinityReady,
        newMoveHistoryFor(jibril, patch, true, newGameTime)));
      const move = scripted.move;
      patch.bossScriptQueue = scripted.remaining;
      if (!move) { applyPatch(jibril.id, patch); return; }
      jr.lastScriptMove = move;
      // 灯籠で足場を縛った後は遠距離狙撃、聖別で接近を強いた後は近距離連射へつなぐ。
      volleyModeNext = previousMove === 'lantern' ? 'snipe' : previousMove === 'consecrate' ? 'close' : jibrilVolleyMode(dist);
      startJibrilMove(
        move === 'consecrate' ? 'jb-consecrate'
          : move === 'lantern' ? 'jb-lantern'
            : move === 'lance' ? 'jb-lance' : move === 'trinity' ? 'jb-trinity' : 'jb-volley',
      );
    }
  } else if (st === 'volley-windup') {
    // 予備動作は静止(掟W2)。実行(volley)自体は現行どおり後退しながら撃つ(6.28-6「現行不変」)。
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
      // v0.25.3218で一本化→v0.25.3220(社長訂正「逆だった。弾足が遅い方」): 残すのは旧・近接射側=
      // **0.5秒間隔・通常弾速**。距離・連携によるclose/snipeの分岐は廃止のまま(台本は1本)。
      jr.shots = 0; jr.nextShotAt = newGameTime;
      patch.bossState = 'volley';
      patch.bossStateUntil = newGameTime + JB_T.volley.shots * AN_C.burst.gapMs + 200;
    }
  } else if (st === 'volley') {
    // v0.25.3131(案A・ランタンと同じ穴): 連射中も体当たりカウンターで**撃つのを止められる**。
    // ランタンだけ直すと「同じ形の技なのに片方だけ止まる」になるので、ジブリルの2技を同時に直す
    // (CLAUDE.md「同じ動作を持つ全員に付ける」)。**既に飛んだ弾は残る**(打ち返しは弾側の役目)。
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else {
      retreatMove();
      // v0.25.3220(社長訂正): 一本化の残す側は「弾足が遅い方」=0.5秒間隔・通常弾速(×2速は廃止)。
      const gap = AN_C.burst.gapMs;
      if (jr.shots < JB_T.volley.shots && newGameTime >= jr.nextShotAt) {
        // v0.25.3197(社長指示): 奇数発目(1/3/5)=狙い弾、偶数発目(2/4)=全方位リング8発。
        if (jr.shots % 2 === 0) {
          const aim = jibrilLockedAim();
          useGameStore.getState().addProjectile(createEnemyProjectile(jibril, player, aim.x, aim.y));
          sfx.shot(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
        } else {
          for (let k = 0; k < JB_T.volley.omniBullets; k++) {
            const ang = (Math.PI * 2 * k) / JB_T.volley.omniBullets;
            useGameStore.getState().addProjectile(
              createEnemyProjectile(jibril, player, jcx + Math.cos(ang) * 100, jcy + Math.sin(ang) * 100));
          }
          sfx.shot(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用・1斉射につき1回)
        }
        jr.shots += 1;
        jr.nextShotAt = newGameTime + gap;
      }
      if (jr.shots >= JB_T.volley.shots && newGameTime >= (jibril.bossStateUntil ?? 0)) {
        patch.bossState = 'volley-recover';
        patch.bossStateUntil = newGameTime + choreographyRecoverMs(JB_T.volley.recover, (jibril.bossScriptQueue?.length ?? 0) > 0);
      }
    }
  } else if (st === 'volley-recover') {
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, jibril);
    }
  } else if (st === 'lance-windup') {
    // v0.25.3199: ランタン飛行。溜め中は体当たりカウンターでも中断できる(他の州と同じ作法)。
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.lanceLanterns = []; // 中断=未発射のランタンごと消す(予告だけ残さない)
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else {
      // v0.25.3204: 3本を1秒間隔で射出し、各ランタンが独立に追従・独立に発射する。
      // 各機: 旋回制限つきでプレイヤーへ追従しながら直進→アリーナ円の縁で頭打ち(縁上を滑って
      // 追従継続)→縁に居て射出からJIBRIL_LANCE_MIN_WINDUP_MSを過ぎたら発射(安全上限で全弾発射)。
      const elapsed = newGameTime - jr.lanceStartAt;
      const capHit = newGameTime >= (jibril.bossStateUntil ?? 0);
      let lanterns = (jibril.lanceLanterns ?? []).map(L => ({ ...L }));
      // 追加射出(1秒置き・計3本)。1本目はbegin側で射出済み(jr.lanceLaunched=1)。
      const shouldHave = Math.min(JB_T.lance.count, 1 + Math.floor(elapsed / JB_T.lance.intervalMs));
      while (jr.lanceLaunched < shouldHave) {
        const aim = jibrilLockedAim(); // 狙いは射出時点のヘイト対象の現在地
        const dirN = Math.atan2(aim.y - jcy, aim.x - jcx);
        lanterns.push({
          x: jcx, y: jcy, dir: dirN, bornAt: newGameTime,
          estFireAt: estimateLanceFireAt(jcx, jcy, dirN, jHomeX, jHomeY, newGameTime), // ★v0.25.3588
        });
        jr.lanceLaunched += 1;
        sfx.alert();
      }
      const next: typeof lanterns = [];
      for (const L of lanterns) {
        if (L.firedUntil !== undefined) {
          // 発射済み: ビーム表示が終わったら回収。
          if (newGameTime < L.firedUntil) next.push(L);
          continue;
        }
        const desired = Math.atan2(pcy - L.y, pcx - L.x);
        let dAng = desired - L.dir;
        while (dAng > Math.PI) dAng -= Math.PI * 2;
        while (dAng < -Math.PI) dAng += Math.PI * 2;
        const maxTurn = JB_T.lance.turnRate * deltaTime;
        L.dir += Math.max(-maxTurn, Math.min(maxTurn, dAng));
        let nx = L.x + Math.cos(L.dir) * JB_T.lance.lanternSpeed * deltaTime;
        let ny = L.y + Math.sin(L.dir) * JB_T.lance.lanternSpeed * deltaTime;
        const rdx = nx - jHomeX, rdy = ny - jHomeY;
        const rd = Math.hypot(rdx, rdy);
        const atRim = rd >= GATE_ARENA_RADIUS;
        if (atRim) { nx = jHomeX + (rdx / rd) * GATE_ARENA_RADIUS; ny = jHomeY + (rdy / rd) * GATE_ARENA_RADIUS; }
        L.x = nx; L.y = ny;
        if ((atRim && newGameTime - L.bornAt >= JB_T.lance.minWindup) || capHit) {
          // 発射: 実体=起爆カプセル(本体↔ランタンの間を挟むレーザー)。**ブラストパリィがそのままカウンター**。
          useGameStore.setState(state => ({
            pumpkinBlasts: [...state.pumpkinBlasts, {
              x: (jcx + nx) / 2, y: (jcy + ny) / 2, radius: JB_T.lance.halfWidth,
              damage: jibril.damage, enemyId: jibril.id,
              capsule: { fx: jcx, fy: jcy, tx: nx, ty: ny, halfWidth: JB_T.lance.halfWidth },
              beam: true, // research/SHIELD_BLOCK.md §2: 槍はレーザー扱い=味方の盾が壁(共通路が帯の終点を盾の所で切る)
            }],
          }));
          L.firedUntil = newGameTime + JB_T.lance.beamMs;
        }
        next.push(L);
      }
      lanterns = next;
      patch.lanceLanterns = lanterns;
      // 全弾(3本)射出済みで場に残りが無くなったら硬直へ。
      if (jr.lanceLaunched >= JB_T.lance.count && lanterns.length === 0) {
        patch.bossState = 'lance-recover';
        patch.bossStateUntil = newGameTime + choreographyRecoverMs(JB_T.lance.recover, (jibril.bossScriptQueue?.length ?? 0) > 0);
      }
    }
  } else if (st === 'trinity-windup') {
    const tr = jibril.jibrilTrinity;
    if (!tr) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else if (newGameTime < tr.appearAt) {
      // 消える途中〜居ない間: 絵の濃さが0.5を切ったら当たらなくなる(カウンターも取れない)。
      const win = trinityPhasedWindow(tr, JB_T.trinity);
      const ph = newGameTime >= win.from;
      if (ph !== !!jibril.wraithPhased) patch.wraithPhased = ph;
    } else {
      // 現れる途中は、絵の濃さが0.5を超えるまで当たらないまま(見えないのに当たる、を作らない)。
      const win = trinityPhasedWindow(tr, JB_T.trinity);
      const ph = newGameTime < win.to;
      if (ph !== !!jibril.wraithPhased) patch.wraithPhased = ph;
      if (!tr.placed) {
        // 現れた瞬間: 本体を自分の頂点へ置き、3頂点に同時に出現の光。
        const bv = tr.verts[tr.bodyIdx] ?? { x: jcx, y: jcy };
        patch.x = bv.x - jibril.width / 2; patch.y = bv.y - jibril.height / 2;
        patch.jibrilTrinity = { ...tr, placed: true };
        for (const v of tr.verts) useGameStore.getState().spawnRing(v.x, v.y, 8, 80, 'rgba(255,207,92,0.9)', 3, 340);
        useGameStore.getState().spawnFlash('rgba(255,214,140,0.16)', 220);
      }
      const bodyX = tr.placed ? jcx : (tr.verts[tr.bodyIdx]?.x ?? jcx);
      const bodyY = tr.placed ? jcy : (tr.verts[tr.bodyIdx]?.y ?? jcy);
      // ★体当たりで止める口(bodyOverlapNow)は、カウンター憲法で「体当たり技の最中」にしか成立しない=この州では成立しない。
      //   既存のランス(lance-windup)と同じ形に揃えて置いてあるだけ。**実際に止められるのは、撃った帯を弾いた時**
      //   (combatTick の爆風パリィ→bossMoveCutPending→追跡へ戻る→settleJibrilTrinity で偽物も消える)。
      const { overlap, counterActive } = tr.placed && !ph ? bodyOverlapNow(jibril) : { overlap: false, counterActive: false };
      if (overlap && counterActive) {
        jibrilCounterHit(bodyX, bodyY);
        patch.bossState = 'chase';
        patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
      } else if (newGameTime >= tr.fireAt) {
        // 3本同時に撃つ。持ち主は全部本体(偽物が投げた分の弾きも本体の体勢へ届く)。技のキーは既存のランス(E6)。
        useGameStore.setState(state => ({
          pumpkinBlasts: [...state.pumpkinBlasts, ...tr.verts.map((v, i) => {
            const e = tr.ends[i];
            return {
              x: (v.x + e.x) / 2, y: (v.y + e.y) / 2, radius: JB_T.lance.halfWidth,
              damage: jibril.damage, enemyId: jibril.id, postureKey: 'jibril-lance',
              capsule: { fx: v.x, fy: v.y, tx: e.x, ty: e.y, halfWidth: JB_T.lance.halfWidth },
              origin: { x: v.x, y: v.y },
              beam: true as const, // 既存のランスと同じくレーザー扱い(味方の盾が壁になる)
            };
          })],
        }));
        sfx.beam();
        // 交わる瞬間(派手さの絵・判定なし): 交点に白い輪・画面の光・揺れ(クリエイティブ監査 #12)。
        {
          const fxs = useGameStore.getState();
          fxs.spawnRing(tr.cx, tr.cy, 10, 120, 'rgba(255,245,235,0.95)', 4, 300, true);
          fxs.spawnBurst(tr.cx, tr.cy, '#fff1e6', 14);
          fxs.spawnFlash('rgba(255,225,220,0.15)', 150);
          fxs.triggerShake(150, 4);
        }
        const firedUntil = newGameTime + JB_T.lance.beamMs;
        patch.jibrilTrinity = { ...(patch.jibrilTrinity ?? tr), firedUntil, fadeOutAt: firedUntil };
        patch.bossState = 'trinity-recover';
        patch.bossStateUntil = newGameTime + choreographyRecoverMs(JB_T.lance.recover, (jibril.bossScriptQueue?.length ?? 0) > 0);
      }
    }
  } else if (st === 'trinity-recover') {
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, jibril);
    }
  } else if (st === 'lance-recover') {
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, jibril);
    }
  } else if (st === 'lantern-windup') {
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
      patch.bossState = 'lantern';
      patch.bossStateUntil = newGameTime + JB_T.lantern.ms;
      jr.nextFireAt = newGameTime;
    }
  } else if (st === 'lantern') {
    // ★v0.25.3131(社長報告「ジブリルのランタン攻撃、カウンターできない気がするけど?」→ 案A採択):
    // **設置中(5秒)も体当たりカウンターを効かせ、成立したら設置を中断する**。
    // 旧: 溜め(700ms)と硬直(750ms)にしかカウンター判定が無く、しかもどちらも体当たり=
    // 後退しながら戦う遠距離ボスに密着している必要があった=**実質カウンター不能**だった。
    // ジブリルの技は危険が**別エンティティ**(火/弾)なので、本体に殴りに行く以外の掛かりどころが無い。
    // ⇒「リスクを負って接近すれば止められる」を成立させる。**既に置かれた火は残る**
    //   (別エンティティ=各自の寿命で消える)。止まるのは**これ以降の設置**。
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else {
      // §6.28-6「その後5000msの設置中も静止【変更: 現状は後退しながら】」= retreatMoveを呼ばない。
      if (newGameTime >= jr.nextFireAt) {
        const aim = jibrilLockedAim();
        const ghost = aim.side === 'ghost'
          ? store.summons.find(su => su.kind === 'ghost-ally' && su.ghostBossId === jibril.id)
          : undefined;
        // 火の設置先=相手の足元。3択(research/ESCORT_TARGETED.md §5): 守護霊=その足元 / 進軍NPC=軍人の足元(escort.footY) / プレイヤー=足元。
        const dogU = aim.side === 'dog' ? store.summons.find(su => su.kind === 'hero-dog' && su.expiresAt === undefined) : undefined; // 英雄の犬=その足元
        const fpx = aim.x, fpy = ghost ? ghost.y + ghost.height : dogU ? dogU.y + dogU.height : aim.hero ? aim.hero.footY : aim.escort ? aim.escort.footY : player.y + player.height; // 英雄=その足元
        useGameStore.getState().spawnBossFire(fpx, fpy, newGameTime, newGameTime + JB_T.fire.telegraphMs, newGameTime + JB_T.fire.telegraphMs + JB_T.fire.lifeMs);
        jr.nextFireAt = newGameTime + JB_T.lantern.fireGapMs;
      }
      if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
        patch.bossState = 'lantern-recover';
        patch.bossStateUntil = newGameTime + choreographyRecoverMs(JB_T.lantern.recover, (jibril.bossScriptQueue?.length ?? 0) > 0);
      }
    }
  } else if (st === 'lantern-recover') {
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, jibril);
    }
  } else if (st === 'consecrate-windup') {
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
      // 自分を中心とした半径160pxのリング上に火6個。隙間1箇所(=7分割の1つを空ける・設置の瞬間に確定=掟W4)。
      const gapAngle = Math.random() * Math.PI * 2;
      for (let i = 1; i <= JB_T.consecrate.fireCount; i++) {
        const ang = gapAngle + (Math.PI * 2 / (JB_T.consecrate.fireCount + 1)) * i;
        const fx = jcx + Math.cos(ang) * JB_T.consecrate.ringRadius, fy = jcy + Math.sin(ang) * JB_T.consecrate.ringRadius;
        useGameStore.getState().spawnBossFire(fx, fy, newGameTime, newGameTime + JB_T.fire.telegraphMs, newGameTime + JB_T.fire.telegraphMs + JB_T.fire.lifeMs);
      }
      patch.jConsecrateReadyAt = newGameTime + JB_T.consecrate.cdMs * freshCritCdMult(jibril.id, newGameTime);
      patch.bossState = 'consecrate-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(JB_T.consecrate.recover, (jibril.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'consecrate-recover') {
    const { overlap, counterActive } = bodyOverlapNow(jibril);
    if (overlap && counterActive) {
      jibrilCounterHit(jcx, jcy);
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    } else if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, jibril);
    }
  } else {
    patch.bossState = 'chase';
    patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  }

  settleJibrilTrinity(jibril, patch, newGameTime);
  applyPatch(jibril.id, patch);
};

/**
 * 三位の槍の後始末(技の州を出た時は、理由を問わず=崩れ/カウンター/中断/硬直明け、ここを通る)。
 * ①居ない旗を下ろす ②偽物を消し始める(fadeOutAt) ③消え切ったら記録ごと消す。
 * 技の州の中(trinity-*)では何もしない。カウンターの中断(bossMoveCutPending)はこの tick を回さずに追跡へ戻すが、
 * 次のフレームにここを通るので同じく片付く。
 */
export const settleJibrilTrinity = (jibril: Enemy, patch: Partial<Enemy>, newGameTime: number): void => {
  const finalSt = patch.bossState ?? jibril.bossState ?? 'chase';
  const tr = patch.jibrilTrinity ?? jibril.jibrilTrinity;
  if (finalSt === 'trinity-windup' || finalSt === 'trinity-recover') return;
  if (jibril.wraithPhased) patch.wraithPhased = false;
  if (!tr) return;
  if (tr.fadeOutAt === undefined) {
    patch.jibrilTrinity = { ...tr, fadeOutAt: newGameTime };
    // 途中で止められた: 赤い線は描画側が州で消す。止めた瞬間に偽物の居た所へ光を残す(派手さの絵)。
    for (let i = 0; i < tr.verts.length; i++) {
      if (i === tr.bodyIdx || newGameTime < tr.appearAt) continue;
      useGameStore.getState().spawnRing(tr.verts[i].x, tr.verts[i].y, 6, 60, 'rgba(255,207,92,0.75)', 3, 260);
    }
    return;
  }
  if (newGameTime >= tr.fadeOutAt + Math.max(JB_T.trinity.cloneFadeMs, JB_T.trinity.appearMs)) patch.jibrilTrinity = undefined;
};

// --- ジブリル(旧・?jibrilscript=0 専用フォールバック=変更前の実装をそのまま保持) ----------------
export const runJibrilTickLegacy = (
  jibril: Enemy, s: AngelBossState, newGameTime: number, deltaTime: number, moveSpeedMult: number,
  sfx: AngelSfx,
): void => {
  const store = useGameStore.getState();
  const player = store.player;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const jcx = jibril.x + jibril.width / 2, jcy = jibril.y + jibril.height / 2;
  const bossMoveDt = deltaTime * moveSpeedMult;
  const jHomeX = jibril.homeX ?? jcx, jHomeY = jibril.homeY ?? jcy;
  const maxR = GATE_ARENA_RADIUS - MIGUEL_ORBIT_MARGIN - jibril.height / 2;
  const st = jibril.bossState ?? 'chase';
  const patch: Partial<Enemy> = {};
  const jr = s.jibril;
  void sfx; // ジブリルは現状専用SEなし(将来のランタンSE等の置き場)

  if (jibril.lastHit && jibril.lastHit !== jr.lastHitSeen) {
    jr.hits += 1;
    jr.lastHitSeen = jibril.lastHit;
  }
  const retreatMove = (): void => {
    const ax = jcx - pcx, ay = jcy - pcy;
    const al = Math.hypot(ax, ay) || 1;
    // ボスのクリ半減(社長指示v0.25.2422)。他の移動語彙は移動の入口で掛けているのに、
    // ジブリルの後退だけ抜けていた(v0.25.2895)。
    const spd = JB_T.retreat.speed * (jr.hits >= JB_T.retreat.hitsFaster ? JB_T.retreat.fastMult : 1) * bossSlowMult(jibril, newGameTime);
    let nx = jcx + (ax / al) * spd * bossMoveDt;
    let ny = jcy + (ay / al) * spd * bossMoveDt;
    const rx = nx - jHomeX, ry = ny - jHomeY;
    const rl = Math.hypot(rx, ry);
    if (rl > maxR) { nx = jHomeX + (rx / rl) * maxR; ny = jHomeY + (ry / rl) * maxR; }
    patch.x = nx - jibril.width / 2;
    patch.y = ny - jibril.height / 2;
  };

  const jibrilFull = jibril.bossFullStunUntil !== undefined && newGameTime < jibril.bossFullStunUntil;
  if (jr.hits - jr.lastWarpHits >= JB_T.warp.hits) {
    jr.lastWarpHits = jr.hits;
    const dx = jHomeX - pcx, dy = jHomeY - pcy;
    const dl = Math.hypot(dx, dy) || 1;
    const wx = jHomeX + (dx / dl) * maxR, wy = jHomeY + (dy / dl) * maxR;
    // ★v0.25.4441(クリエイティブ監査#8): 転移に**金の魔法陣**を入れたので、旧の**紫**リング/
      // フラッシュをそのまま残すと「紫リング+紫フラッシュ+金の陣」が同時に出る。**金へ揃える。**
      useGameStore.getState().spawnRing(jcx, jcy, 8, 60, 'rgba(255,207,92,0.8)', 3, 300);
    patch.x = wx - jibril.width / 2;
    patch.y = wy - jibril.height / 2;
    useGameStore.getState().spawnRing(wx, wy, 8, 70, 'rgba(255,207,92,0.9)', 3, 340);
    useGameStore.getState().spawnFlash('rgba(120,86,20,0.18)', 240);
    patch.bossState = 'chase';
    patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  } else if (jibrilFull) {
    patch.bossState = 'chase';
    patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  } else if (st === 'chase') {
    retreatMove();
    if (newGameTime >= (jibril.bossNextActionAt ?? 0)) {
      if (Math.random() < JIBRIL_LANTERN_CHANCE_LEGACY) {
        patch.bossState = 'lantern';
        patch.bossStateUntil = newGameTime + JB_T.lantern.ms;
        jr.nextFireAt = newGameTime;
      } else {
        const dist = Math.hypot(pcx - jcx, pcy - jcy);
        jr.volleyMode = dist <= JIBRIL_HANDGUN_DIST ? 'close' : 'snipe';
        jr.shots = 0;
        jr.nextShotAt = newGameTime;
        const shots = jr.volleyMode === 'close' ? JIBRIL_CLOSE_SHOTS : JIBRIL_SNIPE_SHOTS;
        const gap = jr.volleyMode === 'close' ? AN_C.burst.gapMs : JIBRIL_SNIPE_GAP_MS;
        patch.bossState = 'volley';
        patch.bossStateUntil = newGameTime + shots * gap + 200;
      }
    }
  } else if (st === 'volley') {
    retreatMove();
    const shots = jr.volleyMode === 'close' ? JIBRIL_CLOSE_SHOTS : JIBRIL_SNIPE_SHOTS;
    const gap = jr.volleyMode === 'close' ? AN_C.burst.gapMs : JIBRIL_SNIPE_GAP_MS;
    if (jr.shots < shots && newGameTime >= jr.nextShotAt) {
      const proj = createEnemyProjectile(jibril, player);
      if (jr.volleyMode === 'snipe') proj.speed *= JIBRIL_SNIPE_SPEED_MULT;
      useGameStore.getState().addProjectile(proj);
      sfx.shot(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
      jr.shots += 1;
      jr.nextShotAt = newGameTime + gap;
    }
    if (jr.shots >= shots && newGameTime >= (jibril.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    }
  } else if (st === 'lantern') {
    retreatMove();
    if (newGameTime >= jr.nextFireAt) {
      const fpx = pcx, fpy = player.y + player.height;
      useGameStore.getState().spawnBossFire(fpx, fpy, newGameTime, newGameTime + JB_T.fire.telegraphMs, newGameTime + JB_T.fire.telegraphMs + JB_T.fire.lifeMs);
      jr.nextFireAt = newGameTime + JB_T.lantern.fireGapMs;
    }
    if (newGameTime >= (jibril.bossStateUntil ?? 0)) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = nextActionDelay(newGameTime, jibril);
    }
  } else {
    patch.bossState = 'chase';
    patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  }

  applyPatch(jibril.id, patch);
};

// ============================================================================================
// --- ラフィ(§6.28-8 バッチM57) --------------------------------------------------------------
// ============================================================================================
export const runRafiTick = (
  rafi: Enemy, s: AngelBossState, newGameTime: number, deltaTime: number, moveSpeedMult: number,
  sfx: AngelSfx,
): void => {
  const store = useGameStore.getState();
  const player = store.player;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const rcx = rafi.x + rafi.width / 2, rcy = rafi.y + rafi.height / 2;
  const bossMoveDt = deltaTime * moveSpeedMult;
  const rHomeX = rafi.homeX ?? rcx, rHomeY = rafi.homeY ?? rcy;
  const maxR = GATE_ARENA_RADIUS - MIGUEL_ORBIT_MARGIN - rafi.height / 2;
  const st = rafi.bossState ?? 'chase';
  const patch: Partial<Enemy> = {};
  const rr = s.rafi;
  const rafiHateAim = (): ResolvedHateAim => resolveBossHateAim(rafi, { x: pcx, y: pcy }, store.summons, newGameTime);
  const rafiLockedAim = (): ResolvedHateAim => resolveBossLockedHateAim(rafi, { x: pcx, y: pcy }, store.summons);

  const healthFrac = rafi.maxHealth > 0 ? rafi.health / rafi.maxHealth : 1;
  const phase = phaseForHealth(healthFrac, [RAFI_PHASE_HP_THRESHOLD]) as 1 | 2;
  patch.bossPhase = phase;
  patch.bossPhaseFlashUntil = phaseJustChanged(rafi.bossPhase, phase) ? newGameTime + ANGEL_PHASE_FLASH_MS : rafi.bossPhaseFlashUntil;

  const clampArena = (nx: number, ny: number): { x: number; y: number } => {
    const dx = nx - rHomeX, dy = ny - rHomeY;
    const dl = Math.hypot(dx, dy);
    if (dl > maxR) return { x: rHomeX + (dx / dl) * maxR, y: rHomeY + (dy / dl) * maxR };
    return { x: nx, y: ny };
  };
  const chaseMove = (rawSpd: number): void => {
    // ボスのクリ半減(社長指示v0.25.2422)。呼び出し側(<boss>.speed)を書き換えず、
    // **移動の入口1箇所**で掛ける=全ての chaseMove 呼び出しに漏れなく効く。
    const spd = rawSpd * bossSlowMult(rafi, newGameTime);
    const dx = pcx - rcx, dy = pcy - rcy;
    const dl = Math.hypot(dx, dy) || 1;
    const c = clampArena(rcx + (dx / dl) * spd * bossMoveDt, rcy + (dy / dl) * spd * bossMoveDt);
    patch.x = c.x - rafi.width / 2; patch.y = c.y - rafi.height / 2;
  };
  const rafiCounterHit = (hx: number, hy: number, ghost?: GhostCounterFire): boolean => angelCounterHit(rafi, rcx, hx, hy, sfx, ghost);

  // --- 技の開始(begin*)。実戦の抽選(下のchase分岐)と ボスメーカーの▸個別再生が**同じ1本**を通る ---
  const beginRafiSweep = (): void => {
    patch.bossState = 'sweep-windup';
    patch.bossStateUntil = newGameTime + RF_T.sweep.windup;
    patch.rFlankStep = 0; // 単発の薙ぎ(挟み斬りの段ではない)
    // BOT_AND_GHOST.md §2.8 G2.5: 狙いロック(pcx/pcyの代わりにヘイト対象の中心)。
    const sweepAim = resolveBossHateAim(rafi, { x: pcx, y: pcy }, store.summons, newGameTime);
    patch.hateTarget = sweepAim.side;
    const ddl = Math.hypot(sweepAim.x - rcx, sweepAim.y - rcy) || 1;
    const dirx = (sweepAim.x - rcx) / ddl, diry = (sweepAim.y - rcy) / ddl;
    patch.aiFromX = rcx; patch.aiFromY = rcy;
    patch.aiTargetX = rcx + dirx * RF_T.sweep.range; patch.aiTargetY = rcy + diry * RF_T.sweep.range;
  };
  // ★v0.25.3592(社長指示「バックロール追加。その後刃を2発高速で飛ばしてくる技を追加。台本化」):
  // ロール台本の1手目=移動だけの後退(賞金首のロール台本と同型・攻撃判定なし)。明けたら刃2連射へ直結。
  const beginRafiRoll = (): void => {
    const dl = Math.hypot(pcx - rcx, pcy - rcy) || 1;
    patch.aiFromX = rcx; patch.aiFromY = rcy;
    patch.aiTargetX = rcx + ((rcx - pcx) / dl) * RF_T.roll.rollDist;
    patch.aiTargetY = rcy + ((rcy - pcy) / dl) * RF_T.roll.rollDist;
    patch.bossState = 'backroll';
    patch.bossStateUntil = newGameTime + RF_T.roll.rollMs;
  };
  const beginRafiBone = (): void => {
    const aim = rafiHateAim();
    patch.bossState = 'bone-windup';
    patch.bossStateUntil = newGameTime + RF_T.bone.windup;
    patch.hateTarget = aim.side;
  };
  const beginRafiJump = (): void => {
    patch.bossState = 'jump-windup';
    patch.bossStateUntil = newGameTime + RF_T.jump.windup;
    // ★v0.25.3148(バグ修正): **着地点は溜め(jump-windup)の開始でロックする**。
    // 掟W4「予告を出したら向きは変えない」= 出す時にロックする、が正しい形。
    const jaim = rafiHateAim();
    patch.aiFromX = rcx; patch.aiFromY = rcy;
    patch.aiTargetX = jaim.x; patch.aiTargetY = jaim.y; patch.hateTarget = jaim.side;
  };
  // ★挟み斬り(rf-flank・社長指示「高速でプレイヤーの後ろにジャンプし、骨の切り裂き、さらに反対にジャンプ、骨の切り裂き」
  //   +「HP半分以下になると、ジャンプ後に3発目少しディレイの掛かる骨の切り裂きが追加」)。
  //   踏み切り(flank-takeoff)→宙(flank-hop・当たり判定なし)→薙ぎの斬撃(sweep-windup→sweep)を2回(体力50%以下は3回目を同じ場所から少し遅れて)。
  //   切り裂きは**薙ぎの州と寸法をそのまま使う**=予告・判定・威力・体勢のキー(E9)・カウンターの帯が薙ぎと同じ1本。
  //   段は rFlankStep(1..3)が持つ。着地点は踏み切りの頭でロック(行ける帯と拘束サークルの中へ寄せる)。
  //   縁を背にして寄せると大きく縮む時は、プレイヤーを中心に着地の向きを回す(rafiFlankPickLanding)。
  const flankLanding = (pref: { x: number; y: number }): { x: number; y: number } => {
    const ctx = currentPlayableCtx();
    return rafiFlankPickLanding(
      { x: pcx, y: pcy }, pref, RF_T.flank.landDistPx, { cx: rHomeX, cy: rHomeY, maxR },
      (p) => {
        const c = clampRectToPlayableArea(p.x - rafi.width / 2, p.y - rafi.height / 2, rafi.width, rafi.height, ctx);
        return { x: c.x + rafi.width / 2, y: c.y + rafi.height / 2 };
      },
    );
  };
  const flankCd = (): number => newGameTime + RF_T.flank.cdMs * freshCritCdMult(rafi.id, newGameTime);
  /** 踏み切りの溜めへ(着地点はここでロック)。step=着地の後に出す切り裂きの何回目か。 */
  const beginFlankTakeoff = (target: { x: number; y: number }, step: number): void => {
    patch.bossState = 'flank-takeoff';
    patch.bossStateUntil = newGameTime + RF_T.flank.takeoffMs;
    patch.aiFromX = rcx; patch.aiFromY = rcy;
    patch.aiTargetX = target.x; patch.aiTargetY = target.y;
    patch.rFlankStep = step;
  };
  /** 切り裂き(薙ぎの溜め)へ。向きは**溜めの開始時**のプレイヤー(=予告を出した時にロック・以後追わない)。 */
  const beginFlankSlash = (step: number, fx: number, fy: number): void => {
    const aim = resolveBossHateAim(rafi, { x: pcx, y: pcy }, store.summons, newGameTime);
    patch.hateTarget = aim.side;
    const ddl = Math.hypot(aim.x - fx, aim.y - fy) || 1;
    patch.aiFromX = fx; patch.aiFromY = fy;
    patch.aiTargetX = fx + ((aim.x - fx) / ddl) * RF_T.sweep.range;
    patch.aiTargetY = fy + ((aim.y - fy) / ddl) * RF_T.sweep.range;
    patch.bossState = 'sweep-windup';
    patch.bossStateUntil = newGameTime + rafiFlankSlashWindupMs(step, RF_T.sweep.windup, RF_T.flank.thirdExtraWindupMs);
    patch.rFlankStep = step;
  };
  const beginRafiFlank = (): void => {
    const aim = rafiHateAim();
    patch.hateTarget = aim.side;
    // プレイヤーを狙う時だけ「プレイヤーの向き」の後ろへ。召喚物を狙う時は向きが無い=ラフィから見た向こう側。
    const facing = aim.side === 'player' ? rafiFlankFacing(player) : null;
    const behind = rafiFlankBehindPoint({ x: aim.x, y: aim.y }, facing, { x: rcx, y: rcy }, RF_T.flank.landDistPx);
    // 途中で止まっても(気絶・守護霊のカウンター)同じ技を即座に出し直さないよう、頭でもCDを掛ける(正常に終われば終わりで掛け直す)。
    patch.rFlankReadyAt = flankCd();
    beginFlankTakeoff(flankLanding({ x: behind.x - aim.x, y: behind.y - aim.y }), 1);
  };
  /** 選ばれた技を始める(予告SE+再ジャンプ回数のリセットは全技共通=旧実装のとおり分岐の手前)。 */
  const startRafiMove = (k: AngelMoveKey): void => {
    sfx.alert();
    rr.rejumps = 0;
    if (k === 'rf-sweep') beginRafiSweep();
    else if (k === 'rf-bone') beginRafiBone();
    else if (k === 'rf-roll') beginRafiRoll(); // ★v0.25.3592
    else if (k === 'rf-flank') beginRafiFlank(); // ★挟み斬り
    else beginRafiJump();
  };

  const rafiFull = rafi.bossFullStunUntil !== undefined && newGameTime < rafi.bossFullStunUntil;
  let rGhostFire: GhostCounterFire | null = null;
  if (rafiFull) {
    patch.bossState = 'chase'; patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  } else if ((rGhostFire = takeGhostAngelCounter(rafi)) !== null) {
    // v0.25.2480: 守護霊カウンター成立(効果=プレイヤー成立の各州分岐と同一のchase復帰)。
    rafiCounterHit(rcx, rcy, rGhostFire);
    patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
  } else if (takeAngelPlay(rafi, 'rafi', startRafiMove)) {
    // ボスメーカー ▸(通常プレイでは要求箱が常に null なのでここへは来ない)。
  } else if (st === 'chase') {
    const stepMinGap = phase === 2 ? RF_T.step.minGapMsP2 : RF_T.step.minGapMs;
    const stepMaxGap = phase === 2 ? RF_T.step.maxGapMsP2 : RF_T.step.maxGapMs;
    if (newGameTime < rr.stepUntil) {
      // ボスのクリ半減(社長指示v0.25.2422)。chaseMoveには掛かっているのに、
      // 横ステップだけ抜けていた(v0.25.2895)。
      const stepSpd = RF_T.step.speed * bossSlowMult(rafi, newGameTime);
      const c = clampArena(rcx + rr.stepDx * stepSpd * bossMoveDt, rcy + rr.stepDy * stepSpd * bossMoveDt);
      patch.x = c.x - rafi.width / 2; patch.y = c.y - rafi.height / 2;
    } else if (rr.nextStepAt !== 0 && newGameTime >= rr.nextStepAt) {
      const dx = pcx - rcx, dy = pcy - rcy; const dl = Math.hypot(dx, dy) || 1;
      const side = Math.random() < 0.5 ? 1 : -1;
      rr.stepDx = (-dy / dl) * side; rr.stepDy = (dx / dl) * side;
      rr.stepUntil = newGameTime + RF_T.step.ms;
      rr.nextStepAt = newGameTime + RF_T.step.ms + stepMinGap + Math.random() * (stepMaxGap - stepMinGap);
    } else {
      if (rr.nextStepAt === 0) rr.nextStepAt = newGameTime + stepMinGap + Math.random() * (stepMaxGap - stepMinGap);
      chaseMove(RF_T.chase.speed);
    }
    if (newGameTime >= rr.stepUntil && newGameTime >= (rafi.bossNextActionAt ?? 0)) {
      const dist = Math.hypot(pcx - rcx, pcy - rcy);
      const sweepReady = newGameTime >= (rafi.rSweepReadyAt ?? 0);
      const flankReady = newGameTime >= (rafi.rFlankReadyAt ?? 0);
      const scripted = chooseScriptMove(rafi, 'rafi', phase, () => pickRafiMove(dist, phase, sweepReady, Math.random, flankReady));
      const move = scripted.move;
      patch.bossScriptQueue = scripted.remaining;
      if (move) {
        // ★社長報告2026-09-28(天使の攻撃パターン棚卸し)で見つかった取りこぼし: 旧式は roll を 'rf-jump' へ
        //   落としていた(v0.25.3592 でロール台本を足した時にここだけ直し漏れ)=**実戦でロールが1度も出ず、
        //   Phase1の近距離(ロールしか選べない帯)では必ず跳んでいた**。ボスメーカーの▸だけがロールを出せた。
        startRafiMove(RAFI_MOVE_TO_KEY[move]);
      }
    }
  } else if (st === 'flank-takeoff') {
    // ★挟み斬り: 踏み切りの溜め(短い)。攻撃判定なし=赤い予告もカウンターも無い(体の絵が屈むだけ)。
    if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      patch.bossState = 'flank-hop';
      patch.bossStateUntil = newGameTime + RF_T.flank.hopMs;
      patch.aiFromX = rcx; patch.aiFromY = rcy; // 弧の始点=実際に飛ぶ瞬間の位置(跳びかかりと同じ作法)
    }
  } else if (st === 'flank-hop') {
    // ★挟み斬り: 宙。跳びかかりと同じ曲線(両端で速度0)で運ぶ。**宙にいる間は当たり判定なし**(combatTick/escortHit が州で落とす)。
    const fxH = rafi.aiFromX ?? rcx, fyH = rafi.aiFromY ?? rcy;
    const txH = rafi.aiTargetX ?? rcx, tyH = rafi.aiTargetY ?? rcy;
    const tH = Math.max(0, Math.min(1, 1 - ((rafi.bossStateUntil ?? newGameTime) - newGameTime) / RF_T.flank.hopMs));
    const eH = airHopEase01(tH);
    patch.x = (fxH + (txH - fxH) * eH) - rafi.width / 2;
    patch.y = (fyH + (tyH - fyH) * eH) - rafi.height / 2;
    if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      patch.x = txH - rafi.width / 2; patch.y = tyH - rafi.height / 2;
      sfx.land(); // 着地(跳びかかりの着地SEの流用)
      beginFlankSlash(Math.max(1, rafi.rFlankStep ?? 1), txH, tyH);
    }
  } else if (st === 'flank-pause') {
    // ★挟み斬りの3回目の前の間(体力50%以下だけ)。同じ場所で一拍置いてから、少し長い溜めで振る。
    if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      sfx.alert(0.7); // 3回目の溜めの頭の合図(1回目より小さめ)
      beginFlankSlash(3, rcx, rcy);
    }
  } else if (st === 'backroll') {
    // ★v0.25.3592 台本1手目: smoothstepで後方へ引く移動だけの状態(攻撃判定なし・アリーナ内へクランプ)。
    const fx = rafi.aiFromX ?? rcx, fy = rafi.aiFromY ?? rcy;
    const tx = rafi.aiTargetX ?? rcx, ty = rafi.aiTargetY ?? rcy;
    const tR = Math.max(0, Math.min(1, 1 - ((rafi.bossStateUntil ?? newGameTime) - newGameTime) / RF_T.roll.rollMs));
    const kR = tR * tR * (3 - 2 * tR);
    const cR = clampArena(fx + (tx - fx) * kR, fy + (ty - fy) * kR);
    patch.x = cR.x - rafi.width / 2; patch.y = cR.y - rafi.height / 2;
    if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      // 2手目=刃2連射の溜め。**狙いはこの頭で固定**(三段突き裁定v3565と同じ=以後追尾しない)。
      const aim = rafiLockedAim();
      patch.aiTargetX = aim.x; patch.aiTargetY = aim.y; patch.hateTarget = aim.side;
      patch.bossState = 'quickblades-windup';
      patch.bossStateUntil = newGameTime + RF_T.quickblades.windup;
    }
  } else if (st === 'quickblades-windup') {
    const { overlap, counterActive } = bodyOverlapNow(rafi);
    if (overlap && counterActive) {
      rafiCounterHit(rcx, rcy);
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    } else if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      // ★v0.25.3592 発射: 自分の脇(±sideOffsetPx)から固定した狙いへ骨刃2本を短遅延で射出
      // (既存骨刃と同じ飛翔体=速度700px/s。既存のdelay1000msと違い250ms+120ms差=「高速で飛んでくる」。
      //  刃のパリィ=体勢のみ削る・ラフィ討伐で消える、はv0.25.3591の裁定がそのまま効く)。
      const qtx = rafi.aiTargetX ?? pcx, qty = rafi.aiTargetY ?? pcy;
      const baseAng = Math.atan2(qty - rcy, qtx - rcx);
      for (let qi = 0; qi < RF_T.quickblades.count; qi++) {
        const side = qi % 2 === 0 ? 1 : -1;
        const sx = rcx + Math.cos(baseAng + Math.PI / 2) * RF_T.quickblades.sideOffsetPx * side;
        const sy = rcy + Math.sin(baseAng + Math.PI / 2) * RF_T.quickblades.sideOffsetPx * side;
        const aimA = Math.atan2(qty - sy, qtx - sx);
        useGameStore.getState().spawnSkadiBlade(
          sx, sy, aimA,
          newGameTime + RF_T.quickblades.launchDelayMs + qi * RF_T.quickblades.gapMs,
          rafi.id, 'bone',
        );
      }
      sfx.throw(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
      patch.bossState = 'quickblades-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(RF_T.quickblades.recover, (rafi.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'quickblades-recover') {
    const { overlap, counterActive } = bodyOverlapNow(rafi);
    if (overlap && counterActive) {
      rafiCounterHit(rcx, rcy);
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    } else if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    }
  } else if (st === 'bone-windup') {
    const { overlap, counterActive } = bodyOverlapNow(rafi);
    if (overlap && counterActive) {
      rafiCounterHit(rcx, rcy);
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    } else if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      patch.bossState = 'bone'; rr.boneLeft = RF_T.bone.count; rr.boneNextAt = newGameTime;
      // v0.25.3078(社長指示): 撃ち始めに「これから飛ぶ本数」の骨刃が全方位へドバッと出る予兆。
      store.spawnFanBurst(rcx, rcy, 'rafi-blade', RF_T.bone.count);
    }
  } else if (st === 'bone') {
    if (rr.boneLeft > 0 && newGameTime >= rr.boneNextAt) {
      const aimTgt = rafiLockedAim();
      const a0 = Math.random() * Math.PI * 2;
      const dist = RF_T.bone.ringMin + Math.random() * (RF_T.bone.ringMax - RF_T.bone.ringMin);
      const sx = aimTgt.x + Math.cos(a0) * dist, sy = aimTgt.y + Math.sin(a0) * dist;
      const aim = Math.atan2(aimTgt.y - sy, aimTgt.x - sx);
      useGameStore.getState().spawnSkadiBlade(sx, sy, aim, newGameTime + RF_T.bone.delayMs, rafi.id, 'bone');
      sfx.throw(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
      rr.boneLeft -= 1;
      rr.boneNextAt = newGameTime + RF_T.bone.gapMs;
    }
    if (rr.boneLeft <= 0) {
      patch.bossState = 'bone-recover'; patch.bossStateUntil = newGameTime + choreographyRecoverMs(RF_T.bone.recover, (rafi.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'bone-recover') {
    const { overlap, counterActive } = bodyOverlapNow(rafi);
    if (overlap && counterActive) {
      rafiCounterHit(rcx, rcy);
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    } else if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, rafi);
    }
  } else if (st === 'jump-windup') {
    // ★v0.25.3591(監査 B-5): 跳びかかりの予告は**着地円 r=70**(プレイヤー位置にロック)。成立域も
    // 着地円へ揃える(体の重なりだと、赤い円の中に立っていてもカウンターできなかった)。
    // 旧実装(?rafiscript=0)側も同じ形に揃える(v0.25.3148の掟=片方だけ直すと嘘の円が残る)。
    const { overlap, counterActive } = reachOverlapNow(rafi, st);
    if (overlap && counterActive) {
      rafiCounterHit(rcx, rcy);
      if (rr.rejumps < RF_T.jump.maxRejumps) {
        rr.rejumps += 1;
        patch.bossState = 'jump-windup';
        patch.bossStateUntil = newGameTime + RF_T.jump.windup;
        // 再ジャンプも「溜め開始でロック」(v0.25.3148・上と同じ理由)。
        const rjAim = rafiHateAim();
        patch.aiFromX = rcx; patch.aiFromY = rcy;
        patch.aiTargetX = rjAim.x; patch.aiTargetY = rjAim.y; patch.hateTarget = rjAim.side;
      } else {
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
      }
    } else if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      patch.bossState = 'jump-attack';
      patch.bossStateUntil = newGameTime + RF_T.jump.ms;
      // ★着地点(aiTargetX/Y)は**溜め開始でロック済み**なので、ここでは狙い直さない
      // (v0.25.3148。狙い直すと「赤い円を見て避けた先へ追ってくる」=予告が嘘になる)。
      // 飛び出し位置(aiFromX/Y)だけは実際に飛ぶ瞬間の位置へ更新する=弧の始点。
      patch.aiFromX = rcx; patch.aiFromY = rcy;
    }
  } else if (st === 'jump-attack') {
    const fx0 = rafi.aiFromX ?? rcx, fy0 = rafi.aiFromY ?? rcy;
    const tx0 = rafi.aiTargetX ?? rcx, ty0 = rafi.aiTargetY ?? rcy;
    const t = Math.max(0, Math.min(1, 1 - ((rafi.bossStateUntil ?? newGameTime) - newGameTime) / RF_T.jump.ms));
    // v0.25.3076(社長指示「滑空って全てのジャンプね」): 等速の線形補間をやめ、両端で速度も
    // 加速度も0になる曲線で運ぶ(着地時刻・着地点・着地爆発はすべて不変)。
    const tEs = airHopEase01(t);
    patch.x = (fx0 + (tx0 - fx0) * tEs) - rafi.width / 2;
    patch.y = (fy0 + (ty0 - fy0) * tEs) - rafi.height / 2;
    if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      useGameStore.setState(state => ({
        pumpkinBlasts: [...state.pumpkinBlasts, { x: tx0, y: ty0, radius: RF_T.jump.radius, damage: rafi.damage, enemyId: rafi.id, retaliate: true /* 被弾反撃の対象(ラファエルの跳び) */ }],
      }));
      patch.bossState = 'jump-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(RF_T.jump.recover, (rafi.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'jump-recover') {
    const { overlap, counterActive } = bodyOverlapNow(rafi);
    if (overlap && counterActive) {
      rafiCounterHit(rcx, rcy);
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    } else if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, rafi);
    }
  } else if (st === 'sweep-windup') {
    const { overlap, counterActive } = bodyOverlapNow(rafi);
    if (overlap && counterActive) {
      rafiCounterHit(rcx, rcy);
      if ((rafi.rFlankStep ?? 0) > 0) patch.rFlankReadyAt = flankCd(); // 挟み斬りはここで中断(次の段へ進まない)
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    } else if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      const sfx0 = rafi.aiFromX ?? rcx, sfy0 = rafi.aiFromY ?? rcy;
      const stx0 = rafi.aiTargetX ?? rcx, sty0 = rafi.aiTargetY ?? rcy;
      useGameStore.setState(state => ({
        pumpkinBlasts: [...state.pumpkinBlasts, {
          x: (sfx0 + stx0) / 2, y: (sfy0 + sty0) / 2, radius: RF_T.sweep.halfWidth,
          damage: rafi.damage, enemyId: rafi.id, retaliate: true, // 被弾反撃の対象(ラファエルの薙ぎ)
          capsule: { fx: sfx0, fy: sfy0, tx: stx0, ty: sty0, halfWidth: RF_T.sweep.halfWidth },
          origin: { x: rcx, y: rcy }, // research/SHIELD_BLOCK.md §1-1: 帯の起点=ラファエルの中心
        }],
      }));
      patch.bossState = 'sweep'; patch.bossStateUntil = newGameTime + RF_T.sweep.active;
      // ★挟み斬りの段だけ: 帯へ叩きつける重さ=画面の揺れ(下向き)と重い打撃音(絵と音だけ・判定と時刻は上のまま)。
      //   段が進むほど重く(音を低く・揺れを強く長く)。3段目は着地の音も重ねる。
      if ((rafi.rFlankStep ?? 0) > 0) {
        const imp = rafiSlamImpactFor(rafi.rFlankStep ?? 1);
        sfx.slam(imp.rate, imp.landToo);
        useGameStore.getState().triggerShake(imp.shakeMs, imp.shakeMag, 0, 1);
      }
    }
  } else if (st === 'sweep') {
    // ★v0.25.3591(監査 B-6): **同じ薙ぎを持つミゲル/ウリ/スリィエル/アクラシエルには実行中の
    // 帯カウンターがあるのに、ラフィだけ無かった**(この州には判定もカウンターも一切無く、
    // 赤い帯 310×40 の中に立っていても何も起きない)。4体と同じ形=帯reachで開ける。
    // ダメージは既に windup 明けの pumpkinBlasts で解決済みなので、ここは**カウンター専用の窓**。
    const { overlap, counterActive } = reachOverlapNow(rafi, st);
    const flankStep = rafi.rFlankStep ?? 0;
    if (overlap && counterActive) {
      rafiCounterHit(rcx, rcy);
      // 挟み斬りの段をカウンターされたら中断(次の段へ進まない)。CDは挟み斬りの方に掛ける(薙ぎのCDは触らない)。
      if (flankStep > 0) patch.rFlankReadyAt = flankCd();
      else patch.rSweepReadyAt = newGameTime + RF_T.sweep.cdMs * freshCritCdMult(rafi.id, newGameTime);
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    } else if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      const flankTotal = rafiFlankSlashCount(healthFrac, RF_T.flank.thirdHpFrac);
      if (flankStep > 0 && flankStep < flankTotal) {
        if (flankStep === 1) {
          // 2回目: 1回目の着地点の、プレイヤーを中心にした点対称(=プレイヤーの前側)へ跳ぶ。
          // (縁で反対側が収まらない時も、同じ探し方で「反対側」に一番近い向きへ回す)
          const land1 = { x: rafi.aiFromX ?? rcx, y: rafi.aiFromY ?? rcy };
          sfx.alert(0.7); // 2回目の踏み切りの合図(1回目より小さめ)
          beginFlankTakeoff(flankLanding({ x: pcx - land1.x, y: pcy - land1.y }), 2);
        } else {
          // 3回目(体力50%以下だけ): 跳ばずに同じ場所で一拍置いて、少し遅れて来る一撃。
          patch.bossState = 'flank-pause';
          patch.bossStateUntil = newGameTime + RF_T.flank.thirdGapMs;
          patch.rFlankStep = 3;
        }
      } else {
        patch.bossState = 'sweep-recover';
        patch.bossStateUntil = newGameTime + choreographyRecoverMs(RF_T.sweep.recover, (rafi.bossScriptQueue?.length ?? 0) > 0);
      }
    }
  } else if (st === 'sweep-recover') {
    const { overlap, counterActive } = bodyOverlapNow(rafi);
    const fromFlank = (rafi.rFlankStep ?? 0) > 0;
    if (overlap && counterActive) {
      rafiCounterHit(rcx, rcy);
      if (fromFlank) patch.rFlankReadyAt = flankCd();
      else patch.rSweepReadyAt = newGameTime + RF_T.sweep.cdMs * freshCritCdMult(rafi.id, newGameTime);
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    } else if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      if (fromFlank) patch.rFlankReadyAt = flankCd();
      else patch.rSweepReadyAt = newGameTime + RF_T.sweep.cdMs * freshCritCdMult(rafi.id, newGameTime);
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, rafi);
    }
  } else {
    patch.bossState = 'chase'; patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  }

  // ★v0.25.3195(社長報告「ラフィがよくサークルの外に出ちゃってて致命の一撃を与えられない」):
  // どの経路で外に出たとしても(カウンターの小ノックバック/技の移動の累積等)、**tickの最後に必ず
  // アリーナ内へ戻す**。chase/横ステップはclampArena済みだったが、位置を書く他の経路と外力には
  // 掛かっていなかった。プレイヤーはサークルに拘束されるので、外に居るボスには紫中でも届かない。
  {
    const fcx = (patch.x !== undefined ? patch.x : rafi.x) + rafi.width / 2;
    const fcy = (patch.y !== undefined ? patch.y : rafi.y) + rafi.height / 2;
    const fc = clampArena(fcx, fcy);
    if (fc.x !== fcx || fc.y !== fcy) { patch.x = fc.x - rafi.width / 2; patch.y = fc.y - rafi.height / 2; }
  }
  // ★挟み斬りの段は、chase へ戻ったら必ず畳む(気絶・守護霊のカウンター等どの経路で抜けても、次の単発の薙ぎを段と取り違えない)。
  if ((patch.bossState ?? st) === 'chase' && (rafi.rFlankStep ?? 0) !== 0) patch.rFlankStep = 0;

  applyPatch(rafi.id, patch);
};

// --- ラフィ(旧・?rafiscript=0 専用フォールバック=変更前の実装をそのまま保持) --------------------
export const runRafiTickLegacy = (
  rafi: Enemy, s: AngelBossState, newGameTime: number, deltaTime: number, moveSpeedMult: number,
  sfx: AngelSfx,
): void => {
  const store = useGameStore.getState();
  const player = store.player;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const rcx = rafi.x + rafi.width / 2, rcy = rafi.y + rafi.height / 2;
  const bossMoveDt = deltaTime * moveSpeedMult;
  const rHomeX = rafi.homeX ?? rcx, rHomeY = rafi.homeY ?? rcy;
  const maxR = GATE_ARENA_RADIUS - MIGUEL_ORBIT_MARGIN - rafi.height / 2;
  const st = rafi.bossState ?? 'chase';
  const patch: Partial<Enemy> = {};
  const rr = s.rafi;

  const clampArena = (nx: number, ny: number): { x: number; y: number } => {
    const dx = nx - rHomeX, dy = ny - rHomeY;
    const dl = Math.hypot(dx, dy);
    if (dl > maxR) return { x: rHomeX + (dx / dl) * maxR, y: rHomeY + (dy / dl) * maxR };
    return { x: nx, y: ny };
  };
  const chaseMove = (rawSpd: number): void => {
    // ボスのクリ半減(社長指示v0.25.2422)。呼び出し側(<boss>.speed)を書き換えず、
    // **移動の入口1箇所**で掛ける=全ての chaseMove 呼び出しに漏れなく効く。
    const spd = rawSpd * bossSlowMult(rafi, newGameTime);
    const dx = pcx - rcx, dy = pcy - rcy;
    const dl = Math.hypot(dx, dy) || 1;
    const c = clampArena(rcx + (dx / dl) * spd * bossMoveDt, rcy + (dy / dl) * spd * bossMoveDt);
    patch.x = c.x - rafi.width / 2; patch.y = c.y - rafi.height / 2;
  };

  const rafiCounterHit = (hx: number, hy: number, ghost?: GhostCounterFire): boolean => angelCounterHit(rafi, rcx, hx, hy, sfx, ghost);

  const rafiFull = rafi.bossFullStunUntil !== undefined && newGameTime < rafi.bossFullStunUntil;
  let rGhostFire: GhostCounterFire | null = null;
  if (rafiFull) {
    patch.bossState = 'chase'; patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  } else if ((rGhostFire = takeGhostAngelCounter(rafi)) !== null) {
    // v0.25.2480: 守護霊カウンター成立(旧実装フォールバックでも同作法)。
    rafiCounterHit(rcx, rcy, rGhostFire);
    patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
  } else if (st === 'chase') {
    if (newGameTime < rr.stepUntil) {
      // ボスのクリ半減(社長指示v0.25.2422)。chaseMoveには掛かっているのに、
      // 横ステップだけ抜けていた(v0.25.2895)。
      const stepSpd = RF_T.step.speed * bossSlowMult(rafi, newGameTime);
      const c = clampArena(rcx + rr.stepDx * stepSpd * bossMoveDt, rcy + rr.stepDy * stepSpd * bossMoveDt);
      patch.x = c.x - rafi.width / 2; patch.y = c.y - rafi.height / 2;
    } else if (rr.nextStepAt !== 0 && newGameTime >= rr.nextStepAt) {
      const dx = pcx - rcx, dy = pcy - rcy; const dl = Math.hypot(dx, dy) || 1;
      const side = Math.random() < 0.5 ? 1 : -1;
      rr.stepDx = (-dy / dl) * side; rr.stepDy = (dx / dl) * side;
      rr.stepUntil = newGameTime + RF_T.step.ms;
      rr.nextStepAt = newGameTime + RF_T.step.ms + RF_T.step.minGapMs + Math.random() * (RF_T.step.maxGapMs - RF_T.step.minGapMs);
    } else {
      if (rr.nextStepAt === 0) rr.nextStepAt = newGameTime + RF_T.step.minGapMs + Math.random() * (RF_T.step.maxGapMs - RF_T.step.minGapMs);
      chaseMove(RF_T.chase.speed);
    }
    if (newGameTime >= rr.stepUntil && newGameTime >= (rafi.bossNextActionAt ?? 0)) {
      const dist = Math.hypot(pcx - rcx, pcy - rcy);
      rr.rejumps = 0;
      if (dist <= RAFI_HANDGUN_DIST) {
        patch.bossState = 'bone';
        rr.boneLeft = RF_T.bone.count; rr.boneNextAt = newGameTime;
      } else {
        patch.bossState = 'jump-windup';
        patch.bossStateUntil = newGameTime + RF_T.jump.windup;
        // v0.25.3148: 旧実装側も同じ形に揃える(片方だけ直すと ?rafiscript=0 で嘘の円が残る)。
        patch.aiFromX = rcx; patch.aiFromY = rcy;
        patch.aiTargetX = pcx; patch.aiTargetY = pcy;
      }
    }
  } else if (st === 'bone') {
    if (rr.boneLeft > 0 && newGameTime >= rr.boneNextAt) {
      const a0 = Math.random() * Math.PI * 2;
      const dist = RF_T.bone.ringMin + Math.random() * (RF_T.bone.ringMax - RF_T.bone.ringMin);
      const sx = pcx + Math.cos(a0) * dist, sy = pcy + Math.sin(a0) * dist;
      const aim = Math.atan2(pcy - sy, pcx - sx);
      useGameStore.getState().spawnSkadiBlade(sx, sy, aim, newGameTime + RF_T.bone.delayMs, rafi.id, 'bone');
      sfx.throw(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
      rr.boneLeft -= 1;
      rr.boneNextAt = newGameTime + RF_T.bone.gapMs;
    }
    if (rr.boneLeft <= 0) {
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    }
  } else if (st === 'jump-windup') {
    // ★v0.25.3591(監査 B-5): 跳びかかりの予告は**着地円 r=70**(プレイヤー位置にロック)。成立域も
    // 着地円へ揃える(体の重なりだと、赤い円の中に立っていてもカウンターできなかった)。
    // 旧実装(?rafiscript=0)側も同じ形に揃える(v0.25.3148の掟=片方だけ直すと嘘の円が残る)。
    const { overlap, counterActive } = reachOverlapNow(rafi, st);
    if (overlap && counterActive) {
      rafiCounterHit(rcx, rcy);
      if (rr.rejumps < RF_T.jump.maxRejumps) {
        rr.rejumps += 1;
        patch.bossState = 'jump-windup';
        patch.bossStateUntil = newGameTime + RF_T.jump.windup;
        patch.aiFromX = rcx; patch.aiFromY = rcy;
        patch.aiTargetX = pcx; patch.aiTargetY = pcy;
      } else {
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
      }
    } else if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      patch.bossState = 'jump-attack';
      patch.bossStateUntil = newGameTime + RF_T.jump.ms;
      // 着地点は溜め開始でロック済み(v0.25.3148)。飛び出し位置だけ更新。
      patch.aiFromX = rcx; patch.aiFromY = rcy;
    }
  } else if (st === 'jump-attack') {
    const fx0 = rafi.aiFromX ?? rcx, fy0 = rafi.aiFromY ?? rcy;
    const tx0 = rafi.aiTargetX ?? rcx, ty0 = rafi.aiTargetY ?? rcy;
    const t = Math.max(0, Math.min(1, 1 - ((rafi.bossStateUntil ?? newGameTime) - newGameTime) / RF_T.jump.ms));
    // v0.25.3076(社長指示「滑空って全てのジャンプね」): 等速の線形補間をやめ、両端で速度も
    // 加速度も0になる曲線で運ぶ(着地時刻・着地点・着地爆発はすべて不変)。
    const tEs = airHopEase01(t);
    patch.x = (fx0 + (tx0 - fx0) * tEs) - rafi.width / 2;
    patch.y = (fy0 + (ty0 - fy0) * tEs) - rafi.height / 2;
    if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      useGameStore.setState(state => ({
        pumpkinBlasts: [...state.pumpkinBlasts, { x: tx0, y: ty0, radius: RF_T.jump.radius, damage: rafi.damage, enemyId: rafi.id, retaliate: true /* 被弾反撃の対象(ラファエルの跳び) */ }],
      }));
      patch.bossState = 'jump-recover';
      patch.bossStateUntil = newGameTime + RF_T.jump.recover;
    }
  } else if (st === 'jump-recover') {
    const { overlap, counterActive } = bodyOverlapNow(rafi);
    if (overlap && counterActive) {
      rafiCounterHit(rcx, rcy);
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    } else if (newGameTime >= (rafi.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, rafi);
    }
  } else {
    patch.bossState = 'chase'; patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  }

  applyPatch(rafi.id, patch);
};

// ============================================================================================
// --- ウリ(§6.28-17 バッチM61・新規) ---------------------------------------------------------
// ============================================================================================
export const runUriTick = (
  uri: Enemy, s: AngelBossState, newGameTime: number, deltaTime: number, moveSpeedMult: number,
  sfx: AngelSfx, onPlayerDeath: (x: number, y: number) => void,
): void => {
  const store = useGameStore.getState();
  const player = store.player;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const ucx = uri.x + uri.width / 2, ucy = uri.y + uri.height / 2;
  const bossMoveDt = deltaTime * moveSpeedMult;
  const uHomeX = uri.homeX ?? ucx, uHomeY = uri.homeY ?? ucy;
  const maxR = GATE_ARENA_RADIUS - MIGUEL_ORBIT_MARGIN - uri.height / 2;
  const st = uri.bossState ?? 'chase';
  const patch: Partial<Enemy> = {};
  const uriHateAim = (): ResolvedHateAim => resolveBossHateAim(uri, { x: pcx, y: pcy }, store.summons, newGameTime);
  const uriLockedAim = (): ResolvedHateAim => resolveBossLockedHateAim(uri, { x: pcx, y: pcy }, store.summons);

  const healthFrac = uri.maxHealth > 0 ? uri.health / uri.maxHealth : 1;
  const phase = phaseForHealth(healthFrac, [URI_PHASE_HP_THRESHOLD]) as 1 | 2;
  patch.bossPhase = phase;
  patch.bossPhaseFlashUntil = phaseJustChanged(uri.bossPhase, phase) ? newGameTime + ANGEL_PHASE_FLASH_MS : uri.bossPhaseFlashUntil;

  const clampArena = (nx: number, ny: number): { x: number; y: number } => {
    const dx = nx - uHomeX, dy = ny - uHomeY;
    const dl = Math.hypot(dx, dy);
    if (dl > maxR) return { x: uHomeX + (dx / dl) * maxR, y: uHomeY + (dy / dl) * maxR };
    return { x: nx, y: ny };
  };
  const chaseMove = (rawSpd: number): void => {
    // ボスのクリ半減(社長指示v0.25.2422)。呼び出し側(<boss>.speed)を書き換えず、
    // **移動の入口1箇所**で掛ける=全ての chaseMove 呼び出しに漏れなく効く。
    const spd = rawSpd * bossSlowMult(uri, newGameTime);
    const dx = pcx - ucx, dy = pcy - ucy;
    const dl = Math.hypot(dx, dy) || 1;
    const c = clampArena(ucx + (dx / dl) * spd * bossMoveDt, ucy + (dy / dl) * spd * bossMoveDt);
    patch.x = c.x - uri.width / 2; patch.y = c.y - uri.height / 2;
  };
  const uriCounterHit = (hx: number, hy: number, ghost?: GhostCounterFire): boolean => angelCounterHit(uri, ucx, hx, hy, sfx, ghost);
  // research/AI_HUMANIZE.md B1(コマ台帳・記録専用・挙動不変): sweep-windup/downslash-windupの州満了
  // エッジで共通に呼ぶ(自然満了・カウンター中断[検収是正・§1-0例外]の両方から同じヘルパを使う)。
  const settleUriHabit = (state: string, liveShape: CounterReachShape, gameTimeForT: number): void => {
    settleEpisode({
      gameTime: gameTimeForT, enemyType: 'uri', state,
      bcx: ucx, bcy: ucy, pcx, pcy,
      aiFromX: uri.aiFromX, aiFromY: uri.aiFromY, aiTargetX: uri.aiTargetX, aiTargetY: uri.aiTargetY,
      bossRect: { x: uri.x, y: uri.y, width: uri.width, height: uri.height },
      liveShape,
      playerHealth: player.health, playerMaxHealth: player.maxHealth,
      lastDamagedAtGame: player.lastDamagedAtGame,
    });
  };

  // --- 技の開始(begin*)。実戦の抽選(下のchase分岐)と ボスメーカーの▸個別再生が**同じ1本**を通る ---
  const beginUriSweep = (): void => {
    patch.bossState = 'sweep-windup'; patch.bossStateUntil = newGameTime + UR_T.sweep.windup;
    // BOT_AND_GHOST.md §2.8 G2.5: 狙いロック(pcx/pcyの代わりにヘイト対象の中心)。
    const sweepAim = resolveBossHateAim(uri, { x: pcx, y: pcy }, store.summons, newGameTime);
    patch.hateTarget = sweepAim.side;
    const ddl = Math.hypot(sweepAim.x - ucx, sweepAim.y - ucy) || 1; const dirx = (sweepAim.x - ucx) / ddl, diry = (sweepAim.y - ucy) / ddl;
    // §6.28-17「図形と判定は必ず一致させる」: ドーナツ(内径くり抜き)ではなく、カプセルの
    // 始点そのものを内径ぶん前へ出す(=原点から innerRadius だけ進んだ点を始点とする通常の
    // カプセル)。半幅40≪内径140/90なので描画は既存T3帯の内側を塗らないだけで済む(社長裁定)。
    const innerR = uriSweepInnerRadius(phase);
    patch.aiFromX = ucx + dirx * innerR; patch.aiFromY = ucy + diry * innerR;
    patch.aiTargetX = ucx + dirx * UR_T.sweep.range; patch.aiTargetY = ucy + diry * UR_T.sweep.range;
  };
  const beginUriDownslash = (): void => {
    patch.bossState = 'downslash-windup'; patch.bossStateUntil = newGameTime + UR_T.downslash.windup;
    // BOT_AND_GHOST.md §2.8 G2.5: 狙いロック(pcx/pcyの代わりにヘイト対象の中心)。
    const dsAim = resolveBossHateAim(uri, { x: pcx, y: pcy }, store.summons, newGameTime);
    patch.hateTarget = dsAim.side;
    const ddl = Math.hypot(dsAim.x - ucx, dsAim.y - ucy) || 1; const dirx = (dsAim.x - ucx) / ddl, diry = (dsAim.y - ucy) / ddl;
    patch.aiFromX = ucx; patch.aiFromY = ucy;
    patch.aiTargetX = ucx + dirx * UR_T.downslash.range; patch.aiTargetY = ucy + diry * UR_T.downslash.range;
  };
  const beginUriThrust = (): void => {
    patch.bossState = 'thrust-windup'; patch.bossStateUntil = newGameTime + UR_T.thrust.windup;
    // BOT_AND_GHOST.md §2.8 G2.5: 狙いロック(pcx/pcyの代わりにヘイト対象の中心)。
    const thrustAim = resolveBossHateAim(uri, { x: pcx, y: pcy }, store.summons, newGameTime);
    patch.aiFromX = ucx; patch.aiFromY = ucy; patch.aiTargetX = thrustAim.x; patch.aiTargetY = thrustAim.y;
    patch.hateTarget = thrustAim.side;
  };
  const beginUriBolt = (): void => {
    const aim = uriHateAim();
    patch.bossState = 'bolt-windup'; patch.bossStateUntil = newGameTime + UR_T.bolt.windup;
    patch.hateTarget = aim.side;
  };
  // ★炎輪(社長指示2026-11-30「近くのサークル端まで後退し、サークルを一周するようにぐるっと高速で移動。
  //   通った道沿いのサークルに火が量産され、ダメージ床になる。5秒で順番に消えていく」)。
  //   後退(一番近い縁へ・判定なし)→ 周回(1周・本体の接触なし・通った所の縁の帯に炎)→ 硬直 → 中立。
  //   弾ける/カウンターできる技ではない(体勢の台帳に行を足さない・州は counterMoveKeyOf が null を返す)。
  const beginUriFireRing = (): void => {
    const tgt = uriRetreatTarget(uHomeX, uHomeY, ucx, ucy, maxR, pcx, pcy);
    patch.bossState = 'firering-retreat'; patch.bossStateUntil = newGameTime + URI_FIRE.retreatMs;
    patch.aiFromX = ucx; patch.aiFromY = ucy; patch.aiTargetX = tgt.x; patch.aiTargetY = tgt.y;
    patch.aiStartedAt = newGameTime;
    patch.uriFireRingTheta0 = tgt.theta;
    patch.uriFireRingDir = Math.random() < 0.5 ? 1 : -1; // 回る向きはランダム
    patch.uriFireRingReadyAt = newGameTime + URI_FIRE.cdMs * freshCritCdMult(uri.id, newGameTime);
  };
  /** 選ばれた技を始める(予告SEは全技共通=旧実装のとおり分岐の手前で1回)。 */
  const startUriMove = (k: AngelMoveKey): void => {
    sfx.alert();
    markNewMove(patch, k === 'ur-firering', newGameTime);
    if (k === 'ur-sweep') beginUriSweep();
    else if (k === 'ur-downslash') beginUriDownslash();
    else if (k === 'ur-thrust') beginUriThrust();
    else if (k === 'ur-firering') beginUriFireRing();
    else beginUriBolt();
  };

  // ★炎の床(炎輪/HP50%以下の大薙ぎ・utils/uriFireRing.ts が正本)。ここは**置くだけ**:
  //   技(周回/大薙ぎの斬撃)の進みに合わせて、置く時刻の来た炎を store の uriFlames へ足す。
  //   置き場所は拘束サークルの中→行ける帯の中へ寄せ(大薙ぎでサークルの外に出るものは置かない)、近すぎるものは間引く。
  //   寿命・燃え上がり・判定は tickUriFlames(useGameLoop が毎フレーム呼ぶ=本体の tick と独立)。
  {
    const plan = uri.uriFlamePlan;
    if (plan && plan.length > 0) {
      const { due, rest } = takeDueUriFlames(plan, uri.uriFlamePlanAt ?? newGameTime, newGameTime,
        { id: uri.id, damage: uri.damage, ringCx: uHomeX, ringCy: uHomeY });
      if (due.length > 0) {
        patch.uriFlamePlan = rest;
        const ctx = currentPlayableCtx();
        const fitted = fitUriFlamesToArena(due, uHomeX, uHomeY, (x, y, r) => {
          const c = clampRectToPlayableArea(x - r, y - r, r * 2, r * 2, ctx);
          return { x: c.x + r, y: c.y + r };
        });
        const st1 = useGameStore.getState();
        st1.setUriFlames(mergeUriFlames(st1.uriFlames, fitted, newGameTime));
      }
    }
  }

  const uriFull = uri.bossFullStunUntil !== undefined && newGameTime < uri.bossFullStunUntil;
  let uGhostFire: GhostCounterFire | null = null;
  if (uriFull) {
    patch.bossState = 'chase'; patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  } else if ((uGhostFire = takeGhostAngelCounter(uri)) !== null) {
    // v0.25.2480: 守護霊カウンター成立(効果=プレイヤー成立の各州分岐と同一のchase復帰)。
    uriCounterHit(ucx, ucy, uGhostFire);
    patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
  } else if (takeAngelPlay(uri, 'uri', startUriMove)) {
    // ボスメーカー ▸(通常プレイでは要求箱が常に null なのでここへは来ない)。
  } else if (st === 'chase') {
    chaseMove(uri.speed);
    if (newGameTime >= (uri.bossNextActionAt ?? 0)) {
      const dist = Math.hypot(pcx - ucx, pcy - ucy);
      const scripted = chooseScriptMove(uri, 'uri', phase, () => pickUriMove(dist, Math.random, {
        fireRingReady: uriFireRingReady(uri.uriFireRingReadyAt, store.uriFlames, newGameTime, uri.id),
        history: newMoveHistoryFor(uri, patch, true, newGameTime),
      }));
      const move = scripted.move;
      patch.bossScriptQueue = scripted.remaining;
      if (move) {
        startUriMove(
          move === 'sweep' ? 'ur-sweep'
            : move === 'downslash' ? 'ur-downslash'
              : move === 'thrust' ? 'ur-thrust'
                : move === 'firering' ? 'ur-firering' : 'ur-bolt',
        );
      }
    }
  } else if (st === 'sweep-windup') {
    // ★踏み込み(社長指示v0.25.3524): 詰める先は**帯の始点**(=内径の位置)。大薙ぎは剣85pxに対して
    // 判定が内径140/90pxから始まる=**剣が内径の中で止まっていて判定に一度も触れていなかった**。
    // 上限は内径の半分(URI_LUNGE_MAX_FRAC)——「懐が安全」がこの技の主題なので、詰めた後も懐を残す。
    if (!isSwordLungeLive(uri.bossLunge, 'sweep', newGameTime)
      && (uri.bossStateUntil ?? newGameTime) - newGameTime <= AN_C.lungeLeadMs) {
      const lfx = uri.aiFromX ?? ucx, lfy = uri.aiFromY ?? ucy;
      const innerR = Math.hypot(lfx - ucx, lfy - ucy); // = uriSweepInnerRadius(phase)(ロック時に焼いた値)
      const planned = planSwordLunge(
        'sweep', ucx, ucy, lfx, lfy,
        UR_T.lunge.standoffPx, innerR * UR_T.lunge.maxFrac,
        newGameTime, AN_C.lungeLeadMs + UR_T.sweep.active,
      );
      if (planned !== null) patch.bossLunge = planned;
    }
    const liveLunge = patch.bossLunge ?? uri.bossLunge;
    if (isSwordLungeLive(liveLunge, 'sweep', newGameTime)) {
      const lc = swordLungeCenterAt(liveLunge, newGameTime);
      patch.x = lc.x - uri.width / 2; patch.y = lc.y - uri.height / 2;
    }
    const { overlap, counterActive } = bodyOverlapNow(uri);
    // AI_HUMANIZE.md B2 ★未決#14(社長裁定2026-09-02=(a)): 図形は episodeShape.ts へ1本化
    // (記録側・再生側が同じ関数=数値の複製なし)。'uri:sweep-windup' はlive 16州の1つ=null化しない。
    const uriSweepBand: CounterReachShape = episodeShapeFor('uri', 'sweep-windup', uri) ?? { kind: 'body' };
    if (overlap && counterActive) {
      // ★検収是正(§1-0例外・中6): 溜め中カウンター成立による州中断もコマを確定する(T=満了予定時刻)。
      settleUriHabit('sweep-windup', uriSweepBand, uri.bossStateUntil ?? newGameTime);
      uriCounterHit(ucx, ucy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
    } else if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      // research/AI_HUMANIZE.md B1(コマ台帳・記録専用・挙動不変): 州満了=帯(実行と同じaiFrom/aiTarget
      // ×UR_T.sweep.halfWidth。始点は既にロック時に内径ぶん前へ出してある=実行のカプセルと同一)。
      settleUriHabit('sweep-windup', uriSweepBand, newGameTime);
      patch.bossState = 'sweep'; patch.bossStateUntil = newGameTime + UR_T.sweep.active;
      sfx.sweep(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
      // ★社長指示2026-11-30「HPが半分以下になると、全ての薙ぎ払い系の技にこの火の床が追加される」:
      //   判定の帯(内径の外=aiFrom→aiTarget)に沿って、斬撃が当たる瞬間から始まり→終わりの順に炎を置く。
      if (uriSweepFlamesEnabled(healthFrac)) {
        patch.uriFlamePlan = planUriSweepFlames(uri.aiFromX ?? ucx, uri.aiFromY ?? ucy, uri.aiTargetX ?? ucx, uri.aiTargetY ?? ucy, UR_T.sweep.active);
        patch.uriFlamePlanAt = newGameTime;
      }
    }
  } else if (st === 'sweep') {
    // ★踏み込みの続き(v0.25.3524): 溜めの終盤で始めた1本の動きを振り切りまで出し切る。
    if (isSwordLungeLive(uri.bossLunge, 'sweep', newGameTime)) {
      const lc = swordLungeCenterAt(uri.bossLunge, newGameTime);
      patch.x = lc.x - uri.width / 2; patch.y = lc.y - uri.height / 2;
    }
    // 始点(aiFromX/Y)は溜め開始時に既に内径ぶん前へ出してある(通常のカプセル判定=distToSegment)。
    const fx0 = uri.aiFromX ?? ucx, fy0 = uri.aiFromY ?? ucy, tx0 = uri.aiTargetX ?? ucx, ty0 = uri.aiTargetY ?? ucy;
    const pr = Math.max(player.width, player.height) / 2;
    let countered = false;
    if (distToBandRect({ x: pcx, y: pcy }, { x: fx0, y: fy0 }, { x: tx0, y: ty0 }, UR_T.sweep.halfWidth) <= pr
      && !shieldGuardsPlayerLine(ucx, ucy, 'uri')) { // research/SHIELD_BLOCK.md §1-1: 大薙ぎの起点=ウリの中心の影なら盾が防ぐ(カウンター判定より前)
      const cp = useGameStore.getState().player;
      if (isCounterActive(cp, Date.now())) { uriCounterHit(pcx, pcy); countered = true; /* v0.25.3128(案A): カウンター成立で**技を中断**。判定が出続ける技は毎フレーム範囲内を見るので、止めない限り窓の間ずっと成立し続けていた(旧 countered は「今フレームは硬直へ進めない」だけだった)。 */ patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri); }
      else {
        const died = useGameStore.getState().damagePlayer(uri.damage, `${enemyDeathLabel(uri.type)}の大薙ぎ`, pcx, pcy, undefined, undefined, 'uri-sweep', undefined, uri.id); // G4a計測タグ(記録専用) / 末尾=被弾反撃の相手
        if (died) onPlayerDeath(pcx, pcy);
      }
    }
    // ★写し修正(2026-08-27裁定「はい」): 守護霊も同じ帯で判定時置換(プレイヤー優先)。
    if (!countered) {
      const gb = ghostAllyBodyFor(uri.id);
      if (gb && distToBandRect({ x: gb.x, y: gb.y }, { x: fx0, y: fy0 }, { x: tx0, y: ty0 }, UR_T.sweep.halfWidth) <= gb.r
        && fireGhostStrikeCounter(uri, gb.x, gb.y, sfx)) {
        countered = true;
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
      }
    }
    // research/MUTANT_HERO.md §4-2: 同じ形で守護霊と英雄にも当てる(プレイヤーの判定は不変・プレイヤーの被弾/カウンターに関係なく毎回)。
    hitOthers(countered, { kind: 'capsule', fx: fx0, fy: fy0, tx: tx0, ty: ty0, hw: UR_T.sweep.halfWidth }, uri.damage, uri.id, 'uri-sweep');
    if (!countered && newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'sweep-recover'; patch.bossStateUntil = newGameTime + choreographyRecoverMs(UR_T.sweep.recover, (uri.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'sweep-recover') {
    const { overlap, counterActive } = bodyOverlapNow(uri);
    if (overlap && counterActive) {
      uriCounterHit(ucx, ucy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
    } else if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, uri);
    }
  } else if (st === 'downslash-windup') {
    const { overlap, counterActive } = bodyOverlapNow(uri);
    // AI_HUMANIZE.md B2 ★未決#14(社長裁定2026-09-02=(a)): 図形は episodeShape.ts へ1本化。
    const uriDownslashBand: CounterReachShape = episodeShapeFor('uri', 'downslash-windup', uri) ?? { kind: 'body' };
    if (overlap && counterActive) {
      // ★検収是正(§1-0例外・中6): 溜め中カウンター成立による州中断もコマを確定する(T=満了予定時刻)。
      settleUriHabit('downslash-windup', uriDownslashBand, uri.bossStateUntil ?? newGameTime);
      uriCounterHit(ucx, ucy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
    } else if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      // research/AI_HUMANIZE.md B1(コマ台帳・記録専用・挙動不変): 州満了=帯(実行と同じaiFrom/aiTarget
      // ×UR_T.downslash.halfWidth)。
      settleUriHabit('downslash-windup', uriDownslashBand, newGameTime);
      patch.bossState = 'downslash'; patch.bossStateUntil = newGameTime + UR_T.downslash.active;
      sfx.sweep(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
    }
  } else if (st === 'downslash') {
    const fx0 = uri.aiFromX ?? ucx, fy0 = uri.aiFromY ?? ucy, tx0 = uri.aiTargetX ?? ucx, ty0 = uri.aiTargetY ?? ucy;
    const pr = Math.max(player.width, player.height) / 2;
    let countered = false;
    if (distToBandRect({ x: pcx, y: pcy }, { x: fx0, y: fy0 }, { x: tx0, y: ty0 }, UR_T.downslash.halfWidth) <= pr
      && !shieldGuardsPlayerLine(ucx, ucy, 'uri')) { // research/SHIELD_BLOCK.md §1-1: 振り下ろしの起点=ウリの中心の影なら盾が防ぐ
      const cp = useGameStore.getState().player;
      if (isCounterActive(cp, Date.now())) { uriCounterHit(pcx, pcy); countered = true; /* v0.25.3128(案A): カウンター成立で**技を中断**。判定が出続ける技は毎フレーム範囲内を見るので、止めない限り窓の間ずっと成立し続けていた(旧 countered は「今フレームは硬直へ進めない」だけだった)。 */ patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri); }
      else {
        const died = useGameStore.getState().damagePlayer(uri.damage, `${enemyDeathLabel(uri.type)}の振り下ろし`, pcx, pcy, undefined, undefined, 'uri-downslash', undefined, uri.id); // G4a計測タグ(記録専用) / 末尾=被弾反撃の相手
        if (died) onPlayerDeath(pcx, pcy);
      }
    }
    // ★写し修正(2026-08-27裁定「はい」): 守護霊も同じ帯で判定時置換(プレイヤー優先)。
    if (!countered) {
      const gb = ghostAllyBodyFor(uri.id);
      if (gb && distToBandRect({ x: gb.x, y: gb.y }, { x: fx0, y: fy0 }, { x: tx0, y: ty0 }, UR_T.downslash.halfWidth) <= gb.r
        && fireGhostStrikeCounter(uri, gb.x, gb.y, sfx)) {
        countered = true;
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
      }
    }
    // research/MUTANT_HERO.md §4-2: 同じ形で守護霊と英雄にも当てる(プレイヤーの判定は不変・プレイヤーの被弾/カウンターに関係なく毎回)。
    hitOthers(countered, { kind: 'capsule', fx: fx0, fy: fy0, tx: tx0, ty: ty0, hw: UR_T.downslash.halfWidth }, uri.damage, uri.id, 'uri-downslash');
    if (!countered && newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'downslash-recover'; patch.bossStateUntil = newGameTime + choreographyRecoverMs(UR_T.downslash.recover, (uri.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'downslash-recover') {
    const { overlap, counterActive } = bodyOverlapNow(uri);
    if (overlap && counterActive) {
      uriCounterHit(ucx, ucy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
    } else if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, uri);
    }
  } else if (st === 'thrust-windup') {
    const { overlap, counterActive } = bodyOverlapNow(uri);
    if (overlap && counterActive) {
      uriCounterHit(ucx, ucy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
    } else if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'thrust'; patch.bossStateUntil = newGameTime + UR_T.thrust.moveMs + UR_T.thrust.strikeMs;
      patch.aiStartedAt = newGameTime;
      sfx.thrust(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
    }
  } else if (st === 'thrust') {
    const fx0 = uri.aiFromX ?? ucx, fy0 = uri.aiFromY ?? ucy, tx0 = uri.aiTargetX ?? ucx, ty0 = uri.aiTargetY ?? ucy;
    // ★v0.25.3197(社長指示「ウリの突進もミゲル同様にカウンターしても事故るので、ノックバックさせて」):
    // ミゲル dashCountered と同型。①中断 ②来た方向へ弾き返す(プレイヤー中心から突進方向の逆へ150px)
    // ③アリーナ内クランプ。
    const thrustCountered = (hx: number, hy: number): void => {
      if (uriCounterHit(hx, hy)) { patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri); return; } // 居合一閃: 弾き返さない(§5-5 の 2)
      let bdx = tx0 - fx0, bdy = ty0 - fy0;
      const bl = Math.hypot(bdx, bdy) || 1; bdx /= bl; bdy /= bl;
      const pushed = clampArena(pcx - bdx * AN_C.dashCounterPushbackPx, pcy - bdy * AN_C.dashCounterPushbackPx);
      patch.x = pushed.x - uri.width / 2; patch.y = pushed.y - uri.height / 2;
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
    };
    // ★突進の通過中もカウンターを取れる(ミゲルv0.25.3195と同じ「素通り」対策)。
    {
      const { overlap, counterActive } = bodyOverlapNow(uri);
      if (overlap && counterActive) {
        thrustCountered(ucx, ucy);
        applyPatch(uri.id, patch);
        return;
      }
    }
    const elapsed = newGameTime - (uri.aiStartedAt ?? newGameTime);
    const moveT = Math.max(0, Math.min(1, elapsed / UR_T.thrust.moveMs));
    const nx = fx0 + (tx0 - fx0) * moveT, ny = fy0 + (ty0 - fy0) * moveT;
    patch.x = nx - uri.width / 2; patch.y = ny - uri.height / 2;
    let countered = false;
    if (elapsed >= UR_T.thrust.moveMs) {
      let dirx = tx0 - fx0, diry = ty0 - fy0; const dl = Math.hypot(dirx, diry) || 1; dirx /= dl; diry /= dl;
      const sx = nx, sy = ny, ex = nx + dirx * UR_T.thrust.range, ey = ny + diry * UR_T.thrust.range;
      const pr = Math.max(player.width, player.height) / 2;
      if (distToBandRect({ x: pcx, y: pcy }, { x: sx, y: sy }, { x: ex, y: ey }, UR_T.thrust.halfWidth) <= pr
        && !shieldGuardsPlayerLine(sx, sy, 'uri')) { // research/SHIELD_BLOCK.md §1-1: 突きの起点=ウリの中心(sx,sy)の影なら盾が防ぐ
        const cp = useGameStore.getState().player;
        if (isCounterActive(cp, Date.now())) {
          thrustCountered((sx + ex) / 2, (sy + ey) / 2); countered = true;
        }
        else {
          const died = useGameStore.getState().damagePlayer(uri.damage, `${enemyDeathLabel(uri.type)}の踏み込み突き`, pcx, pcy, undefined, undefined, 'uri-thrust', undefined, uri.id); // G4a計測タグ(記録専用) / 末尾=被弾反撃の相手
          if (died) onPlayerDeath(pcx, pcy);
        }
      }
      // ★写し修正(2026-08-27裁定「はい」): 突きカプセルを守護霊でも同じ幾何で判定時置換(プレイヤー優先)。
      if (!countered) {
        const gb = ghostAllyBodyFor(uri.id);
        if (gb && distToBandRect({ x: gb.x, y: gb.y }, { x: sx, y: sy }, { x: ex, y: ey }, UR_T.thrust.halfWidth) <= gb.r
          && fireGhostStrikeCounter(uri, gb.x, gb.y, sfx)) {
          countered = true;
          patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
        }
      }
      // research/MUTANT_HERO.md §4-2: 同じ形で守護霊と英雄にも当てる(プレイヤーの判定は不変・プレイヤーの被弾/カウンターに関係なく毎回)。
      hitOthers(countered, { kind: 'capsule', fx: sx, fy: sy, tx: ex, ty: ey, hw: UR_T.thrust.halfWidth }, uri.damage, uri.id, 'uri-thrust');
    }
    if (!countered && newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'thrust-recover'; patch.bossStateUntil = newGameTime + choreographyRecoverMs(UR_T.thrust.recover, (uri.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'thrust-recover') {
    const { overlap, counterActive } = bodyOverlapNow(uri);
    if (overlap && counterActive) {
      uriCounterHit(ucx, ucy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
    } else if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, uri);
    }
  } else if (st === 'firering-retreat') {
    // 一番近い縁へ後ろ向きに下がる(加減速つき)。判定なし・カウンターなし。
    const fx0 = uri.aiFromX ?? ucx, fy0 = uri.aiFromY ?? ucy, tx0 = uri.aiTargetX ?? ucx, ty0 = uri.aiTargetY ?? ucy;
    const k = uriRetreatEase((newGameTime - (uri.aiStartedAt ?? newGameTime)) / URI_FIRE.retreatMs);
    patch.x = fx0 + (tx0 - fx0) * k - uri.width / 2; patch.y = fy0 + (ty0 - fy0) * k - uri.height / 2;
    if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.x = tx0 - uri.width / 2; patch.y = ty0 - uri.height / 2;
      patch.bossState = 'firering-orbit'; patch.bossStateUntil = newGameTime + URI_FIRE.orbitMs;
      patch.aiStartedAt = newGameTime;
      patch.uriFlamePlan = planUriRingFlames(uHomeX, uHomeY, uri.uriFireRingTheta0 ?? 0, uri.uriFireRingDir ?? 1);
      patch.uriFlamePlanAt = newGameTime;
      sfx.dashSlash(); // 走り出し(既存SEの流用)
    }
  } else if (st === 'firering-orbit') {
    // 縁に沿って1周(台形の速さ=加速→巡航→減速)。本体の接触なし(combatTick が州で外す)。
    const u = (newGameTime - (uri.aiStartedAt ?? newGameTime)) / URI_FIRE.orbitMs;
    const pos = uriOrbitPosition(uHomeX, uHomeY, maxR, uri.uriFireRingTheta0 ?? 0, uri.uriFireRingDir ?? 1, Math.min(1, u));
    patch.x = pos.x - uri.width / 2; patch.y = pos.y - uri.height / 2;
    if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'firering-recover';
      // 硬直は大薙ぎの硬直と同じ値(既存の硬直の流用)。体当てでカウンターできる(ほかの硬直と同じ)。
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(UR_T.sweep.recover, (uri.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'firering-recover') {
    // 硬直はウリのほかの硬直と同じ「カウンターできる隙」(区分の仕様)。後退・周回の州は判定なし=ここだけ。
    const { overlap, counterActive } = bodyOverlapNow(uri);
    if (overlap && counterActive) {
      uriCounterHit(ucx, ucy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
    } else if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, uri);
    }
  } else if (st === 'bolt-windup') {
    const { overlap, counterActive } = bodyOverlapNow(uri);
    if (overlap && counterActive) {
      uriCounterHit(ucx, ucy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
    } else if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'bolt'; patch.bossStateUntil = newGameTime + AN_C.burst.shots * AN_C.burst.gapMs;
      s.uri.nextShotAt = newGameTime; s.uri.shots = 0;
    }
  } else if (st === 'bolt') {
    if (s.uri.shots < AN_C.burst.shots && newGameTime >= s.uri.nextShotAt) {
      const aim = uriLockedAim();
      useGameStore.getState().addProjectile(createEnemyProjectile(uri, player, aim.x, aim.y));
      sfx.shot(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
      s.uri.shots += 1; s.uri.nextShotAt = newGameTime + AN_C.burst.gapMs;
    }
    if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'bolt-recover'; patch.bossStateUntil = newGameTime + choreographyRecoverMs(UR_T.bolt.recover, (uri.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'bolt-recover') {
    const { overlap, counterActive } = bodyOverlapNow(uri);
    if (overlap && counterActive) {
      uriCounterHit(ucx, ucy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, uri);
    } else if (newGameTime >= (uri.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, uri);
    }
  } else {
    patch.bossState = 'chase'; patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  }
  // 炎を置いている技(周回/大薙ぎの斬撃)が途切れたら、まだ置いていない炎は捨てる(止まった所から先へは燃え広がらない)。
  {
    const finalSt = patch.bossState ?? st;
    const pendingPlan = 'uriFlamePlan' in patch ? patch.uriFlamePlan : uri.uriFlamePlan;
    if (finalSt !== 'firering-orbit' && finalSt !== 'sweep' && (pendingPlan?.length ?? 0) > 0) patch.uriFlamePlan = undefined;
  }

  applyPatch(uri.id, patch);
};

// ============================================================================================
// --- スリィエル(§6.28-18 バッチM62・新規) ----------------------------------------------------
// ============================================================================================
const surielHoverPoint = (scx: number, scy: number): { x: number; y: number } =>
  ({ x: scx + SR_T.ring.hoverOffsetX, y: scy + SR_T.ring.hoverOffsetY });

const surielRingDeployed = (ringX: number | undefined, ringY: number | undefined, scx: number, scy: number): boolean => {
  if (ringX === undefined || ringY === undefined) return false;
  const hp = surielHoverPoint(scx, scy);
  return Math.hypot(ringX - hp.x, ringY - hp.y) > SR_T.ring.deployThreshold;
};

export const runSurielTick = (
  suriel: Enemy, s: AngelBossState, newGameTime: number, deltaTime: number, moveSpeedMult: number,
  sfx: AngelSfx, onPlayerDeath: (x: number, y: number) => void,
): void => {
  void s;
  const store = useGameStore.getState();
  const player = store.player;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const scx = suriel.x + suriel.width / 2, scy = suriel.y + suriel.height / 2;
  const bossMoveDt = deltaTime * moveSpeedMult;
  const sHomeX = suriel.homeX ?? scx, sHomeY = suriel.homeY ?? scy;
  const maxR = GATE_ARENA_RADIUS - MIGUEL_ORBIT_MARGIN - suriel.height / 2;
  const st = suriel.bossState ?? 'chase';
  const patch: Partial<Enemy> = {};

  const healthFrac = suriel.maxHealth > 0 ? suriel.health / suriel.maxHealth : 1;
  const phase = phaseForHealth(healthFrac, [SURIEL_PHASE_HP_THRESHOLD]) as 1 | 2;
  patch.bossPhase = phase;
  patch.bossPhaseFlashUntil = phaseJustChanged(suriel.bossPhase, phase) ? newGameTime + ANGEL_PHASE_FLASH_MS : suriel.bossPhaseFlashUntil;

  const clampArena = (nx: number, ny: number): { x: number; y: number } => {
    const dx = nx - sHomeX, dy = ny - sHomeY;
    const dl = Math.hypot(dx, dy);
    if (dl > maxR) return { x: sHomeX + (dx / dl) * maxR, y: sHomeY + (dy / dl) * maxR };
    return { x: nx, y: ny };
  };
  const chaseMove = (rawSpd: number): void => {
    // ボスのクリ半減(社長指示v0.25.2422)。呼び出し側(<boss>.speed)を書き換えず、
    // **移動の入口1箇所**で掛ける=全ての chaseMove 呼び出しに漏れなく効く。
    const spd = rawSpd * bossSlowMult(suriel, newGameTime);
    const dx = pcx - scx, dy = pcy - scy;
    const dl = Math.hypot(dx, dy) || 1;
    const c = clampArena(scx + (dx / dl) * spd * bossMoveDt, scy + (dy / dl) * spd * bossMoveDt);
    patch.x = c.x - suriel.width / 2; patch.y = c.y - suriel.height / 2;
  };
  const surielCounterHit = (hx: number, hy: number, ghost?: GhostCounterFire): boolean => angelCounterHit(suriel, scx, hx, hy, sfx, ghost);
  // research/AI_HUMANIZE.md B1(コマ台帳・記録専用・挙動不変): 3つの溜め州(ring-beam-windup/
  // ring-spin-windup/sweep-windup)の州満了エッジで共通に呼ぶ。自然満了・カウンター中断(検収是正・
  // §1-0例外)の両方から同じヘルパを使うことで図形式のズレを起こさない。axisは呼び出し側が明示する
  // (ring-spin-windupは自分中心=軸を強制退化させる従来仕様があるため、suriel.aiFromX等へ暗黙に
  // フォールバックしない)。
  const settleSurielHabit = (
    state: string, liveShape: CounterReachShape, gameTimeForT: number,
    axisFromX: number, axisFromY: number, axisTargetX: number, axisTargetY: number,
  ): void => {
    settleEpisode({
      gameTime: gameTimeForT, enemyType: 'suriel', state,
      bcx: scx, bcy: scy, pcx, pcy,
      aiFromX: axisFromX, aiFromY: axisFromY, aiTargetX: axisTargetX, aiTargetY: axisTargetY,
      bossRect: { x: suriel.x, y: suriel.y, width: suriel.width, height: suriel.height },
      liveShape,
      playerHealth: player.health, playerMaxHealth: player.maxHealth,
      lastDamagedAtGame: player.lastDamagedAtGame,
    });
  };
  // AI_HUMANIZE.md B2 ★未決#14(社長裁定2026-09-02=(a)): ring-beam-windupの帯(1本目だけ。2本目は settleRing2 が自分の時刻で確定する)
  // は episodeShape.ts の episodeShapeFor へ1本化した(旧 surielRingBeamBands と同一式・数値の複製なし)。
  const surielRingBeamShape = (): CounterReachShape =>
    episodeShapeFor('suriel', 'ring-beam-windup', suriel) ?? { kind: 'body' };

  // --- 技の開始(begin*)。実戦の抽選(下のchase分岐)と ボスメーカーの▸個別再生が**同じ1本**を通る ---
  // 環の射出だけは「いまの環の位置」を起点に取るので、chase側で計算済みの待機点を渡す
  // (▸から直接始めた時は現在位置=同じ意味)。
  const beginSurielRingshot = (hoverX: number, hoverY: number): void => {
    patch.bossState = 'ring-move-windup'; patch.bossStateUntil = newGameTime + SR_T.ringshot.moveMs;
    patch.aiFromX = suriel.ringX ?? hoverX; patch.aiFromY = suriel.ringY ?? hoverY;
    // BOT_AND_GHOST.md §2.8 G2.5: 狙いロック(pcx/pcyの代わりにヘイト対象の中心)。
    const ringshotAim = resolveBossHateAim(suriel, { x: pcx, y: pcy }, store.summons, newGameTime);
    patch.aiTargetX = 2 * ringshotAim.x - scx; patch.aiTargetY = 2 * ringshotAim.y - scy; // 対象の反対側=挟む
    patch.aiStartedAt = newGameTime; patch.hateTarget = ringshotAim.side;
    // v0.25.3200(社長指示「後半武器が2つに増えるのであれば、レーザーも2つに増えて。配置を
    // それぞれ別の場所から狙ってくる感じ」): Phase2は2本目の環を**狙い点の周りへ90°回した別の場所**へ
    // 展開する(1本目=対象の反対側/2本目=横合い=別角度から挟む)。
    // 社長指示2026-11-30「2本目を0.5秒タイミングずらして」: 2本目の展開・溜め・判定は全部 SURIEL_RING2_DELAY_MS
    // 遅れる(時刻は surielRingshotTimes)。展開先と始点は技の開始時に決めておく(1本目の州が進むと aiTarget が
    // ビームのロック点へ書き換わるため)。始点=2本目のいまの位置(遅れて動き出すまでその場に留まる)。
    if (surielRingCount(phase) === 2) {
      // 旧式(ring-move-windup 内の毎tick計算)と同じ: rv=1本目の到達点−狙い点(=狙い点−本体中心)、2本目=狙い点+rvを+90°。
      const rvx = ringshotAim.x - scx, rvy = ringshotAim.y - scy;
      patch.surielRing2 = {
        fromX: suriel.ring2X ?? patch.aiFromX, fromY: suriel.ring2Y ?? patch.aiFromY,
        toX: ringshotAim.x - rvy, toY: ringshotAim.y + rvx,
      };
    } else {
      patch.surielRing2 = undefined;
    }
  };
  const beginSurielRingspin = (): void => {
    patch.bossState = 'ring-spin-windup'; patch.bossStateUntil = newGameTime + SR_T.ringspin.windup;
  };
  const beginSurielSweep = (): void => {
    patch.bossState = 'sweep-windup'; patch.bossStateUntil = newGameTime + SR_T.sweep.windup;
    // BOT_AND_GHOST.md §2.8 G2.5: 狙いロック(pcx/pcyの代わりにヘイト対象の中心)。
    const sweepAim = resolveBossHateAim(suriel, { x: pcx, y: pcy }, store.summons, newGameTime);
    patch.hateTarget = sweepAim.side;
    const ddl = Math.hypot(sweepAim.x - scx, sweepAim.y - scy) || 1; const dirx = (sweepAim.x - scx) / ddl, diry = (sweepAim.y - scy) / ddl;
    patch.aiFromX = scx; patch.aiFromY = scy;
    patch.aiTargetX = scx + dirx * SR_T.sweep.range; patch.aiTargetY = scy + diry * SR_T.sweep.range;
  };
  const beginSurielGaze = (): void => {
    s.suriel.gazeShots = 1; // ★v0.25.3590: 10連射の1発目
    patch.bossState = 'gaze-windup'; patch.bossStateUntil = newGameTime + SR_T.gaze.windup;
    const gazeAim = resolveBossHateAim(suriel, { x: pcx, y: pcy }, store.summons, newGameTime);
    patch.aiTargetX = gazeAim.x; patch.aiTargetY = gazeAim.y; patch.hateTarget = gazeAim.side;
  };
  // 四重の金環(社長指示2026-11-30): 4周の形は技の開始時に決める(本体は技の間その場に留まる)。
  // 環の回り始めの角度=いまの相手の方向(4周とも同じ角度から回り、同じ角度で止まる=次の周へは半径方向に移る)。
  const beginSurielQuadring = (): void => {
    const hp = surielHoverPoint(scx, scy);
    const laps = surielQuadLaps(scx, scy, sHomeX, sHomeY, GATE_ARENA_RADIUS, SR_T.ringspin.radius, SR_T.quadring.halfWidth);
    patch.surielQuad = {
      laps, lap: 0,
      // 1周目は相手の方向から、2周目以降は前の周の終点に一番近い点から回り始める(周ごとに向きが反転)。
      startAngs: surielQuadStartAngles(laps, Math.atan2(pcy - scy, pcx - scx)),
      fromX: suriel.ringX ?? hp.x, fromY: suriel.ringY ?? hp.y,
    };
    patch.bossState = 'quadring-windup'; patch.bossStateUntil = newGameTime + SR_T.quadring.windup;
    patch.surielQuadReadyAt = newGameTime + SURIEL_QUADRING_CD_MS * freshCritCdMult(suriel.id, newGameTime);
  };
  /** 選ばれた技を始める(予告SEは全技共通=旧実装のとおり分岐の手前で1回)。 */
  const startSurielMove = (k: AngelMoveKey): void => {
    sfx.alert();
    markNewMove(patch, k === 'sr-quadring', newGameTime);
    const hp0 = surielHoverPoint(scx, scy);
    if (k === 'sr-ringshot') beginSurielRingshot(hp0.x, hp0.y);
    else if (k === 'sr-ringspin') beginSurielRingspin();
    else if (k === 'sr-sweep') beginSurielSweep();
    else if (k === 'sr-quadring') beginSurielQuadring();
    else beginSurielGaze();
  };

  // ---- 環の射出 Phase2 の2本目(社長指示2026-11-30「2本目を0.5秒タイミングずらして出現させて」) ----
  // 2本目の時刻は技の開始(aiStartedAt)から surielRingshotTimes(…, SURIEL_RING2_DELAY_MS) で決まる=1本目の州の
  // 進み方に引きずられない。予告(pixiScene)も同じ関数を読む=「予告が消え切る=判定が始まる」が2本目自身の時刻で揃う。
  // 狙い(ロック点)は1本目と同じ点(aiTargetX/Y)=挟み撃ちの形を保つ(1本目のロックは2本目の溜めより前に済んでいる)。
  const r2 = suriel.surielRing2;
  const r2Times = r2
    ? surielRingshotTimes(suriel.aiStartedAt ?? newGameTime, SR_T.ringshot.moveMs, SR_T.ringshot.beamWindup, SR_T.ringshot.active, SURIEL_RING2_DELAY_MS)
    : null;
  /** 2本目の環の位置(遅れて動き出すまで始点に留まる→展開先へ直線で移る→展開先に留まる)。 */
  const placeRing2 = (): void => {
    if (!r2 || !r2Times) return;
    const t2 = Math.max(0, Math.min(1, (newGameTime - r2Times.moveStart) / SR_T.ringshot.moveMs));
    patch.ring2X = r2.fromX + (r2.toX - r2.fromX) * t2; patch.ring2Y = r2.fromY + (r2.toY - r2.fromY) * t2;
  };
  /** 2本目の判定が出ている間か。 */
  const ring2Live = (): boolean => r2Times !== null && newGameTime >= r2Times.activeStart && newGameTime < r2Times.activeEnd;
  /**
   * research/AI_HUMANIZE.md B1(コマ台帳・記録専用・品質監査A-3): 2本目の溜めの満了(=2本目の判定の始まりを
   * またいだ最初のフレーム)に、**2本目の帯1本だけ**でコマを確定する(1本目は ring-beam-windup の満了で確定済み)。
   * 中断(force)の時は T=2本目の判定の始まり(他の溜めの中断と同じ)。1技1回。
   */
  const settleRing2 = (force: boolean): void => {
    if (!r2 || !r2Times || s.suriel.ring2SettledFor === suriel.aiStartedAt) return;
    if (!force && newGameTime < r2Times.activeStart) return;
    s.suriel.ring2SettledFor = suriel.aiStartedAt;
    const tx0 = suriel.aiTargetX ?? scx, ty0 = suriel.aiTargetY ?? scy;
    let dx = tx0 - r2.toX, dy = ty0 - r2.toY; const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    settleSurielHabit(
      'ring-beam-windup',
      { kind: 'band', bands: [{ fx: r2.toX, fy: r2.toY, tx: r2.toX + dx * SR_T.beam.range, ty: r2.toY + dy * SR_T.beam.range, halfWidth: SR_T.beam.halfWidth }] },
      force ? r2Times.activeStart : newGameTime, r2.toX, r2.toY, tx0, ty0,
    );
  };
  /**
   * 2本目のビームの判定(判定・威力・カウンターとも1本目と同一。二重ヒットは被弾i-frameが吸収)。
   * カウンター成立なら技を中断して true。
   */
  const fireRing2Beam = (srShield: ReturnType<typeof currentFriendlyShield>, pr: number): boolean => {
    if (!r2 || !ring2Live()) return false;
    if (s.suriel.ring2SfxFor !== suriel.aiStartedAt) { s.suriel.ring2SfxFor = suriel.aiStartedAt; sfx.beam(semitoneRate(SURIEL_RING2_PITCH_SEMITONES)); }
    const tx0 = suriel.aiTargetX ?? scx, ty0 = suriel.aiTargetY ?? scy;
    const f2x = r2.toX, f2y = r2.toY;
    let countered = false;
    let d2x = tx0 - f2x, d2y = ty0 - f2y; const dl2 = Math.hypot(d2x, d2y) || 1; d2x /= dl2; d2y /= dl2;
    const full2x = f2x + d2x * SR_T.beam.range, full2y = f2y + d2y * SR_T.beam.range;
    const srSplit2 = srShield ? splitBeamAtShield(f2x, f2y, full2x, full2y, SR_T.beam.halfWidth, srShield, true) : null; // 2本目も盾が壁
    const reaches2 = (x: number, y: number, r: number): boolean =>
      srSplit2 ? beamStripsHit(srSplit2.strips, x, y, r, false)
        : distToSegment({ x, y }, { x: f2x, y: f2y }, { x: full2x, y: full2y }) <= SR_T.beam.halfWidth + r;
    if (srSplit2 && srShield) noteShieldBeam(srShield, srSplit2, deltaTime, suriel);
    if (reaches2(pcx, pcy, pr)) {
      const cp2 = useGameStore.getState().player;
      if (isCounterActive(cp2, Date.now())) {
        surielCounterHit(pcx, pcy); countered = true;
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
      } else {
        const died = useGameStore.getState().damagePlayer(suriel.damage, `${enemyDeathLabel(suriel.type)}の環の射出`, pcx, pcy, undefined, undefined, 'suriel-ring', undefined, undefined, { type: suriel.type, id: suriel.id }); // G4a計測タグ(記録専用)
        if (died) onPlayerDeath(pcx, pcy);
      }
    }
    // ★写し修正(2026-08-27裁定「はい」): 2本目のビームも守護霊で同じ判定時置換(プレイヤー優先)。
    if (!countered) {
      const gb = ghostAllyBodyFor(suriel.id);
      if (gb && reaches2(gb.x, gb.y, gb.r) && fireGhostStrikeCounter(suriel, gb.x, gb.y, sfx)) {
        countered = true;
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
      }
    }
    // research/MUTANT_HERO.md §4-2: 同じ形で守護霊と英雄にも当てる。
    hitOthers(countered, { kind: 'test', hits: (hx, hy, hr) => reaches2(hx, hy, hr), fx: f2x, fy: f2y }, suriel.damage, suriel.id, 'suriel-ring');
    return countered;
  };

  const deployed = surielRingDeployed(suriel.ringX, suriel.ringY, scx, scy);

  const surielFull = suriel.bossFullStunUntil !== undefined && newGameTime < suriel.bossFullStunUntil;
  let sGhostFire: GhostCounterFire | null = null;
  if (surielFull) {
    patch.bossState = 'chase'; patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  } else if (!(st === 'ring2-tail' && !ring2Live()) && st !== 'quadring-spin' && (sGhostFire = takeGhostAngelCounter(suriel)) !== null) {
    // v0.25.2480: 守護霊カウンター成立(効果=プレイヤー成立の各州分岐と同一のchase復帰)。
    // ring2-tail は2本目の判定が出ている間だけ成立する(2本目の溜めの間は1本目の溜めと同じく不成立=2巡目監査A-2)。
    // quadring-spin(四重の金環の周回)は本体の重なりでは成立させない=金環に重なった時だけ(州の分岐の
    // fireGhostStrikeCounter が金環の判定で成立させる・社長指示2026-11-30「金環に当たり判定」)。
    surielCounterHit(scx, scy, sGhostFire);
    patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
  } else if (takeAngelPlay(suriel, 'suriel', startSurielMove)) {
    // ボスメーカー ▸(通常プレイでは要求箱が常に null なのでここへは来ない)。
  } else if (st === 'chase') {
    chaseMove(suriel.speed);
    // 環を頭上へ戻す(未展開の間・展開中は次の技が動かすまでそのまま=「離れている間だけ使う」判定の土台)。
    const hp = surielHoverPoint(scx, scy);
    const rx = suriel.ringX ?? hp.x, ry = suriel.ringY ?? hp.y;
    const rdx = hp.x - rx, rdy = hp.y - ry; const rdl = Math.hypot(rdx, rdy);
    if (rdl > 1) {
      const step = Math.min(rdl, SR_T.ring.returnSpeed * bossMoveDt);
      patch.ringX = rx + (rdx / rdl) * step; patch.ringY = ry + (rdy / rdl) * step;
    } else {
      patch.ringX = hp.x; patch.ringY = hp.y;
    }
    if (newGameTime >= (suriel.bossNextActionAt ?? 0)) {
      const dist = Math.hypot(pcx - scx, pcy - scy);
      const quadReady = newGameTime >= (suriel.surielQuadReadyAt ?? 0);
      const scripted = chooseScriptMove(suriel, 'suriel', phase, () => pickSurielMove(dist, deployed, Math.random, quadReady,
        newMoveHistoryFor(suriel, patch, true, newGameTime)));
      const move = scripted.move;
      patch.bossScriptQueue = scripted.remaining;
      if (move) {
        startSurielMove(
          move === 'ringshot' ? 'sr-ringshot'
            : move === 'ringspin' ? 'sr-ringspin'
              : move === 'sweep' ? 'sr-sweep'
                : move === 'quadring' ? 'sr-quadring' : 'sr-gaze',
        );
      }
    }
  } else if (st === 'ring-move-windup') {
    const { overlap, counterActive } = bodyOverlapNow(suriel);
    if (overlap && counterActive) {
      surielCounterHit(scx, scy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else {
      const fx0 = suriel.aiFromX ?? scx, fy0 = suriel.aiFromY ?? scy, tx0 = suriel.aiTargetX ?? scx, ty0 = suriel.aiTargetY ?? scy;
      const elapsed = newGameTime - (suriel.aiStartedAt ?? newGameTime);
      const t = Math.max(0, Math.min(1, elapsed / SR_T.ringshot.moveMs));
      patch.ringX = fx0 + (tx0 - fx0) * t; patch.ringY = fy0 + (ty0 - fy0) * t;
      // Phase2の2本目(展開先は技の開始時に surielRing2 へ決めてある・SURIEL_RING2_DELAY_MS 遅れて動く)。
      placeRing2();
      if (elapsed >= SR_T.ringshot.moveMs) {
        patch.bossState = 'ring-beam-windup';
        patch.bossStateUntil = newGameTime + SR_T.ringshot.beamWindup;
        patch.aiFromX = tx0; patch.aiFromY = ty0; // 環の到達点=ビームの起点
        // ロック(掟W4)。BOT_AND_GHOST.md §2.8 G2.5: pcx/pcyの代わりにヘイト対象の中心。
        const beamAim = resolveBossHateAim(suriel, { x: pcx, y: pcy }, store.summons, newGameTime);
        patch.aiTargetX = beamAim.x; patch.aiTargetY = beamAim.y; patch.hateTarget = beamAim.side;
      }
    }
  } else if (st === 'ring-beam-windup') {
    placeRing2();
    const { overlap, counterActive } = bodyOverlapNow(suriel);
    if (overlap && counterActive) {
      // ★検収是正(§1-0例外・中6): 溜め中カウンター成立による州中断もコマを確定する
      // (T=州の満了予定時刻のまま。天使系はここが無いと成立コマが構造的に1件も録れない)。
      settleSurielHabit(
        'ring-beam-windup', surielRingBeamShape(), suriel.bossStateUntil ?? newGameTime,
        suriel.aiFromX ?? scx, suriel.aiFromY ?? scy, suriel.aiTargetX ?? scx, suriel.aiTargetY ?? scy,
      );
      surielCounterHit(scx, scy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else if (newGameTime >= (suriel.bossStateUntil ?? 0)) {
      // research/AI_HUMANIZE.md B1(コマ台帳・記録専用・挙動不変): 州満了=ビームの帯('ring-active'で
      // 実際に判定する式と同一——起点=環の到達点[aiFrom]、向き=aiFrom→aiTarget、長さ=SR_T.beam.range)。
      // 帯は1本目だけ。2本目は settleRing2 が自分の時刻(2本目の判定の始まり)で確定する(社長指示2026-11-30「0.5秒ずらして」)。
      settleSurielHabit(
        'ring-beam-windup', surielRingBeamShape(), newGameTime,
        suriel.aiFromX ?? scx, suriel.aiFromY ?? scy, suriel.aiTargetX ?? scx, suriel.aiTargetY ?? scy,
      );
      patch.bossState = 'ring-active'; patch.bossStateUntil = newGameTime + SR_T.ringshot.active;
      sfx.beam(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
    }
  } else if (st === 'ring-active') {
    const fx0 = suriel.aiFromX ?? scx, fy0 = suriel.aiFromY ?? scy, tx0 = suriel.aiTargetX ?? scx, ty0 = suriel.aiTargetY ?? scy;
    let dirx = tx0 - fx0, diry = ty0 - fy0; const dl = Math.hypot(dirx, diry) || 1; dirx /= dl; diry /= dl;
    // research/SHIELD_BLOCK.md §2/§8(レーザー=壁・光線の幅): 光線(1本目・2本目)を味方の盾の影で割る。影の中央は盾の面で止まり、影の外の縁は全長のまま通る。
    // 割った帯の並びをプレイヤー・守護霊・英雄・軍人の全員に使う(先が丸い判定=distToSegment なので tipExt)。絵は pixiScene が同じ splitBeamAtShield で割る。盾が無ければ元のまま。
    const srShield = currentFriendlyShield();
    const fullEx = fx0 + dirx * SR_T.beam.range, fullEy = fy0 + diry * SR_T.beam.range;
    const srSplit1 = srShield ? splitBeamAtShield(fx0, fy0, fullEx, fullEy, SR_T.beam.halfWidth, srShield, true) : null;
    const ex = fullEx, ey = fullEy;
    const pr = Math.max(player.width, player.height) / 2;
    let countered = false;
    // 1本の光線の「相手(中心 x,y・半径 r)に届くか」。割れていれば割った帯の並び、割れていなければ元の線分±半幅。
    const srReaches = (sp: BeamShieldSplit | null, bfx: number, bfy: number, bex: number, bey: number, x: number, y: number, r: number): boolean =>
      sp ? beamStripsHit(sp.strips, x, y, r, false)
         : distToSegment({ x, y }, { x: bfx, y: bfy }, { x: bex, y: bey }) <= SR_T.beam.halfWidth + r;
    if (srSplit1 && srShield) noteShieldBeam(srShield, srSplit1, deltaTime, suriel); // 後ろに誰も居なくても毎秒10
    if (srReaches(srSplit1, fx0, fy0, ex, ey, pcx, pcy, pr)) {
      const cp = useGameStore.getState().player;
      if (isCounterActive(cp, Date.now())) { surielCounterHit(pcx, pcy); countered = true; /* v0.25.3128(案A): カウンター成立で**技を中断**。判定が出続ける技は毎フレーム範囲内を見るので、止めない限り窓の間ずっと成立し続けていた(旧 countered は「今フレームは硬直へ進めない」だけだった)。 */ patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel); }
      else {
        const died = useGameStore.getState().damagePlayer(suriel.damage, `${enemyDeathLabel(suriel.type)}の環の射出`, pcx, pcy, undefined, undefined, 'suriel-ring', undefined, undefined, { type: suriel.type, id: suriel.id }); // G4a計測タグ(記録専用)
        if (died) onPlayerDeath(pcx, pcy);
      }
    }
    // ★写し修正(2026-08-27裁定「はい」): 守護霊も同じビーム線分で判定時置換(1本目・プレイヤー優先)。
    if (!countered) {
      const gb = ghostAllyBodyFor(suriel.id);
      if (gb && srReaches(srSplit1, fx0, fy0, ex, ey, gb.x, gb.y, gb.r)
        && fireGhostStrikeCounter(suriel, gb.x, gb.y, sfx)) {
        countered = true;
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
      }
    }
    // research/MUTANT_HERO.md §4-2: 同じ形で守護霊と英雄にも当てる(プレイヤーの判定は不変・プレイヤーの被弾/カウンターに関係なく毎回)。
    hitOthers(countered, { kind: 'test', hits: (hx, hy, hr) => srReaches(srSplit1, fx0, fy0, ex, ey, hx, hy, hr), fx: fx0, fy: fy0 }, suriel.damage, suriel.id, 'suriel-ring');
    // v0.25.3200: Phase2の2本目のビーム(2本目の環→同じロック対象)。社長指示2026-11-30: 2本目は自分の時刻
    // (1本目+SURIEL_RING2_DELAY_MS)の間だけ判定する。1本目でカウンター中断されたら2本目も出さない。
    placeRing2();
    if (!countered) { settleRing2(false); countered = fireRing2Beam(srShield, pr); }
    // ★格闘の構えで受けられた光線はここで中断=満了と同じ処理で技の後の休みへ(research/BRAWLER.md §12-3d・社長指示2026-11-10)。カウンター成立(上)が同じ回にあればそちらが優先(今どおり)。
    if (!countered && (takeBrawlerBeamCut(suriel.id, newGameTime) || newGameTime >= (suriel.bossStateUntil ?? 0))) {
      if (r2Times && newGameTime < r2Times.activeEnd) {
        // 1本目は撃ち終わったが2本目がまだ(溜め中/発射中)=2本目が終わるまで技を続ける(社長指示2026-11-30)。
        patch.bossState = 'ring2-tail'; patch.bossStateUntil = r2Times.activeEnd;
      } else {
        patch.bossState = 'ring-recover'; patch.bossStateUntil = newGameTime + choreographyRecoverMs(SR_T.ringshot.recover, (suriel.bossScriptQueue?.length ?? 0) > 0);
      }
    }
  } else if (st === 'ring2-tail') {
    // 環の射出 Phase2: 1本目は撃ち終わり、2本目の溜め/発射だけが残っている間(社長指示2026-11-30)。
    placeRing2();
    let countered = false;
    if (!ring2Live()) {
      // 2本目の溜めの間は、他の溜めと同じく本体へのカウンターで技が止まる。
      const { overlap, counterActive } = bodyOverlapNow(suriel);
      if (overlap && counterActive) {
        settleRing2(true);
        surielCounterHit(scx, scy); countered = true;
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
      }
    }
    if (!countered) { settleRing2(false); countered = fireRing2Beam(currentFriendlyShield(), Math.max(player.width, player.height) / 2); }
    if (!countered && ((ring2Live() && takeBrawlerBeamCut(suriel.id, newGameTime)) || newGameTime >= (suriel.bossStateUntil ?? 0))) {
      patch.bossState = 'ring-recover'; patch.bossStateUntil = newGameTime + choreographyRecoverMs(SR_T.ringshot.recover, (suriel.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'ring-recover') {
    const { overlap, counterActive } = bodyOverlapNow(suriel);
    if (overlap && counterActive) {
      surielCounterHit(scx, scy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else if (newGameTime >= (suriel.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, suriel);
    }
  } else if (st === 'ring-spin-windup') {
    const { overlap, counterActive } = bodyOverlapNow(suriel);
    if (overlap && counterActive) {
      // ★検収是正(§1-0例外・中6): 溜め中カウンター成立による州中断もコマを確定する(T=満了予定時刻)。
      settleSurielHabit(
        'ring-spin-windup', episodeShapeFor('suriel', 'ring-spin-windup', suriel) ?? { kind: 'body' },
        suriel.bossStateUntil ?? newGameTime, scx, scy, scx, scy,
      );
      surielCounterHit(scx, scy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else if (newGameTime >= (suriel.bossStateUntil ?? 0)) {
      // research/AI_HUMANIZE.md B1(コマ台帳・記録専用・挙動不変): 州満了=自分中心円(実行'ring-spin'と
      // 同じSR_T.ringspin.radius)。自分中心=軸退化(posB固定0・§1-2のbm-whip360/mk-spin/bite と同型)。
      settleSurielHabit(
        'ring-spin-windup', episodeShapeFor('suriel', 'ring-spin-windup', suriel) ?? { kind: 'body' },
        newGameTime, scx, scy, scx, scy,
      );
      patch.bossState = 'ring-spin'; patch.bossStateUntil = newGameTime + SR_T.ringspin.active; patch.aiStartedAt = newGameTime;
      sfx.shot(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
    }
    patch.ringX = scx; patch.ringY = scy; // 回転斬りの前に環を本体へ引き寄せる(近接拒否の絵)
  } else if (st === 'ring-spin') {
    const spinT = (newGameTime - (suriel.aiStartedAt ?? newGameTime)) / 120;
    patch.ringX = scx + Math.cos(spinT) * SR_T.ringspin.radius;
    patch.ringY = scy + Math.sin(spinT) * SR_T.ringspin.radius;
    const pr = Math.max(player.width, player.height) / 2;
    let countered = false;
    if (Math.hypot(pcx - scx, pcy - scy) <= SR_T.ringspin.radius + pr
      && !shieldGuardsPlayerArea(scx, scy, 'suriel')) { // research/SHIELD_BLOCK.md §1(円): 回転の中心=スリエルから見て盾の影、かつ盾から 40px 以内なら防ぐ(カウンター判定より前)
      const cp = useGameStore.getState().player;
      if (isCounterActive(cp, Date.now())) { surielCounterHit(pcx, pcy); countered = true; /* v0.25.3128(案A): カウンター成立で**技を中断**。判定が出続ける技は毎フレーム範囲内を見るので、止めない限り窓の間ずっと成立し続けていた(旧 countered は「今フレームは硬直へ進めない」だけだった)。 */ patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel); }
      else {
        const died = useGameStore.getState().damagePlayer(suriel.damage, `${enemyDeathLabel(suriel.type)}の環の回転斬`, pcx, pcy, undefined, undefined, 'suriel-ring', undefined, suriel.id); // G4a計測タグ(記録専用・回転斬も環=1つの技) / 末尾=被弾反撃の相手(本体まわりの近接の回転斬。環の射出は飛び道具なので渡さない)
        if (died) onPlayerDeath(pcx, pcy);
      }
    }
    // ★写し修正(2026-08-27裁定「はい」): 守護霊も同じ回転円で判定時置換(プレイヤー優先)。
    if (!countered) {
      const gb = ghostAllyBodyFor(suriel.id);
      if (gb && Math.hypot(gb.x - scx, gb.y - scy) <= SR_T.ringspin.radius + gb.r
        && fireGhostStrikeCounter(suriel, gb.x, gb.y, sfx)) {
        countered = true;
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
      }
    }
    // research/MUTANT_HERO.md §4-2: 同じ形で守護霊と英雄にも当てる(プレイヤーの判定は不変・プレイヤーの被弾/カウンターに関係なく毎回)。
    hitOthers(countered, { kind: 'circle', cx: scx, cy: scy, r: SR_T.ringspin.radius }, suriel.damage, suriel.id, 'suriel-ring');
    if (!countered && newGameTime >= (suriel.bossStateUntil ?? 0)) {
      patch.bossState = 'ring-spin-recover'; patch.bossStateUntil = newGameTime + choreographyRecoverMs(SR_T.ringspin.recover, (suriel.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'ring-spin-recover') {
    const { overlap, counterActive } = bodyOverlapNow(suriel);
    if (overlap && counterActive) {
      surielCounterHit(scx, scy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else if (newGameTime >= (suriel.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, suriel);
    }
  } else if (st === 'quadring-windup') {
    // ---- 四重の金環(社長指示2026-11-30): 各周の溜め。1周目=技の溜め / 2〜4周目=周の間(この間に次の周の予告が流れる) ----
    const q = suriel.surielQuad;
    const lap = q?.laps[q.lap];
    if (!q || !lap) {
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else {
      const dur = q.lap === 0 ? SR_T.quadring.windup : SR_T.quadring.gapMs;
      const t = Math.max(0, Math.min(1, 1 - ((suriel.bossStateUntil ?? newGameTime) - newGameTime) / Math.max(1, dur)));
      if (q.lap === 0) {
        // 1周目の溜め: 環を回り始めの点へ運ぶ(慣性: 加速して減速して着く=1周目は止まった所から加速して回り出す)。
        const p0 = surielQuadLapPos(lap, 0, q.startAngs[0], 0);
        const e = 0.5 - 0.5 * Math.cos(Math.PI * t);
        patch.ringX = q.fromX + (p0.x - q.fromX) * e; patch.ringY = q.fromY + (p0.y - q.fromY) * e;
      } else {
        // 周の間: 前の周の終わりの速度を引き継いで次の周の回り始めへ入る(エルミート補間・判定の時刻は不変)。
        const gp = surielQuadGapPos(q.laps, q.startAngs, q.lap, t, SR_T.quadring.gapMs, SR_T.quadring.lapMs);
        patch.ringX = gp.x; patch.ringY = gp.y;
      }
      // research/AI_HUMANIZE.md B1(コマ台帳・記録専用): 周ごとの溜めの満了=その周の形(episodeShape の
      // suriel:quadring-windup)。中断・満了とも T=その周の判定の始まり(他の溜めと同じ)。
      const settleLap = (T: number): void => settleSurielHabit(
        'quadring-windup', episodeShapeFor('suriel', 'quadring-windup', suriel) ?? { kind: 'body' },
        T, lap.cx, lap.cy, lap.cx, lap.cy,
      );
      const { overlap, counterActive } = bodyOverlapNow(suriel);
      if (overlap && counterActive) {
        settleLap(suriel.bossStateUntil ?? newGameTime);
        surielCounterHit(scx, scy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
      } else if (newGameTime >= (suriel.bossStateUntil ?? 0)) {
        settleLap(newGameTime);
        patch.bossState = 'quadring-spin'; patch.bossStateUntil = newGameTime + SR_T.quadring.lapMs; patch.aiStartedAt = newGameTime;
        // 回転斬と同じ技SE。周ごとにピッチを上げる(+0/+2/+4/+7 半音・クリエイティブ監査2026-11-30)。
        sfx.shot(semitoneRate(SURIEL_QUAD_PITCH_SEMITONES[q.lap] ?? 0));
      }
    }
  } else if (st === 'quadring-spin') {
    // ---- 四重の金環: 1周(判定は回っている間ずっと、金環そのもの。帯は予告=金環が通り得る道) ----
    const q = suriel.surielQuad;
    const lap = q?.laps[q.lap];
    if (!q || !lap) {
      patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else {
      // 環の位置: 周ごとに向きが反転し、1周目は加速・2/3周目は等速に近く・4周目は減速(surielScript)。
      const rp = surielQuadLapPos(lap, q.lap, q.startAngs[q.lap] ?? 0, (newGameTime - (suriel.aiStartedAt ?? newGameTime)) / Math.max(1, SR_T.quadring.lapMs));
      patch.ringX = rp.x; patch.ringY = rp.y;
      // 判定=金環そのもの(社長指示2026-11-30「金環に当たり判定」)。前のフレームの金環の位置→今の位置のカプセル
      // (半径=周回中の金環の絵の半径)。速い金環が1フレームで相手を飛び越えない(すり抜け防止)。
      const prx = suriel.ringX ?? rp.x, pry = suriel.ringY ?? rp.y;
      const ringHits = (hx: number, hy: number, hr: number): boolean => surielQuadRingHits(prx, pry, rp.x, rp.y, hx, hy, hr);
      const pr = Math.max(player.width, player.height) / 2;
      let countered = false;
      if (ringHits(pcx, pcy, pr)
        && !shieldGuardsPlayerArea(lap.cx, lap.cy, 'suriel')) { // research/SHIELD_BLOCK.md §1(円): 回転斬と同じ(その周の中心から見て盾の影なら防ぐ)
        const cp = useGameStore.getState().player;
        if (isCounterActive(cp, Date.now())) {
          // 回転斬と同じ: カウンター成立で**技を中断**(残りの周も出さない)。
          surielCounterHit(pcx, pcy); countered = true;
          patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
        } else {
          // 末尾=被弾反撃の相手: 1周目(本体中心の円=近接)だけ渡す。2〜4周目は本体から離れた輪(サークルの縁など)
          // =近接ではないので渡さない(環の射出と同じ扱い・品質監査A-4)。
          const died = useGameStore.getState().damagePlayer(suriel.damage, `${enemyDeathLabel(suriel.type)}の四重の金環`, pcx, pcy, undefined, undefined, 'suriel-ring', undefined, q.lap === 0 ? suriel.id : undefined); // G4a計測タグ(記録専用・金環=1つの技)
          if (died) onPlayerDeath(pcx, pcy);
        }
      }
      // 守護霊も同じ形で判定時置換(プレイヤー優先)。
      if (!countered) {
        const gb = ghostAllyBodyFor(suriel.id);
        if (gb && ringHits(gb.x, gb.y, gb.r)
          && fireGhostStrikeCounter(suriel, gb.x, gb.y, sfx)) {
          countered = true;
          patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
        }
      }
      hitOthers(countered, { kind: 'test', hits: ringHits, fx: lap.cx, fy: lap.cy }, suriel.damage, suriel.id, 'suriel-ring');
      if (!countered && newGameTime >= (suriel.bossStateUntil ?? 0)) {
        if (q.lap + 1 < q.laps.length) {
          // 次の周の溜め(=周の間)。環は今の位置から次の周の回り始めへ移る。
          patch.surielQuad = { ...q, lap: q.lap + 1, fromX: patch.ringX, fromY: patch.ringY };
          patch.bossState = 'quadring-windup'; patch.bossStateUntil = newGameTime + SR_T.quadring.gapMs;
        } else {
          sfx.beam(); // 4周目の終わりの締めの音(クリエイティブ監査2026-11-30・ビームの音の流用)
          patch.bossState = 'quadring-recover'; patch.bossStateUntil = newGameTime + choreographyRecoverMs(SR_T.quadring.recover, (suriel.bossScriptQueue?.length ?? 0) > 0);
        }
      }
    }
  } else if (st === 'quadring-recover') {
    const { overlap, counterActive } = bodyOverlapNow(suriel);
    if (overlap && counterActive) {
      surielCounterHit(scx, scy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else if (newGameTime >= (suriel.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, suriel);
    }
  } else if (st === 'sweep-windup') {
    const { overlap, counterActive } = bodyOverlapNow(suriel);
    // AI_HUMANIZE.md B2 ★未決#14(社長裁定2026-09-02=(a)): 図形は episodeShape.ts へ1本化。
    const sweepBand: CounterReachShape = episodeShapeFor('suriel', 'sweep-windup', suriel) ?? { kind: 'body' };
    if (overlap && counterActive) {
      // ★検収是正(§1-0例外・中6): 溜め中カウンター成立による州中断もコマを確定する(T=満了予定時刻)。
      settleSurielHabit(
        'sweep-windup', sweepBand, suriel.bossStateUntil ?? newGameTime,
        suriel.aiFromX ?? scx, suriel.aiFromY ?? scy, suriel.aiTargetX ?? scx, suriel.aiTargetY ?? scy,
      );
      surielCounterHit(scx, scy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else if (newGameTime >= (suriel.bossStateUntil ?? 0)) {
      // research/AI_HUMANIZE.md B1(コマ台帳・記録専用・挙動不変): 州満了=帯(実行'sweep'と同じ
      // aiFrom/aiTarget×SR_T.sweep.halfWidth)。
      settleSurielHabit(
        'sweep-windup', sweepBand, newGameTime,
        suriel.aiFromX ?? scx, suriel.aiFromY ?? scy, suriel.aiTargetX ?? scx, suriel.aiTargetY ?? scy,
      );
      patch.bossState = 'sweep'; patch.bossStateUntil = newGameTime + SR_T.sweep.active;
      sfx.sweep(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
    }
  } else if (st === 'sweep') {
    const fx0 = suriel.aiFromX ?? scx, fy0 = suriel.aiFromY ?? scy, tx0 = suriel.aiTargetX ?? scx, ty0 = suriel.aiTargetY ?? scy;
    const pr = Math.max(player.width, player.height) / 2;
    let countered = false;
    if (distToBandRect({ x: pcx, y: pcy }, { x: fx0, y: fy0 }, { x: tx0, y: ty0 }, SR_T.sweep.halfWidth) <= pr
      && !shieldGuardsPlayerLine(scx, scy, 'suriel')) { // research/SHIELD_BLOCK.md §1-1: 薙ぎの起点=スリエルの中心の影なら盾が防ぐ
      const cp = useGameStore.getState().player;
      if (isCounterActive(cp, Date.now())) { surielCounterHit(pcx, pcy); countered = true; /* v0.25.3128(案A): カウンター成立で**技を中断**。判定が出続ける技は毎フレーム範囲内を見るので、止めない限り窓の間ずっと成立し続けていた(旧 countered は「今フレームは硬直へ進めない」だけだった)。 */ patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel); }
      else {
        const died = useGameStore.getState().damagePlayer(suriel.damage, `${enemyDeathLabel(suriel.type)}の本体の薙ぎ`, pcx, pcy, undefined, undefined, 'suriel-sweep', undefined, suriel.id); // G4a計測タグ(記録専用) / 末尾=被弾反撃の相手
        if (died) onPlayerDeath(pcx, pcy);
      }
    }
    // ★写し修正(2026-08-27裁定「はい」): 守護霊も同じ帯で判定時置換(プレイヤー優先)。
    if (!countered) {
      const gb = ghostAllyBodyFor(suriel.id);
      if (gb && distToBandRect({ x: gb.x, y: gb.y }, { x: fx0, y: fy0 }, { x: tx0, y: ty0 }, SR_T.sweep.halfWidth) <= gb.r
        && fireGhostStrikeCounter(suriel, gb.x, gb.y, sfx)) {
        countered = true;
        patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
      }
    }
    // research/MUTANT_HERO.md §4-2: 同じ形で守護霊と英雄にも当てる(プレイヤーの判定は不変・プレイヤーの被弾/カウンターに関係なく毎回)。
    hitOthers(countered, { kind: 'capsule', fx: fx0, fy: fy0, tx: tx0, ty: ty0, hw: SR_T.sweep.halfWidth }, suriel.damage, suriel.id, 'suriel-sweep');
    if (!countered && newGameTime >= (suriel.bossStateUntil ?? 0)) {
      patch.bossState = 'sweep-recover'; patch.bossStateUntil = newGameTime + choreographyRecoverMs(SR_T.sweep.recover, (suriel.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'sweep-recover') {
    const { overlap, counterActive } = bodyOverlapNow(suriel);
    if (overlap && counterActive) {
      surielCounterHit(scx, scy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else if (newGameTime >= (suriel.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, suriel);
    }
  } else if (st === 'gaze-windup') {
    const { overlap, counterActive } = bodyOverlapNow(suriel);
    if (overlap && counterActive) {
      surielCounterHit(scx, scy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else if (newGameTime >= (suriel.bossStateUntil ?? 0)) {
      useGameStore.getState().addProjectile(createEnemyProjectile(suriel, player, suriel.aiTargetX, suriel.aiTargetY));
      sfx.beam(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
      // ★v0.25.3590(10連射): 発間はraw(100ms)=choreographyRecoverMsの休符floorを通さない。
      // 締めの隙は最終発の後だけ従来どおりfloorつき(パニッシュ窓の憲法を保つ)。
      const isLastShot = s.suriel.gazeShots >= SR_T.gaze.count;
      patch.bossState = 'gaze-recover';
      patch.bossStateUntil = newGameTime + (isLastShot
        ? choreographyRecoverMs(SR_T.gaze.recover, (suriel.bossScriptQueue?.length ?? 0) > 0)
        : SR_T.gaze.recover);
    }
  } else if (st === 'gaze-recover') {
    const { overlap, counterActive } = bodyOverlapNow(suriel);
    if (overlap && counterActive) {
      surielCounterHit(scx, scy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, suriel);
    } else if (newGameTime >= (suriel.bossStateUntil ?? 0)) {
      // ★v0.25.3590(社長指示「10連射に変更」): recover(100ms=発間)明けに、count発まで狙い直して
      // 次のwindupへ(gaze-recover→gaze-windup=同一技の段階遷移なのでキャンセル監視の正規形)。
      if (s.suriel.gazeShots < SR_T.gaze.count) {
        s.suriel.gazeShots += 1;
        const gazeAim = resolveBossHateAim(suriel, { x: pcx, y: pcy }, store.summons, newGameTime);
        patch.aiTargetX = gazeAim.x; patch.aiTargetY = gazeAim.y; patch.hateTarget = gazeAim.side;
        patch.bossState = 'gaze-windup'; patch.bossStateUntil = newGameTime + SR_T.gaze.windup;
      } else {
        patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, suriel);
      }
    }
  } else {
    patch.bossState = 'chase'; patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
    const hp = surielHoverPoint(scx, scy); patch.ringX = hp.x; patch.ringY = hp.y;
  }

  // §6.28-18 Phase2「環が2つ」: 平時の2本目は1本目に追従する環。
  // v0.25.3200(社長指示): ringshot中は追従させない——2本目は独立した展開位置へ飛び、そこから
  // **2本目のビーム**を撃つ(展開/判定は上のringshot各州が書く)。技が終わったら高速で1本目の横へ帰投する
  // (瞬間移動だと「消えて湧いた」に見えるため。既に横に居る平時は従来どおり毎tick即位置=挙動不変)。
  {
    const inRingshot = st === 'ring-move-windup' || st === 'ring-beam-windup' || st === 'ring-active' || st === 'ring2-tail' || st === 'ring-recover'
      || patch.bossState === 'ring-move-windup';
    if (surielRingCount(phase) === 2) {
      if (!inRingshot) {
        const r1x = patch.ringX ?? suriel.ringX ?? scx, r1y = patch.ringY ?? suriel.ringY ?? scy;
        let dx = r1x - scx, dy = r1y - scy; const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
        const t2x = r1x + (-dy) * SR_T.ring.ring2OffsetPx, t2y = r1y + dx * SR_T.ring.ring2OffsetPx;
        const c2x = suriel.ring2X ?? t2x, c2y = suriel.ring2Y ?? t2y;
        const dd2 = Math.hypot(t2x - c2x, t2y - c2y);
        const step2 = SR_T.ring.returnSpeed * 2 * bossMoveDt;
        if (dd2 > Math.max(step2, 1)) {
          patch.ring2X = c2x + ((t2x - c2x) / dd2) * step2;
          patch.ring2Y = c2y + ((t2y - c2y) / dd2) * step2;
        } else {
          patch.ring2X = t2x; patch.ring2Y = t2y;
        }
      }
    } else if (suriel.ring2X !== undefined || suriel.ring2Y !== undefined) {
      patch.ring2X = undefined; patch.ring2Y = undefined;
    }
  }

  applyPatch(suriel.id, patch);
};

// ============================================================================================
// --- アクラシエル(§6.28-19 バッチM63・新規) ---------------------------------------------------
// ============================================================================================
export const runAcrasielTick = (
  boss: Enemy, s: AngelBossState, now: number, deltaTime: number, moveSpeedMult: number,
  sfx: AngelSfx, onPlayerDeath: (x: number, y: number) => void,
): void => {
  void s;
  const store = useGameStore.getState(), pl = store.player;
  const px = pl.x + pl.width / 2, py = pl.y + pl.height / 2;
  const cx = boss.x + boss.width / 2, cy = boss.y + boss.height / 2;
  const phase = acrasielPhaseForHealth(boss.health / Math.max(1, boss.maxHealth));
  const st = boss.bossState ?? 'chase';
  const plan = boss.acrasielPlan;
  const patch: Partial<Enemy> = { bossPhase: phase, bossScriptQueue: [], vx: 0, vy: 0 };
  const remaining = (boss.bossStateUntil ?? 0) - now;
  const area: PlayableAreaCtx = {
    farBackdrop: store.farBackdrop, labTheme: store.stageTheme === 'lab' && !store.indoorMode,
    corridorMode: store.corridorMode, m0AdvanceLimitX: store.m0AdvanceLimitX, m0LeftLimitX: store.m0LeftLimitX,
    corridorRunInActive: store.corridorRunInActive, exStage: store.corridorMode && isExStageRun(),
  };
  const homeX = boss.homeX ?? cx, homeY = boss.homeY ?? cy;
  const playerRadius = Math.max(pl.width, pl.height) / 2;
  const enter = (state: Enemy['bossState'], duration: number): void => {
    patch.bossState = state; patch.bossStateUntil = now + duration; patch.acrasielStateAt = now;
  };
  const recover = (move: 'spike' | 'spear' | 'warp' | 'burst' | 'gaze'): void => {
    // 他ボスの連携300ms規則を持ち込まない。burstが最大の反撃窓。
    enter(`${move}-recover`, move === 'burst' ? Math.max(1200, AC_T.burst.recover) : Math.max(500, AC_T[move].recover));
  };
  const counter = (x: number, y: number, ghost?: GhostCounterFire): void => {
    // 同じ受付窓の接触で硬直を毎tick延長したり、多重報酬を出したりしない。
    if (!ghost && boss.acrasielCounterWindowEnd === pl.counterWindowEnd) return;
    // ★v0.25.4198: **カウンターで入った硬直の間は再カウンターを受け付けない**(acrasielScript の
    // 純関数で判定)。無いと「カウンター→硬直→硬直中の接触でまたカウンター」が無限に続き、
    // speed:0のアクラシエルは近接を振り続けるだけで何もできずに落ちる。守護霊側(ghost)は
    // takeGhostAngelCounter が1回きりで取り出す形なので、従来どおりロックを見ない。
    if (!ghost && !acrasielCounterAccepted(boss.acrasielCounterLockUntil, now)) return;
    if (!ghost) patch.acrasielCounterWindowEnd = pl.counterWindowEnd;
    angelCounterHit(boss, cx, x, y, sfx, ghost);
    const move = st.startsWith('spike') ? 'spike' : st.startsWith('spear') ? 'spear'
      : st.startsWith('warp') ? 'warp' : st.startsWith('burst') ? 'burst' : 'gaze';
    recover(move);
    // 硬直が明けるまでロック(recover→enter が patch.bossStateUntil を確定させた後に読む)。
    if (!ghost) patch.acrasielCounterLockUntil = patch.bossStateUntil;
    if (plan) patch.acrasielPlan = { ...plan, combo: false };
  };
  // retaliate=被弾反撃の対象(体ごと現れて当たる転移衝撃だけ。棘・槍・爆発・凝視は飛び道具/光なので渡さない)。
  // src=円・扇の判定源(中心/要)。research/SHIELD_BLOCK.md §1: 判定源から見て盾の影、かつ盾から 40px 以内なら防ぐ(カウンター判定より前・何も起こさない)。
  const damage = (hit: boolean, label: string, tag: string, retaliate = false, src?: { x: number; y: number }): void => {
    if (!hit) return;
    if (src && shieldGuardsPlayerArea(src.x, src.y, boss)) return;
    if (isCounterActive(useGameStore.getState().player, Date.now())) { counter(px, py); return; }
    if (useGameStore.getState().damagePlayer(boss.damage, label, px, py, undefined, undefined, tag, undefined, retaliate ? boss.id : undefined, { type: boss.type, id: boss.id })) onPlayerDeath(px, py);
  };
  // research/MUTANT_HERO.md §4-2: 同じ形・同じダメージで守護霊と英雄にも当てる(プレイヤーの判定は不変)。
  const hitOthersAc = (shape: ThirdPartyShape, tag: string): void => { hitThirdParties(shape, boss.damage, boss.id, tag); };
  // 放射棘の形(8方位の扇のうち空きでないもの)。プレイヤーの判定と同じ式を円(中心・半径)で再評価する。
  const spikeShape = (pl2: NonNullable<typeof plan>): ThirdPartyShape => ({
    kind: 'test', fx: pl2.x, fy: pl2.y,
    hits: (hx, hy, hr) => Array.from({ length: 8 }, (_, sector) => sector).some(sector =>
      !isSpikeGapSector(pl2.gapMask, sector) && acrasielPolygonHitsCircle(
        acrasielSectorPolygon(pl2.x, pl2.y, pl2.rotation, sector, AC_T.spike.range), hx, hy, hr)),
  });
  // forced=true はボスメーカーの個別再生(▸)。★「安全な扇を置けないので棘→転移へ差し替える」
  // 保険を**再生では効かせない**(▸は「その技を必ず出す」ための口なので、差し替えると
  // `angelPlayback.test.ts` が確率で落ちる=実際に3回に1回落ちていた・v0.25.4204)。
  const begin = (key: AngelMoveKey, forced = false): void => {
    const p = planAcrasielPattern(cx, cy, phase, now, AC_T.spear.range, AC_T.spear.count);
    // ★空きの向きは planAcrasielPattern が決めたランダム値を**動かさない**(§6.28-19の主題)。
    // ここでやるのは「プレイヤーがリードの間に逃げ込める安全点が実在するか」の検査だけ。
    // 見つからなければ棘を出さず転移へ切り替える(=理不尽は"向きを寄せる"ではなく"技を変える"で防ぐ)。
    const reach = pl.speed * AC_T.spike.windup / 1000 * 0.9;
    // 安全 = 空きセクターの中、または扇の外(range超)。判定側 acrasielPolygonHitsCircle と同じ区分。
    const isSafeSpot = (x: number, y: number): boolean => {
      if (Math.hypot(x - cx, y - cy) > AC_T.spike.range + playerRadius) return true;
      const rel = Math.atan2(y - cy, x - cx) - p.rotation + Math.PI / 8;
      const norm = ((rel % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      return isSpikeGapSector(p.gapMask, Math.floor(norm / (Math.PI / 4)));
    };
    const reachable = (x: number, y: number): boolean => {
      const c = clampRectToPlayableArea(x - pl.width / 2, y - pl.height / 2, pl.width, pl.height, area);
      return Math.hypot(c.x + pl.width / 2 - x, c.y + pl.height / 2 - y) <= 0.01
        && Math.hypot(x - homeX, y - homeY) <= GATE_ARENA_RADIUS - playerRadius - 8;
    };
    for (const frac of [1, 0.72, 0.45]) {
      for (let k = 0; k < 16 && !p.refuge; k++) {
        const a = k * Math.PI / 8 + Math.random() * 0.2;
        const rx = px + Math.cos(a) * reach * frac, ry = py + Math.sin(a) * reach * frac;
        if (isSafeSpot(rx, ry) && reachable(rx, ry)) p.refuge = { x: rx, y: ry };
      }
      if (p.refuge) break;
    }
    // 立っている場所が偶然もう安全なら、それも退避点として認める(狙ってそう置いてはいない)。
    if (!p.refuge && isSafeSpot(px, py)) p.refuge = { x: px, y: py };
    // 槍は退避点を塞がない位置へ寄せる(予告後は追尾しない=掟W4)。
    if (p.refuge) {
      const rf = p.refuge;
      p.targets = p.targets.map((_, i) => {
        const a = p.rotation + i * Math.PI * 2 / AC_T.spear.count;
        let range = AC_T.spear.range;
        while (Math.hypot(cx + Math.cos(a) * range - rf.x, cy + Math.sin(a) * range - rf.y) < AC_T.spear.radius + playerRadius + 12) range += 20;
        return { x: cx + Math.cos(a) * range, y: cy + Math.sin(a) * range, angle: a };
      });
    }
    // 安全な扇を置けない密着/壁際は、予告前に転移へ切替。出したテルは取り消さない。
    // ★個別再生(▸)では差し替えない(上のコメント)。
    if (!forced && key === 'ac-spike' && !p.refuge) key = 'ac-warp';
    patch.acrasielPlan = p;
    patch.spikeGapMask = p.gapMask;
    sfx.alert();
    if (key === 'ac-spike' && phase === 3) {
      // 一つの複合技。槍350ms実行→550ms硬直→棘1100ms=槍の起爆2000ms。
      p.combo = true;
      enter('spear-windup', AC_T.spear.windup);
    } else if (key === 'ac-spike') enter('spike-windup', AC_T.spike.windup);
    else if (key === 'ac-spear') enter('spear-windup', AC_T.spear.windup);
    else if (key === 'ac-burst') enter('burst-windup', AC_T.burst.windup);
    else if (key === 'ac-warp') {
      // 予告開始で着地点をロック。画面・帯の外へ飛ばさない(同じクランプを実行時にも通す)。
      const angle = Math.atan2(py - cy, px - cx) + Math.PI / 2 * (Math.random() < 0.5 ? -1 : 1);
      const target = clampRectToPlayableArea(px + Math.cos(angle) * 85 - boss.width / 2,
        py + Math.sin(angle) * 85 - boss.height / 2, boss.width, boss.height, area);
      const dx = target.x + boss.width / 2 - homeX, dy = target.y + boss.height / 2 - homeY;
      const limit = GATE_ARENA_RADIUS - Math.max(boss.width, boss.height) / 2 - MIGUEL_ORBIT_MARGIN;
      const ratio = Math.min(1, limit / Math.max(1, Math.hypot(dx, dy)));
      const fixed = clampRectToPlayableArea(homeX + dx * ratio - boss.width / 2,
        homeY + dy * ratio - boss.height / 2, boss.width, boss.height, area);
      patch.aiTargetX = fixed.x + boss.width / 2; patch.aiTargetY = fixed.y + boss.height / 2;
      enter('warp-out', AC_T.warp.windup);
    } else {
      const aim = resolveBossHateAim(boss, { x: px, y: py }, store.summons, now);
      patch.aiTargetX = aim.x; patch.aiTargetY = aim.y; patch.hateTarget = aim.side;
      enter('gaze-windup', AC_T.gaze.windup);
    }
  };
  const isRecover = st.endsWith('-recover');
  // ★v0.25.4204: **転移の2相(warp-out/warp-in)はカウンター不成立**=転移は完走する。
  // これは憲法(`angelCounter.test.ts`「予告の間、赤円の中で窓を開けても成立しない」)で、
  // 掟W7「溜め中の接触はカウンター可」より前から在る裁定。v0.25.4196の再構築が
  // warp-out/warp-in を「溜め」に含めたまま受付条件へ流したため、**憲法が破れていた**
  // (テストが赤のまま push されていた)。ここは -windup だけを受け付ける。
  const isCounterableWind = st.endsWith('-windup');
  const ghost = takeGhostAngelCounter(boss);
  if (ghost) counter(cx, cy, ghost);
  else if ((boss.bossFullStunUntil ?? 0) > now) {
    // カウンター後もrecoverを経由し、青白い反撃窓を残す。
    if (!isRecover) {
      recover('burst');
      if (plan) patch.acrasielPlan = { ...plan, combo: false };
    }
  } else if ((isCounterableWind || isRecover) && rectsOverlap(boss, pl) && isCounterActive(pl, Date.now())) {
    // W7はアクラシエル専用。全ボス共通の体当たりゲートは変更しない。
    // 転移の2相は上のとおり対象外(憲法)。
    counter(cx, cy);
  } else if (st === 'chase') {
    // ★浮遊移動(社長指示・上の定数コメント)。慣性は「目標速度へ指数的に寄せる」形で入れる
    // =動き出しと止まりに加減速が付く(等速で始まって瞬間停止しない)。
    const dist = Math.hypot(px - cx, py - cy);
    const want = dist > ACRASIEL_DRIFT_STOP_PX ? ACRASIEL_DRIFT_SPEED * moveSpeedMult : 0;
    const tvx = dist > 1 ? (px - cx) / dist * want : 0;
    const tvy = dist > 1 ? (py - cy) / dist * want : 0;
    const k = 1 - Math.exp(-Math.max(0, deltaTime) * ACRASIEL_DRIFT_ACCEL);
    const nvx = (boss.vx ?? 0) + (tvx - (boss.vx ?? 0)) * k;
    const nvy = (boss.vy ?? 0) + (tvy - (boss.vy ?? 0)) * k;
    patch.vx = nvx; patch.vy = nvy;
    if (Math.hypot(nvx, nvy) > 0.5) {
      let nx = boss.x + nvx * deltaTime, ny = boss.y + nvy * deltaTime;
      // ゲート拘束円の内側に留める(プレイヤーが円の外へ出ても追って出ない)。
      const ncx = nx + boss.width / 2, ncy = ny + boss.height / 2;
      const hd = Math.hypot(ncx - homeX, ncy - homeY);
      const lim = GATE_ARENA_RADIUS - boss.width / 2;
      if (hd > lim && hd > 0.01) {
        nx = homeX + (ncx - homeX) * (lim / hd) - boss.width / 2;
        ny = homeY + (ncy - homeY) * (lim / hd) - boss.height / 2;
      }
      const c = clampRectToPlayableArea(nx, ny, boss.width, boss.height, area);
      patch.x = c.x; patch.y = c.y;
    }
    if (!takeAngelPlay(boss, 'acrasiel', (k: AngelMoveKey) => begin(k, true)) && now >= (boss.bossNextActionAt ?? 0)) {
      const move = Math.hypot(px - cx, py - cy) > 180 ? 'warp' : pickAcrasielMove(Math.hypot(px - cx, py - cy), phase);
      if (move) begin(('ac-' + move) as AngelMoveKey);
    }
  } else if (isRecover && remaining <= 0) {
    if (st === 'spear-recover' && plan?.combo && plan.impactAt !== undefined) {
      sfx.alert();
      // 最初に予約した起爆時刻は予告中に動かさない。両チャネルは同一gameTimeを読む。
      patch.acrasielPlan = { ...plan, startedAt: plan.impactAt - AC_T.spike.windup };
      patch.bossState = 'spike-windup'; patch.bossStateUntil = plan.impactAt;
      patch.acrasielStateAt = plan.impactAt - AC_T.spike.windup;
    } else {
      patch.bossState = 'chase'; patch.bossNextActionAt = acrasielNextAction(now, boss);
      patch.acrasielPlan = undefined;
    }
  } else if (st === 'spike-windup' && remaining <= 0) {
    enter('spike', AC_T.spike.active); sfx.iceBurst();
    // 初回activeもこのtickで判定する=設置槍の起爆と同期。
    if (plan) damage(Array.from({ length: 8 }, (_, sector) => sector).some(sector =>
      !isSpikeGapSector(plan.gapMask, sector) && acrasielPolygonHitsCircle(
        acrasielSectorPolygon(plan.x, plan.y, plan.rotation, sector, AC_T.spike.range), px, py, Math.max(pl.width, pl.height) / 2)),
    'アクラシエルの放射棘', 'acrasiel-spike', false, plan ? { x: plan.x, y: plan.y } : undefined);
    if (plan) hitOthersAc(spikeShape(plan), 'acrasiel-spike'); // 初回activeも同じ形で守護霊と英雄へ(§4-2)
  } else if (st === 'spike') {
    if (remaining <= 0) {
      // ★2波目(Phase2以降・社長指示「もっと激しく」): 空きを45°隣へずらして、もう一度フルのリードで撃つ。
      // リードは1波目と同じ1100ms(掟W5=技ごとに固定)。テルは必ず出してから撃つ(W4)。
      const wave = plan?.wave ?? 1;
      if (plan && wave < acrasielSpikeWaveCount(phase)) {
        const nextMask = acrasielNextWaveGapMask(plan.gapMask, acrasielSpikeGapCount(phase));
        patch.acrasielPlan = { ...plan, wave: wave + 1, gapMask: nextMask, startedAt: now };
        patch.spikeGapMask = nextMask;
        sfx.alert();
        enter('spike-windup', AC_T.spike.windup);
      } else recover('spike');
    }
    else if (plan) {
      damage(Array.from({ length: 8 }, (_, sector) => sector).some(sector =>
        !isSpikeGapSector(plan.gapMask, sector) && acrasielPolygonHitsCircle(
          acrasielSectorPolygon(plan.x, plan.y, plan.rotation, sector, AC_T.spike.range), px, py, Math.max(pl.width, pl.height) / 2)),
      'アクラシエルの放射棘', 'acrasiel-spike', false, { x: plan.x, y: plan.y });
      hitOthersAc(spikeShape(plan), 'acrasiel-spike'); // 同じ形で守護霊と英雄にも(§4-2)
    }
  } else if (st === 'spear-windup' && remaining <= 0 && plan) {
    const fireAt = now + AC_T.spear.detonateMs;
    for (const target of plan.targets) store.spawnAcrasielSpear(target.x, target.y, target.angle, now, fireAt, boss.damage, boss.id);
    const spears = useGameStore.getState().acrasielSpears;
    store.setAcrasielSpears(spears.map(sp => sp.enemyId === boss.id && sp.bornAt === now
      ? { ...sp, originX: plan.x, originY: plan.y } : sp));
    patch.acrasielPlan = { ...plan, impactAt: fireAt };
    enter('spear-active', ACRASIEL_SPEAR_FLIGHT_MS); sfx.throw();
  } else if (st === 'spear-active' && remaining <= 0) {
    if (plan?.combo && plan.impactAt !== undefined) {
      patch.bossState = 'spear-recover';
      patch.bossStateUntil = plan.impactAt - AC_T.spike.windup;
      patch.acrasielStateAt = plan.impactAt - AC_T.spear.detonateMs + ACRASIEL_SPEAR_FLIGHT_MS;
    }
    else recover('spear');
  } else if (st === 'warp-out' && remaining <= 0) {
    patch.x = (boss.aiTargetX ?? cx) - boss.width / 2; patch.y = (boss.aiTargetY ?? cy) - boss.height / 2;
    if (plan) patch.acrasielPlan = { ...plan, bodyX: boss.aiTargetX ?? cx, bodyY: boss.aiTargetY ?? cy };
    enter('warp-in', AC_T.warp.telegraphMs);
  } else if (st === 'warp-in' && remaining <= 0) {
    enter('warp-active', ACRASIEL_WARP_ACTIVE_MS); sfx.iceBurst();
    // ★社長指示「全部の技を見直して激ムズ派手に」。転移は今まで「移動して半径92の衝撃」だけで、
    // 攻撃としては最も薄かった。出現の衝撃と**同時に放射状の破片弾**を撒く(円の外へ逃げても
    // 弾が追ってくる)。角度は爆発と同じ純関数=技どうしで語彙を揃える。
    for (const a of acrasielBurstShardAngles(plan?.rotation ?? 0)) {
      store.addProjectile(createEnemyProjectile(
        boss, pl,
        (boss.aiTargetX ?? cx) + Math.cos(a) * 1000, (boss.aiTargetY ?? cy) + Math.sin(a) * 1000,
        boss.aiTargetX ?? cx, boss.aiTargetY ?? cy,
        ACRASIEL_SHARD_PROFILE,
      ));
    }
    damage(Math.hypot(px - (boss.aiTargetX ?? cx), py - (boss.aiTargetY ?? cy)) <= AC_T.warp.impactRadius + Math.max(pl.width, pl.height) / 2,
      'アクラシエルの転移衝撃', 'acrasiel-warp', true, { x: boss.aiTargetX ?? cx, y: boss.aiTargetY ?? cy });
    hitOthersAc({ kind: 'circle', cx: boss.aiTargetX ?? cx, cy: boss.aiTargetY ?? cy, r: AC_T.warp.impactRadius }, 'acrasiel-warp'); // §4-2
  } else if (st === 'warp-active') {
    if (remaining <= 0) recover('warp');
    else {
      damage(Math.hypot(px - (boss.aiTargetX ?? cx), py - (boss.aiTargetY ?? cy)) <= AC_T.warp.impactRadius + playerRadius,
        'アクラシエルの転移衝撃', 'acrasiel-warp', true, { x: boss.aiTargetX ?? cx, y: boss.aiTargetY ?? cy });
      hitOthersAc({ kind: 'circle', cx: boss.aiTargetX ?? cx, cy: boss.aiTargetY ?? cy, r: AC_T.warp.impactRadius }, 'acrasiel-warp'); // §4-2
    }
  }
  else if (st === 'burst-windup' && remaining <= 0) {
    enter('burst', AC_T.burst.active); sfx.shot();
    // ★破片は今まで絵だけで判定が無かった。「爆発から逃げ切っても破片が飛んでくる」へ
    // (絵 drawAcrasielBurstFragment と**同じ本数・同じ向き**を純関数から取る)。
    for (const a of acrasielBurstShardAngles(plan?.rotation ?? 0)) {
      store.addProjectile(createEnemyProjectile(boss, pl, cx + Math.cos(a) * 1000, cy + Math.sin(a) * 1000,
        undefined, undefined, ACRASIEL_SHARD_PROFILE));
    }
  }
  else if (st === 'burst') {
    if (remaining <= 0) recover('burst');
    else {
      damage(Math.hypot(px - (plan?.x ?? cx), py - (plan?.y ?? cy)) <= AC_T.burst.radius + Math.max(pl.width, pl.height) / 2,
        'アクラシエルの爆発', 'acrasiel-burst', false, { x: plan?.x ?? cx, y: plan?.y ?? cy });
      hitOthersAc({ kind: 'circle', cx: plan?.x ?? cx, cy: plan?.y ?? cy, r: AC_T.burst.radius }, 'acrasiel-burst'); // §4-2
    }
  } else if (st === 'gaze-windup' && remaining <= 0) {
    // ★社長指示「紅ライン予告出る割に弾が1発出るだけ」。複数ある眼が同時に光る絵に合わせ、
    // 扇状の多射線へ(Phase1=5本 / P2=7本 / P3=9本)。**角度は予告(pixiScene)と同じ純関数**を読む。
    const gazeBase = Math.atan2((boss.aiTargetY ?? py) - cy, (boss.aiTargetX ?? px) - cx);
    // ★1本あたりの威力は落とす(元は1発20が1本だけ。5〜9本のまま20だと近距離で多重命中=即死)。
    for (const a of acrasielGazeAngles(gazeBase, phase)) {
      store.addProjectile(createEnemyProjectile(boss, pl, cx + Math.cos(a) * 1000, cy + Math.sin(a) * 1000,
        undefined, undefined, ACRASIEL_GAZE_PROFILE));
    }
    enter('gaze-active', ACRASIEL_GAZE_ACTIVE_MS); sfx.beam();
  } else if (st === 'gaze-active' && remaining <= 0) recover('gaze');
  // 本体の滑りで予告原点と判定が離れないよう、技中は確定位置を保つ。
  if (plan && st !== 'chase' && patch.x === undefined) {
    patch.x = (plan.bodyX ?? plan.x) - boss.width / 2;
    patch.y = (plan.bodyY ?? plan.y) - boss.height / 2;
  }
  applyPatch(boss.id, patch);
};

// ============================================================================================
// --- フィル(§10・バッチ2・新規): angelBossTickの7人目 ------------------------------------------
// ============================================================================================
/** PhillMove → AngelMoveKey(ボスメーカー▸のキー)。抽選/▸再生の両方がこの1本を通る。 */
const PHILL_MOVE_TO_KEY: Readonly<Record<PhillMove, AngelMoveKey>> = {
  lightrain: 'ph-lightrain', lancefan: 'ph-lancefan', wingslash: 'ph-wingslash', wingthrust: 'ph-wingthrust',
  wingcombo: 'ph-wingcombo', summon: 'ph-summon', goldring: 'ph-goldring', judgment: 'ph-judgment',
  cage: 'ph-cage', meteor: 'ph-meteor', ringtoss: 'ph-ringtoss', dive: 'ph-dive', feathershot: 'ph-feathershot',
};

export const runPhillTick = (
  phill: Enemy, s: AngelBossState, newGameTime: number, deltaTime: number, moveSpeedMult: number,
  sfx: AngelSfx, onPlayerDeath: (x: number, y: number) => void,
): void => {
  const store = useGameStore.getState();
  const player = store.player;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const phcx = phill.x + phill.width / 2, phcy = phill.y + phill.height / 2;
  const bossMoveDt = deltaTime * moveSpeedMult;
  const st = phill.bossState ?? 'chase';
  const patch: Partial<Enemy> = {};
  const ph = s.phill;
  /**
   * ★PACING_PUZZLE.md §16-H(社長指示2026-09-19「硬直中はタイマーがゼロのままストップ」)。
   * フィルの4大技CD+共通ゲートは `Enemy` ではなくこの state にあるので、台帳が届かない。
   * ここで1本預ける(述語は全敵共通=ノックバックは含めない・H-4 (f))。
   */
  tickModuleClockFreeze(ph, [
    { key: 'lightrainReadyAt', kind: 'deadline', base: 'game', get: () => ph.lightrainReadyAt, set: v => { ph.lightrainReadyAt = v; } },
    { key: 'goldringReadyAt', kind: 'deadline', base: 'game', get: () => ph.goldringReadyAt, set: v => { ph.goldringReadyAt = v; } },
    { key: 'judgmentReadyAt', kind: 'deadline', base: 'game', get: () => ph.judgmentReadyAt, set: v => { ph.judgmentReadyAt = v; } },
    { key: 'cageReadyAt', kind: 'deadline', base: 'game', get: () => ph.cageReadyAt, set: v => { ph.cageReadyAt = v; } },
    { key: 'requiredReadyAt', kind: 'deadline', base: 'game', get: () => ph.requiredReadyAt, set: v => { ph.requiredReadyAt = v; } },
  ], isEnemyFrozenForClocks(phill, newGameTime, Date.now()), newGameTime, Date.now());

  const healthFrac = phill.maxHealth > 0 ? phill.health / phill.maxHealth : 1;
  const phase = phillPhaseForHealth(healthFrac);
  patch.bossPhase = phase;
  patch.bossPhaseFlashUntil = phaseJustChanged(phill.bossPhase, phase) ? newGameTime + ANGEL_PHASE_FLASH_MS : phill.bossPhaseFlashUntil;

  // §10-4「浮遊ボスだが移動はclampRectToPlayableArea経由」(バッチ1と同じ)。ゲート2ボスの
  // GATE_ARENA_RADIUS円クランプは掛けない(フィルは最奥の移動可能帯そのものが「場」・§10-14#9)。
  const chaseMove = (rawSpd: number): void => {
    const spd = rawSpd * bossSlowMult(phill, newGameTime);
    const dx = pcx - phcx, dy = pcy - phcy;
    const dl = Math.hypot(dx, dy) || 1;
    patch.x = phill.x + (dx / dl) * spd * bossMoveDt;
    patch.y = phill.y + (dy / dl) * spd * bossMoveDt;
  };
  const phillCounterHit = (hx: number, hy: number, ghost?: GhostCounterFire): boolean => angelCounterHit(phill, phcx, hx, hy, sfx, ghost);
  const phillHateAim = (): ResolvedHateAim => resolveBossHateAim(phill, { x: pcx, y: pcy }, store.summons, newGameTime);

  // ---- エルデの流星(技10): 誘導弾の旋回(毎フレーム・idolの誘導弾と同型。上限4発=負荷1/10) ----
  if (ph.meteorHomingIds.length > 0) {
    const live = new Set(store.projectiles.map(p => p.id));
    ph.meteorHomingIds = ph.meteorHomingIds.filter(id => live.has(id));
    if (ph.meteorHomingIds.length > 0) {
      const homingSet = new Set(ph.meteorHomingIds);
      const turnRate = (PH_T.meteor.turnRateDeg * Math.PI) / 180;
      useGameStore.setState(state => ({
        projectiles: state.projectiles.map(p => {
          if (!homingSet.has(p.id)) return p;
          const cur = Math.atan2(p.direction.y, p.direction.x);
          const want = Math.atan2(pcy - (p.y + p.height / 2), pcx - (p.x + p.width / 2));
          let d = want - cur;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          const step = Math.max(-turnRate * deltaTime, Math.min(turnRate * deltaTime, d));
          const a = cur + step;
          return { ...p, direction: { x: Math.cos(a), y: Math.sin(a) } };
        }),
      }));
    }
  }

  // --- 技の開始(begin*)。実戦の抽選(chase分岐)とボスメーカーの▸個別再生が**同じ1本**を通る ---
  const beginLightrain = (): void => {
    // ★前回の取り残しを消す(カウンターで中断されるとキューが残る=次の回が古い点を使う)。
    ph.lightrainQueue = [];
    patch.phillLightrainQueue = [];
    patch.bossState = 'phill-lightrain-windup';
    patch.bossStateUntil = newGameTime + PH_T.lightrain.windup;
    ph.lightrainReadyAt = newGameTime + PH_T.lightrain.cdMs * bossLowHpCdMult(phill);
    sfx.skylight(); // ★v0.25.3741: 祝福の天の光スポットライト(社長提供SE)
  };
  const beginLancefan = (): void => {
    patch.bossState = 'phill-lancefan-windup';
    patch.bossStateUntil = newGameTime + PH_T.lancefan.windup;
    patch.hateTarget = phillHateAim().side;
  };
  const lockBand = (range: number): void => {
    const aim = phillHateAim();
    patch.hateTarget = aim.side;
    const dl = Math.hypot(aim.x - phcx, aim.y - phcy) || 1;
    const dirx = (aim.x - phcx) / dl, diry = (aim.y - phcy) / dl;
    patch.aiFromX = phcx; patch.aiFromY = phcy;
    patch.aiTargetX = phcx + dirx * range; patch.aiTargetY = phcy + diry * range;
  };
  const beginWingslash = (): void => {
    patch.bossState = 'phill-wingslash-windup';
    patch.bossStateUntil = newGameTime + PH_T.wingslash.windup;
    lockBand(PH_T.wingslash.range);
  };
  const beginWingthrust = (): void => {
    patch.bossState = 'phill-wingthrust-windup';
    patch.bossStateUntil = newGameTime + PH_T.wingthrust.windup;
    lockBand(PH_T.wingthrust.range);
  };
  const beginWingcombo = (): void => {
    patch.bossState = 'phill-wingcombo-windup';
    patch.bossStateUntil = newGameTime + PH_T.wingcombo.windup;
    lockBand(PH_T.wingcombo.range);
  };
  const beginSummon = (): void => {
    patch.bossState = 'phill-summon-windup';
    patch.bossStateUntil = newGameTime + PH_T.summon.windup;
  };
  const beginGoldring = (): void => {
    patch.bossState = 'phill-goldring-windup';
    patch.bossStateUntil = newGameTime + PH_T.goldring.windup;
    ph.goldringReadyAt = newGameTime + PH_T.goldring.cdMs * bossLowHpCdMult(phill);
  };
  const beginJudgment = (): void => {
    // ★v0.25.3740(社長指示「裁きの光の中身を、羽根の檻に差し替え」): 発動内容=檻(cage州)へ委譲。
    // 抽選キー(ph-judgment)・技名「裁きの光」・天の光の予兆はそのまま。judgment側のCDも寝かせる
    // (同じ檻が2枠から連発しないため。cage側のCDはbeginCage内で打刻)。
    ph.judgmentReadyAt = newGameTime + PH_T.judgment.cdMs * bossLowHpCdMult(phill);
    beginCage();
  };
  const beginCage = (): void => {
    patch.bossState = 'phill-cage-windup';
    patch.bossStateUntil = newGameTime + PH_T.cage.trackMs;
    // §10-9「全方位から羽根の輪が閉じる(逃げ場なし)」=閉じる中心は溜め開始でロック(以後追尾しない)。
    patch.aiTargetX = pcx; patch.aiTargetY = pcy;
    ph.cageReadyAt = newGameTime + PH_T.cage.cdMs * bossLowHpCdMult(phill);
    sfx.skylightLow(); // ★v0.25.3741: 裁きの光(=檻)の天の光=同SEのピッチ下げ版(社長指示「少し低く」)
  };
  const beginMeteor = (): void => {
    patch.bossState = 'phill-meteor-windup';
    patch.bossStateUntil = newGameTime + PH_T.meteor.windup;
    patch.hateTarget = phillHateAim().side;
  };
  const beginRingtoss = (): void => {
    patch.bossState = 'phill-ringtoss-windup';
    patch.bossStateUntil = newGameTime + PH_T.ringtoss.windup;
    lockBand(PH_T.ringtoss.range);
  };
  const beginDive = (): void => {
    patch.bossState = 'phill-dive-windup';
    patch.bossStateUntil = newGameTime + PH_T.dive.windup;
    patch.aiTargetX = pcx; patch.aiTargetY = pcy;
    patch.hateTarget = phillHateAim().side;
  };
  const beginFeathershot = (): void => {
    patch.bossState = 'phill-feathershot-windup';
    patch.bossStateUntil = newGameTime + PH_T.feathershot.windup;
    patch.hateTarget = phillHateAim().side;
  };
  /** 選ばれた技を始める(予告SEは全技共通=hunter-alert・§10-2「天使の器をそのまま使う」)。 */
  const startPhillMove = (k: AngelMoveKey): void => {
    sfx.alert();
    if (k === 'ph-lightrain') beginLightrain();
    else if (k === 'ph-lancefan') beginLancefan();
    else if (k === 'ph-wingslash') beginWingslash();
    else if (k === 'ph-wingthrust') beginWingthrust();
    else if (k === 'ph-wingcombo') beginWingcombo();
    else if (k === 'ph-summon') beginSummon();
    else if (k === 'ph-goldring') beginGoldring();
    else if (k === 'ph-judgment') beginJudgment();
    else if (k === 'ph-cage') beginCage();
    else if (k === 'ph-meteor') beginMeteor();
    else if (k === 'ph-ringtoss') beginRingtoss();
    else if (k === 'ph-dive') beginDive();
    else beginFeathershot();
  };

  // 判定は全てpumpkinBlasts(カプセル/円)or共通赤弾or専用飛翔体レール(§10タスク項2)。
  // カウンター成立の実体はcombatTick.applyPumpkinBlastDamageの「後追い分岐」1本
  // (§10-15#2/#3: counterReachにphill州は載せない)。windup/recover中の早期カウンターだけは
  // 他の天使6体と同じbodyOverlapNow+angelCounterHitの自己完結パターンを使う。
  // 被弾反撃の対象=翼で斬る・突く・連撃・急降下(体ごと当たる技)。光の雨・金環・裁き・檻・輪投げ(光や投げ物)は対象外。
  const PHILL_RETALIATE_MOVES = new Set(['phill-wingslash', 'phill-wingthrust', 'phill-wingcombo', 'phill-dive']);
  const pushBlast = (x: number, y: number, radius: number, damage: number, moveKey: string,
    capsule?: { fx: number; fy: number; tx: number; ty: number; halfWidth: number }): void => {
    useGameStore.setState(state => ({
      pumpkinBlasts: [...state.pumpkinBlasts, { x, y, radius, damage, enemyId: phill.id, moveKey, ...(capsule ? { capsule, origin: { x: phcx, y: phcy } } : {}), /* origin=research/SHIELD_BLOCK.md §1-1: 帯の起点=フィルの中心 */ ...(PHILL_RETALIATE_MOVES.has(moveKey) ? { retaliate: true } : {}) }],
    }));
  };

  const phillFull = phill.bossFullStunUntil !== undefined && newGameTime < phill.bossFullStunUntil;
  let phGhostFire: GhostCounterFire | null = null;
  if (phillFull) {
    patch.bossState = 'chase'; patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  } else if ((phGhostFire = takeGhostAngelCounter(phill)) !== null) {
    phillCounterHit(phcx, phcy, phGhostFire);
    patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
  } else if (takeAngelPlay(phill, 'phillboss', startPhillMove)) {
    // ボスメーカー ▸(通常プレイでは要求箱が常に null なのでここへは来ない)。
  } else if (st === 'chase') {
    chaseMove(phill.speed);
    if (newGameTime >= (phill.bossNextActionAt ?? 0)) {
      const dist = Math.hypot(pcx - phcx, pcy - phcy);
      const liveEscorts = store.enemies.filter(e => e.bountyEscortId === phill.id).length;
      const gates: PhillMoveGates = {
        lightrainReady: newGameTime >= ph.lightrainReadyAt,
        goldringReady: newGameTime >= ph.goldringReadyAt,
        judgmentReady: newGameTime >= ph.judgmentReadyAt,
        cageReady: newGameTime >= ph.cageReadyAt,
        requiredReady: phillRequiredMoveReady(phase, newGameTime, ph.requiredReadyAt),
        summonReady: liveEscorts < PHILL_SUMMON_CAP,
      };
      const scripted = chooseScriptMove(phill, 'phillboss', phase, () => pickPhillMove(dist, gates));
      const move = scripted.move;
      patch.bossScriptQueue = scripted.remaining;
      if (move) startPhillMove(PHILL_MOVE_TO_KEY[move]);
    }
  } else if (st === 'phill-lightrain-windup') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else {
      // ★§18-1 A-5(社長裁定2026-09-18「フィルは推薦で」= 案①)。着弾点の抽選を `shotGapMs` ぶん
      // **前倒し**する。`at` は溜めの満了を基準に置くので**命中時刻は6発とも1msも変わらない**——
      // 変わるのは着弾点をサンプルする時刻だけ。これで1発目にも 220ms の予告が付く
      // (旧実装は抽選と1発目の命中が同時刻で、赤が**1フレームも描かれなかった**=掟②違反)。
      const lrEnd = phill.bossStateUntil ?? newGameTime;
      if (ph.lightrainQueue.length === 0
        && newGameTime >= phillLightrainDrawAt(lrEnd, PH_T.lightrain.shotGapMs)) {
        const hits = phillLightrainHitTimes(lrEnd, PH_T.lightrain.shotCount, PH_T.lightrain.shotGapMs);
        const queue = hits.map(at => {
          const ang = Math.random() * Math.PI * 2;
          const dist = Math.random() * 90;
          return { x: pcx + Math.cos(ang) * dist, y: pcy + Math.sin(ang) * dist, at };
        });
        ph.lightrainQueue = queue;
        patch.phillLightrainQueue = queue; // pixi描画用ミラー(§10バッチ3)
      }
      if (newGameTime >= lrEnd) {
        patch.bossState = 'phill-lightrain-active';
        patch.bossStateUntil = lrEnd + (PH_T.lightrain.shotCount - 1) * PH_T.lightrain.shotGapMs + 400;
      }
    }
  } else if (st === 'phill-lightrain-active') {
    if (ph.lightrainQueue.length > 0) {
      const due = ph.lightrainQueue.filter(q => newGameTime >= q.at);
      if (due.length > 0) {
        ph.lightrainQueue = ph.lightrainQueue.filter(q => newGameTime < q.at);
        patch.phillLightrainQueue = ph.lightrainQueue; // pixi描画用ミラー(§10バッチ3)
        for (const q of due) pushBlast(q.x, q.y, PH_T.lightrain.radius, phill.damage, 'phill-lightrain');
        sfx.beam();
      }
    }
    if (ph.lightrainQueue.length === 0 && newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'phill-lightrain-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.lightrain.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-lightrain-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-lancefan-windup') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      ph.lancefanVolley = 0; ph.lancefanNextAt = newGameTime;
      patch.bossState = 'phill-lancefan-active';
      patch.bossStateUntil = newGameTime + PH_T.lancefan.volleys * PH_T.lancefan.volleyGapMs;
    }
  } else if (st === 'phill-lancefan-active') {
    if (ph.lancefanVolley < PH_T.lancefan.volleys && newGameTime >= ph.lancefanNextAt) {
      const aim = resolveBossLockedHateAim(phill, { x: pcx, y: pcy }, store.summons);
      const baseAng = Math.atan2(aim.y - phcy, aim.x - phcx);
      const n = PH_T.lancefan.shotsPerVolley;
      const spread = (PH_T.lancefan.spreadDeg * Math.PI) / 180;
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0 : (i / (n - 1)) - 0.5;
        const ang = baseAng + t * spread;
        useGameStore.getState().addProjectile(createEnemyProjectile(phill, player, phcx + Math.cos(ang) * 400, phcy + Math.sin(ang) * 400));
      }
      sfx.shot();
      ph.lancefanVolley += 1;
      ph.lancefanNextAt = newGameTime + PH_T.lancefan.volleyGapMs;
    }
    if (ph.lancefanVolley >= PH_T.lancefan.volleys && newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'phill-lancefan-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.lancefan.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-lancefan-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-wingslash-windup') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      const fx0 = phill.aiFromX ?? phcx, fy0 = phill.aiFromY ?? phcy, tx0 = phill.aiTargetX ?? phcx, ty0 = phill.aiTargetY ?? phcy;
      pushBlast((fx0 + tx0) / 2, (fy0 + ty0) / 2, PH_T.wingslash.halfWidth, phill.damage, 'phill-wingslash',
        { fx: fx0, fy: fy0, tx: tx0, ty: ty0, halfWidth: PH_T.wingslash.halfWidth });
      patch.bossState = 'phill-wingslash-active'; patch.bossStateUntil = newGameTime + PH_T.wingslash.active;
      sfx.sweep();
    }
  } else if (st === 'phill-wingslash-active') {
    if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'phill-wingslash-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.wingslash.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-wingslash-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-wingthrust-windup') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      const fx0 = phill.aiFromX ?? phcx, fy0 = phill.aiFromY ?? phcy, tx0 = phill.aiTargetX ?? phcx, ty0 = phill.aiTargetY ?? phcy;
      pushBlast((fx0 + tx0) / 2, (fy0 + ty0) / 2, PH_T.wingthrust.halfWidth, phill.damage, 'phill-wingthrust',
        { fx: fx0, fy: fy0, tx: tx0, ty: ty0, halfWidth: PH_T.wingthrust.halfWidth });
      patch.bossState = 'phill-wingthrust-active'; patch.bossStateUntil = newGameTime + PH_T.wingthrust.active;
      sfx.thrust();
    }
  } else if (st === 'phill-wingthrust-active') {
    if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'phill-wingthrust-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.wingthrust.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-wingthrust-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-wingcombo-windup') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      const fx0 = phill.aiFromX ?? phcx, fy0 = phill.aiFromY ?? phcy, tx0 = phill.aiTargetX ?? phcx, ty0 = phill.aiTargetY ?? phcy;
      pushBlast((fx0 + tx0) / 2, (fy0 + ty0) / 2, PH_T.wingcombo.halfWidth, phill.damage, 'phill-wingcombo',
        { fx: fx0, fy: fy0, tx: tx0, ty: ty0, halfWidth: PH_T.wingcombo.halfWidth });
      patch.bossState = 'phill-wingcombo-active1'; patch.bossStateUntil = newGameTime + PH_T.wingcombo.active1;
      sfx.sweep();
    }
  } else if (st === 'phill-wingcombo-active1') {
    if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'phill-wingcombo-gap'; patch.bossStateUntil = newGameTime + PH_T.wingcombo.gapMs;
    }
  } else if (st === 'phill-wingcombo-gap') {
    // 2撃目のディレイ(§10-3の5「羽連撃(物理③): 左右の羽で2連斬り(帯×2・2撃目ディレイ)」)。
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      const fx0 = phill.aiFromX ?? phcx, fy0 = phill.aiFromY ?? phcy, tx0 = phill.aiTargetX ?? phcx, ty0 = phill.aiTargetY ?? phcy;
      pushBlast((fx0 + tx0) / 2, (fy0 + ty0) / 2, PH_T.wingcombo.halfWidth, phill.damage, 'phill-wingcombo',
        { fx: fx0, fy: fy0, tx: tx0, ty: ty0, halfWidth: PH_T.wingcombo.halfWidth });
      patch.bossState = 'phill-wingcombo-active2'; patch.bossStateUntil = newGameTime + PH_T.wingcombo.active2;
      sfx.sweep();
    }
  } else if (st === 'phill-wingcombo-active2') {
    if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'phill-wingcombo-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.wingcombo.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-wingcombo-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-summon-windup') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      const liveEscorts = store.enemies.filter(e => e.bountyEscortId === phill.id).length;
      const n = phillSummonSpawnCount(liveEscorts);
      if (n > 0) {
        const escorts: Enemy[] = [];
        for (let i = 0; i < n; i++) {
          const ang = (Math.PI * 2 * i) / n + Math.random() * 0.4;
          const ex = phcx + Math.cos(ang) * 90, ey = phcy + Math.sin(ang) * 90;
          const e = spawnEnemyAt('zombie', ex - 16, ey - 16, newGameTime);
          e.bountyEscortId = phill.id;
          escorts.push(e);
        }
        useGameStore.setState(st2 => ({ enemies: [...st2.enemies, ...escorts] }));
        sfx.summon();
      }
      patch.bossState = 'phill-summon-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.summon.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-summon-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-goldring-windup') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      pushBlast(phcx, phcy, PH_T.goldring.radius, phill.damage, 'phill-goldring');
      patch.bossState = 'phill-goldring-active'; patch.bossStateUntil = newGameTime + PH_T.goldring.active;
      sfx.beam();
    }
  } else if (st === 'phill-goldring-active') {
    if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'phill-goldring-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.goldring.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-goldring-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-judgment-windup') {
    // ★カウンター必須(§10-9/§10-12#16): 追尾中=予告のみ(判定なし・ジャンプ着地円と同型)。
    // 早期カウンターは他の天使と同じ自己完結windupチェックで許す(赤=判定一致・避け切れなくても弾ける)。
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      const tx = phill.aiTargetX ?? pcx, ty = phill.aiTargetY ?? pcy;
      pushBlast(tx, ty, PH_T.judgment.radius, phillRequiredMoveDamage(phill.damage, player.maxHealth), 'phill-judgment');
      ph.requiredReadyAt = newGameTime + PHILL_REQUIRED_GAP_MS * bossLowHpCdMult(phill);
      patch.bossState = 'phill-judgment-active'; patch.bossStateUntil = newGameTime + PH_T.judgment.active;
      sfx.beam();
    } else {
      patch.aiTargetX = pcx; patch.aiTargetY = pcy; // 追尾(判定はまだ無い)
    }
  } else if (st === 'phill-judgment-active') {
    if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'phill-judgment-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.judgment.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-judgment-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-cage-windup') {
    // ★カウンター必須(§10-9/§10-12#16): 収縮円は溜め開始でロックした中心から閉じる(以後追尾しない=
    // 「逃げ場なし」)。初期半径は可視短辺×0.45を上限にクランプ(§10-12#17・?zoomlock=0.4でも破綻しない)。
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      const tx = phill.aiTargetX ?? pcx, ty = phill.aiTargetY ?? pcy;
      pushBlast(tx, ty, PH_T.cage.closeRadius, phillRequiredMoveDamage(phill.damage, player.maxHealth), 'phill-cage');
      ph.requiredReadyAt = newGameTime + PHILL_REQUIRED_GAP_MS * bossLowHpCdMult(phill);
      patch.bossState = 'phill-cage-active'; patch.bossStateUntil = newGameTime + PH_T.cage.active;
      sfx.beam();
    }
  } else if (st === 'phill-cage-active') {
    if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'phill-cage-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.cage.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-cage-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-meteor-windup') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      const ids: string[] = [];
      for (let i = 0; i < PH_T.meteor.count; i++) {
        const ang = ((i - (PH_T.meteor.count - 1) / 2) * 0.35);
        const baseAim = resolveBossLockedHateAim(phill, { x: pcx, y: pcy }, store.summons);
        const baseAng = Math.atan2(baseAim.y - phcy, baseAim.x - phcx) + ang;
        const proj = createEnemyProjectile(phill, player, phcx + Math.cos(baseAng) * 400, phcy + Math.sin(baseAng) * 400);
        useGameStore.getState().addProjectile(proj);
        ids.push(proj.id);
      }
      ph.meteorHomingIds = [...ph.meteorHomingIds, ...ids];
      sfx.shot();
      patch.bossState = 'phill-meteor-active'; patch.bossStateUntil = newGameTime + PH_T.meteor.gapMs * PH_T.meteor.count;
    }
  } else if (st === 'phill-meteor-active') {
    if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'phill-meteor-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.meteor.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-meteor-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-ringtoss-windup') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      const fx0 = phill.aiFromX ?? phcx, fy0 = phill.aiFromY ?? phcy, tx0 = phill.aiTargetX ?? phcx, ty0 = phill.aiTargetY ?? phcy;
      pushBlast((fx0 + tx0) / 2, (fy0 + ty0) / 2, PH_T.ringtoss.halfWidth, phill.damage, 'phill-ringtoss',
        { fx: fx0, fy: fy0, tx: tx0, ty: ty0, halfWidth: PH_T.ringtoss.halfWidth });
      patch.bossState = 'phill-ringtoss-out'; patch.bossStateUntil = newGameTime + PH_T.ringtoss.outMs;
      sfx.throw();
    }
  } else if (st === 'phill-ringtoss-out') {
    if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      const fx0 = phill.aiFromX ?? phcx, fy0 = phill.aiFromY ?? phcy, tx0 = phill.aiTargetX ?? phcx, ty0 = phill.aiTargetY ?? phcy;
      pushBlast((fx0 + tx0) / 2, (fy0 + ty0) / 2, PH_T.ringtoss.halfWidth, phill.damage, 'phill-ringtoss',
        { fx: fx0, fy: fy0, tx: tx0, ty: ty0, halfWidth: PH_T.ringtoss.halfWidth });
      patch.bossState = 'phill-ringtoss-back'; patch.bossStateUntil = newGameTime + PH_T.ringtoss.backMs;
    }
  } else if (st === 'phill-ringtoss-back') {
    if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'phill-ringtoss-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.ringtoss.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-ringtoss-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-dive-windup') {
    // 急降下(技12): 追尾する影マーカー(判定なし)→急降下+着地円(ジャンプ着地レールの大型版)。
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.aiFromX = phcx; patch.aiFromY = phcy; // 現在位置=飛び出し点
      // 着地点は溜め開始でロック済み(v0.25.3148と同じ流儀=aiTargetX/Yはここでは狙い直さない)。
      patch.bossState = 'phill-dive-fall'; patch.bossStateUntil = newGameTime + PH_T.dive.fallMs;
      patch.aiStartedAt = newGameTime;
    } else {
      patch.aiTargetX = pcx; patch.aiTargetY = pcy; // 追尾(判定はまだ無い)
    }
  } else if (st === 'phill-dive-fall') {
    const fx0 = phill.aiFromX ?? phcx, fy0 = phill.aiFromY ?? phcy, tx0 = phill.aiTargetX ?? phcx, ty0 = phill.aiTargetY ?? phcy;
    const t = Math.max(0, Math.min(1, (newGameTime - (phill.aiStartedAt ?? newGameTime)) / PH_T.dive.fallMs));
    const tEs = airHopEase01(t); // v0.25.3076「滑空って全てのジャンプね」と同じ緩急曲線
    patch.x = (fx0 + (tx0 - fx0) * tEs) - phill.width / 2;
    patch.y = (fy0 + (ty0 - fy0) * tEs) - phill.height / 2;
    if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      pushBlast(tx0, ty0, PH_T.dive.radius, phill.damage, 'phill-dive');
      patch.bossState = 'phill-dive-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.dive.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-dive-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else if (st === 'phill-feathershot-windup') {
    // 羽根散弾(技14・§10-13): 専用飛翔体(skadiIceBlades共有配列にvisual:'feather')。
    // 打ち返し対象外=避ける系(ラフィの骨/ジブリルのランス/スカディの氷刃と同型)。
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      const aim = resolveBossLockedHateAim(phill, { x: pcx, y: pcy }, store.summons);
      const baseAng = Math.atan2(aim.y - phcy, aim.x - phcx);
      const n = PH_T.feathershot.count;
      const spread = (PH_T.feathershot.spreadDeg * Math.PI) / 180;
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0 : (i / (n - 1)) - 0.5;
        useGameStore.getState().spawnSkadiBlade(phcx, phcy, baseAng + t * spread, newGameTime + 250, phill.id, 'feather');
      }
      sfx.throw();
      patch.bossState = 'phill-feathershot-recover';
      patch.bossStateUntil = newGameTime + choreographyRecoverMs(PH_T.feathershot.recover, (phill.bossScriptQueue?.length ?? 0) > 0);
    }
  } else if (st === 'phill-feathershot-recover') {
    const { overlap, counterActive } = bodyOverlapNow(phill);
    if (overlap && counterActive) {
      phillCounterHit(phcx, phcy); patch.bossState = 'chase'; patch.bossNextActionAt = nextActionDelay(newGameTime, phill);
    } else if (newGameTime >= (phill.bossStateUntil ?? 0)) {
      patch.bossState = 'chase'; patch.bossNextActionAt = scriptOrNeutralAt(newGameTime, phill);
    }
  } else {
    patch.bossState = 'chase'; patch.bossNextActionAt = newGameTime + AN_C.stunNextActionMs;
  }

  void onPlayerDeath; // フィルの技は全てpumpkinBlasts/共通弾/専用飛翔体経由=combatTick側がdamagePlayerと死亡判定を担う(他の被弾直呼びを持つ技が無いため未使用)。
  applyPatch(phill.id, patch);
};

// --- ディスパッチャ(両呼び出し側の入口) -----------------------------------------------------
/** 剣雨十字の剣の通し番号(描画の鍵)。 */
let miguelSwordRainSeq = 1;
/** まだ刺さっていない剣の円(ボット・守護霊の回避が読む写し=Enemy.mSwordRainThreats)。 */
const swordRainThreatsFor = (rain: readonly MiguelSwordRainLive[], enemyId: string): { x: number; y: number; radius: number }[] | undefined => {
  const t = rain.filter(sw => sw.enemyId === enemyId && !sw.landed).map(sw => ({ x: sw.x, y: sw.y, radius: sw.radius }));
  return t.length > 0 ? t : undefined;
};

/**
 * ミゲル「剣雨十字」の剣の雨の消化(store.miguelSwordRain)。**ボスの体・州とは独立に、時計だけで降る**:
 * 格闘の固まり・拘束・カウンター中断・ボスメーカーの停止・ミゲルが倒れた後も、紫が消え切る瞬間(impactAt)に当たる。
 * 当たりは既存の爆風の配管(pumpkinBlasts)へ noParry で積む=紫の文法(弾けない)・盾は防ぐ。
 * 呼び出し: runAngelBossTick の先頭(早期 return より前)+ ボスメーカー停止中は useGameLoop が直接呼ぶ。
 * 1フレームに2回呼ばれても、2回目は積む物が無い(landed で止まる)。
 */
export const tickMiguelSwordRain = (newGameTime: number): void => {
  const st0 = useGameStore.getState();
  const rain = st0.miguelSwordRain;
  if (rain.length === 0) return;
  const { next, due } = stepMiguelSwordRain(rain, newGameTime);
  if (next === rain) return;
  const owners = new Set(rain.map(sw => sw.enemyId));
  useGameStore.setState(state => ({
    miguelSwordRain: [...next],
    pumpkinBlasts: due.length === 0 ? state.pumpkinBlasts : [...state.pumpkinBlasts, ...due.map(sw => ({
      x: sw.x, y: sw.y, radius: sw.radius, damage: sw.damage, enemyId: sw.enemyId,
      moveKey: 'miguel-swordrain', noParry: true as const,
    }))],
    enemies: state.enemies.some(e => owners.has(e.id))
      ? state.enemies.map(e => (owners.has(e.id) ? { ...e, mSwordRainThreats: swordRainThreatsFor(next, e.id) } : e))
      : state.enemies,
  }));
};

export const runAngelBossTick = (
  s: AngelBossState, newGameTime: number, deltaTime: number, moveSpeedMult: number,
  sfx: AngelSfx, onPlayerDeath: (x: number, y: number) => void,
): void => {
  // 剣の雨はボスの tick の止め方(拘束・格闘の固まり・中断・不在)に関係なく降らせる=早期 return より前。
  tickMiguelSwordRain(newGameTime);
  const angel = useGameStore.getState().enemies.find(e => isGate2AngelBoss(e.type) && e.bossState != null);
  if (!angel) return;
  // ★カウンターで「出していた1手だけ」を終わらせる(社長指示2026-10-01・counterCut.ts)。
  // 爆風/帯のパリィ(combatTick)が立てた旗を引き取り、追跡へ戻して間を置く。台本の残りは捨てない
  // (間が明けたら chooseScriptMove が残りから出す)。このフレームは tick を回さない
  // (手元の angel は旗を立てる前の州のままなので、回すと技の続きを書き戻す)。
  if (angel.bossMoveCutPending) {
    applyPatch(angel.id, {
      bossMoveCutPending: undefined, bossState: 'chase', bossStateUntil: undefined,
      bossNextActionAt: newGameTime + COUNTER_CUT_GAP_MS, bossBurstLeft: 0,
    });
    settleAngelPlayback('chase');
    return;
  }
  // トラップ(root)中は他のボスと揃えて「停止」(社長裁定v0.25.1690。v0.25.1688の移動半減から改訂)。
  // 天使は updateEnemies のroot分岐(vx=0)を素通りする(isHiddenBoss=スキップ)ため、ここで止める。
  // 裏ボスのfrozen相当: 平常時(chase=移動/次攻撃の起点)のみtickを止める=移動も新規攻撃も停止。
  // 攻撃の実行中(windup/払い/ジャンプ/counter-leap等)は完走させる(tickだけ止めると時計が先へ進み、
  // root明けにツイーンが瞬間完了=テレポートに見えるため)。攻撃が終わればchaseへ戻り凍結する。
  const rooted = angel.rootUntil !== undefined && newGameTime < angel.rootUntil;
  if (rooted && (angel.bossState ?? 'chase') === 'chase') return;
  // ★格闘の食らいの固まり(research/BRAWLER.md §11-1・社長指示2026-11-08「ボスも、雑魚と共通の止まりにしよう」): 拘束と同じ止め方
  //   (追いかけの間だけ・技の最中は完走)。行動の時計は enemyClocks が止める=明けたら続きから。
  // ★格闘の浮き(§12-1)も同じ止め方(社長承認2026-11-09・旧: 天使は浮きを見ておらず、浮いても動けていた)。
  if (brawlerStopOnlyNow(angel, newGameTime, Date.now())) return;
  // ボスメーカー: 単独再生の立ち下がり(1)=**tickの前**。気絶/カウンター/割り込みで技が消された時の
  // 受け皿(これが無いと angelSoloActive が立ちっぱなしになり ⏸ が二度と効かなくなる)。
  settleAngelPlayback(angel.bossState);
  if (angel.type === 'miguel') {
    if (MIGUEL_SCRIPT_ENABLED) runMiguelTick(angel, s, newGameTime, deltaTime, moveSpeedMult, sfx, onPlayerDeath);
    else runMiguelTickLegacy(angel, s, newGameTime, deltaTime, moveSpeedMult, sfx, onPlayerDeath);
  } else if (angel.type === 'jibril') {
    if (JIBRIL_SCRIPT_ENABLED) runJibrilTick(angel, s, newGameTime, deltaTime, moveSpeedMult, sfx);
    else runJibrilTickLegacy(angel, s, newGameTime, deltaTime, moveSpeedMult, sfx);
  } else if (angel.type === 'rafi') {
    if (RAFI_SCRIPT_ENABLED) runRafiTick(angel, s, newGameTime, deltaTime, moveSpeedMult, sfx);
    else runRafiTickLegacy(angel, s, newGameTime, deltaTime, moveSpeedMult, sfx);
  } else if (angel.type === 'uri') {
    runUriTick(angel, s, newGameTime, deltaTime, moveSpeedMult, sfx, onPlayerDeath);
  } else if (angel.type === 'suriel') {
    runSurielTick(angel, s, newGameTime, deltaTime, moveSpeedMult, sfx, onPlayerDeath);
  } else if (angel.type === 'acrasiel') {
    runAcrasielTick(angel, s, newGameTime, deltaTime, moveSpeedMult, sfx, onPlayerDeath);
  } else if (angel.type === 'phillboss') {
    runPhillTick(angel, s, newGameTime, deltaTime, moveSpeedMult, sfx, onPlayerDeath);
  }
  // ボスメーカー: 単独再生の立ち下がり(2)=**tickの直後**。技がchaseへ戻ったそのフレームで終える
  // (停止中に「余分な1フレームだけ歩く」が起きない)。ループONなら次フレームにもう一度始まる。
  if (angelSoloActive) {
    settleAngelPlayback(useGameStore.getState().enemies.find(e => e.id === angel.id)?.bossState);
  }
};

// --- ジブリルのランタン火(bossFires)のtick(旧useGameLoop v0.25.1664ブロックの移設・挙動不変) ---
// 寿命切れ回収+有効化後のプレイヤー接触判定。触れると30固定ダメージでその火は消える(単発)。
// 1フレーム1ヒット制限(重なり火の多重ダメージ/i-frame無視を防ぐ)。
export const tickAngelBossFires = (newGameTime: number, onPlayerDeath: (x: number, y: number) => void): void => {
  const bf = useGameStore.getState().bossFires;
  if (bf.length === 0) return;
  const pl = useGameStore.getState().player;
  const plcx = pl.x + pl.width / 2, plcy = pl.y + pl.height / 2;
  const hitR = JB_T.fire.radius + Math.min(pl.width, pl.height) / 2;
  let died = false;
  let struck = false;
  const survivors: typeof bf = [];
  for (const f of bf) {
    if (newGameTime >= f.expireAt) continue;
    const active = newGameTime >= f.activateAt;
    // research/MUTANT_HERO.md §4-2: 同じ円・同じダメージで守護霊と英雄にも(プレイヤーの被弾/無敵/1フレーム1ヒットとは独立)。
    if (active) hitThirdParties({ kind: 'circle', cx: f.x, cy: f.y, r: JB_T.fire.radius }, JB_T.fire.damage, undefined, 'jibril-lantern');
    if (active && !pl.invulnerable && !died && !struck && Math.hypot(plcx - f.x, plcy - f.y) <= hitR) {
      struck = true;
      const d = useGameStore.getState().damagePlayer(JB_T.fire.damage, 'ジブリルのランタン火', f.x, f.y, undefined, undefined, 'jibril-lantern', undefined, undefined, { type: 'jibril' }, { leverGuard: 'none' }); // 置かれた火は格闘のレバーガードの対象外(research/BRAWLER.md §12-1c) // G4a計測タグ(記録専用・置いた火はランタンの技に帰属)
      if (d) { died = true; onPlayerDeath(plcx, plcy); }
      continue;
    }
    survivors.push(f);
  }
  if (survivors.length !== bf.length) useGameStore.getState().setBossFires(survivors);
};

// --- ウリの炎の床(uriFlames)のtick(2026-11-30・ジブリルのランタン火と同じ形=ウリ本体の tick と独立) ---
// ①消え切った炎を捨てる ②燃え上がった瞬間の火の粉(派手さの絵=2類・判定より大きく)。輪を閉じる炎(closer)が
// 燃え上がったら輪の中心にリングを1つ(判定なし) ③燃えている炎の判定(1類・踏んでいる間ダメージ)。
// 判定はグレンの血溜まり(combatTick.applyGlenFloorDamage)と同じ作法: 円(中心距離 <= 炎の半径+プレイヤーの当たり半径)・
// ダメージ=置いた時の本体の damage・1フレーム1ヒット・連続ヒットは被弾無敵(INVULN_MS)が間引く・格闘のレバーガードの対象外。
// ウリが倒れた後・固まっている間・拘束中も、炎は予定どおり燃えて当たり、順に消える。
export const tickUriFlames = (newGameTime: number, onPlayerDeath: (x: number, y: number) => void): void => {
  const st = useGameStore.getState();
  let flames = st.uriFlames;
  if (flames.length === 0) return;
  let changed = false;
  if (flames.some(f => newGameTime >= f.goneAt)) { flames = flames.filter(f => newGameTime < f.goneAt); changed = true; }
  if (flames.some(f => !f.lit && !f.quiet && newGameTime >= f.igniteAt && newGameTime < f.fadeAt)) {
    const fxNow = Date.now();
    flames = flames.map(f => {
      if (f.lit || f.quiet || newGameTime < f.igniteAt || newGameTime >= f.fadeAt) return f;
      st.spawnBurst(f.x, f.y, '#fb923c', 10);
      st.spawnEffect({
        kind: 'explosion', id: `uri-flame-${f.ownerId}-${f.placedAt}-${Math.round(f.x)}-${Math.round(f.y)}`,
        x: f.x, y: f.y + f.r * 0.45, radius: f.r * 1.35, createdAt: fxNow, duration: 420,
      });
      if (f.closer && f.ringCx !== undefined && f.ringCy !== undefined) {
        // 輪が閉じた瞬間: 輪の中心から縁まで広がるリング(判定なし・派手さの絵)。
        st.spawnRing(f.ringCx, f.ringCy, uriFlameR(), URI_FIRE.arenaR, 'rgba(251,146,60,0.85)', 5, 520);
      }
      return { ...f, lit: true as const };
    });
    changed = true;
  }
  if (changed) st.setUriFlames(flames);
  const pl = st.player;
  const pcx = pl.x + pl.width / 2, pcy = pl.y + pl.height / 2;
  const pr = Math.max(pl.width, pl.height) / 2;
  let struck = false;
  for (const f of flames) {
    if (!uriFlameHot(f, newGameTime)) continue;
    hitThirdParties({ kind: 'circle', cx: f.x, cy: f.y, r: f.r }, f.damage, f.ownerId, 'floor:uri-firering');
    if (struck || Math.hypot(pcx - f.x, pcy - f.y) > f.r + pr) continue;
    struck = true; // 1フレーム1ヒット
    const died = useGameStore.getState().damagePlayer(f.damage, `${enemyDeathLabel('uri')}の炎`, f.x, f.y, undefined, undefined, 'uri-firering', undefined, undefined, { type: 'uri', id: f.ownerId },
      { leverGuard: 'none' }); // 床(踏んでいる間ダメージを受け続ける物)は格闘のレバーガードの対象外
    if (died) onPlayerDeath(pcx, pcy);
  }
};

// --- アクラシエルの結晶の槍(acrasielSpears)のtick(§6.28-19 バッチM63・新規) ---------------------
// 設置から2秒後(fireAt)に一度だけ円形AoEへ起爆して消える(命中してもしなくても消える=一撃だけの
// 遅延起爆・ジャイアント踏み鳴らしと同型)。ボス自身が倒れた後もハザードは独立して起爆する
// (damageはspawn時のenemy.damageを保持済みなのでボス消滅後も参照不要)。
export const tickAcrasielSpears = (
  newGameTime: number, onPlayerDeath: (x: number, y: number) => void, sfx: AngelSfx = NOOP_ANGEL_SFX,
): void => {
  const spears = useGameStore.getState().acrasielSpears;
  if (spears.length === 0) return;
  const pl = useGameStore.getState().player;
  const plcx = pl.x + pl.width / 2, plcy = pl.y + pl.height / 2;
  const pr = Math.max(pl.width, pl.height) / 2;
  let died = false;
  // ★v0.25.3591(監査 A-3「赤い予告が出ているのにカウンター手段が1つも無い」): 起爆は damagePlayer
  // 直呼びで、ブラストパリィ(命中の瞬間の弾き)すら通らなかった。**赤円の中で窓が開いていれば
  // 起爆をカウンターで潰せる**ようにする(1本につき1回・1フレームに1本まで=多重成立させない)。
  // ※監査の推奨は「pumpkinBlastsへ積む」だったが、そちらは爆発FX/ノックバック/死因ラベルまで
  //   変わる(=演出の変更)。今回は「成立域の幾何だけ」を直す発注なので、同じ効果を持つこちらを採った。
  let counteredThisFrame = false;
  const survivors: typeof spears = [];
  for (const sp of spears) {
    if (newGameTime >= sp.fireAt) {
      // research/SHIELD_BLOCK.md §1(円): 起爆の中心から見て盾の影、かつ盾から 40px 以内なら防ぐ(カウンター潰しより前。守護霊・英雄は下で従来どおり)。
      const inCircle = Math.hypot(plcx - sp.x, plcy - sp.y) <= AC_T.spear.radius + pr && !shieldGuardsPlayerArea(sp.x, sp.y, 'acrasiel');
      // research/MUTANT_HERO.md §4-2: 起爆の円で守護霊と英雄にも(プレイヤーのカウンター潰し/無敵とは独立)。
      hitThirdParties({ kind: 'circle', cx: sp.x, cy: sp.y, r: AC_T.spear.radius }, sp.damage, sp.enemyId, 'acrasiel-spear');
      if (inCircle && !counteredThisFrame && isCounterActive(pl, Date.now())) {
        const owner = useGameStore.getState().enemies.find(e => e.id === sp.enemyId);
        if (owner) {
          counteredThisFrame = true;
          angelCounterHit(owner, owner.x + owner.width / 2, sp.x, sp.y, sfx);
          continue; // 起爆は潰れた=ダメージは出さない
        }
      }
      sfx.iceBurst(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用・起爆1本ごと)
      // ★社長指示2026-09-11「全部の技を見直して激ムズ派手に」。起爆は半径60の円が6つだけで、
      // 円と円の間(約100px)に立っていれば無傷だった。**起爆の瞬間に槍1本ごとに3方向へ破片弾**を
      // 撒いて隙間を埋める(角度は純関数 acrasielSpearShardAngles。槍の向きから外へ開く扇)。
      {
        const owner2 = useGameStore.getState().enemies.find(e => e.id === sp.enemyId);
        if (owner2) {
          for (const a of acrasielSpearShardAngles(sp.angle)) {
            useGameStore.getState().addProjectile(
              createEnemyProjectile(owner2, pl, sp.x + Math.cos(a) * 1000, sp.y + Math.sin(a) * 1000, sp.x, sp.y,
                ACRASIEL_SPEAR_SHARD_PROFILE),
            );
          }
        }
      }
      if (!pl.invulnerable && !died && inCircle) {
        const d = useGameStore.getState().damagePlayer(sp.damage, `${enemyDeathLabel('acrasiel')}の結晶の槍`, sp.x, sp.y, undefined, undefined, 'acrasiel-spear', undefined, undefined, { type: 'acrasiel' }); // G4a計測タグ(記録専用・遅延起爆は残響で槍へ帰属)
        if (d) { died = true; onPlayerDeath(plcx, plcy); }
      }
      continue;
    }
    survivors.push(sp);
  }
  if (survivors.length !== spears.length) useGameStore.getState().setAcrasielSpears(survivors);
};
