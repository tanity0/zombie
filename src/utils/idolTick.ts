// 監査レポート§2(バッチ3・v0.25.2613): idol(stage-2隠しボス)のコントローラ。
// useGameLoop.ts に直書きされていた状態機械を、実プレイとヘッドレス(計測プローブ)の両方から
// 呼べる純関数へ移設した(angelBossTick.ts と同じ流儀・実装精度の規律4)。
// - シミュレーション(移動・攻撃判定・弾/帯の生成・カウンター報酬)はここで store を直接叩く。
// - 音(playSfx)と死亡通知だけコールバックで注入(audioManagerはヘッドレスでimportしない縛り)。
//
// 状態文法(監査レポート§3-1): NEUTRAL(主戦帯を維持) → STRING(連段) → REST(休符) → NEUTRAL。
// 懲罰(PUNISH)は中立中いつでも割り込む。**休符は必ず入る**(プレイヤーのターンを消さない)。
import { bossLowHpCdMult } from './bossLowHpCd';
import { newMoveHistory } from './newMovePreRoll';
import { brawlerStopOnlyNow } from './brawlerCombo'; // 格闘の食らいの固まり(ボス級も・research/BRAWLER.md §11-1)
import { COUNTER_CUT_GAP_MS } from './counterCut';
import type { Enemy, EnemyClockStash } from '../types/game';
// ★§16-H: 硬直中は行動の時計を止める(述語と預かりの仕組みは全敵で1本を共有する)。
import { isEnemyFrozenForClocks, tickModuleClockFreeze } from './enemyClocks';
// ★カウンター憲法(v0.25.3947): 面成立の専用関数 counterHit の削除に伴い、それ専用だった import
// (GLOW_R_L / counterReplyDamage / クリ・演出定数 / getActiveGun / recordCritHit / refundCounterCooldown)を整理。
import {
  useGameStore, bossCritCdMult, bossSlowMult, enemyDeathLabel,
  knockbackSpeedFor,
  currentFriendlyShield, noteShieldBeam, // research/SHIELD_BLOCK.md: シールドで技を防ぐ
  takeBrawlerBeamCut, // 格闘の構えで受けられた光線の中断(research/BRAWLER.md §12-3d)
} from '../store/gameStore';
import { splitBeamAtShield, beamStripsHit } from '../world/shieldBlock'; // research/SHIELD_BLOCK.md §2/§8: レーザー=壁(光線の幅)
import { createEnemyProjectile } from './enemyUtils';
import { hitThirdParties } from './heroBlast'; // research/MUTANT_HERO.md §4-2: 守護霊と英雄にも同じ形で当てる
// v0.25.2617(社長報告「m2は移動できる範囲が限られてるのに、ボスだけその外に移動してる」):
// プレイヤーの移動クランプと**同じ純関数**を使う。`playableArea.ts` は「行ける帯」の唯一の出どころで、
// プレイヤー移動・湧き制限・帯の外の減光が全てここから導かれている。ボスだけがこれを通っていなかった。
import { clampRectToPlayableArea, type PlayableAreaCtx } from '../world/playableArea';
import { nudgeToClearLabSpot } from '../world/labWalls'; // 大ジャンプの着地点を壁・プロップの外へ(ゴール・UVバーと同じ置き場所の作法)
import { distToBandRect } from './geometry'; // v0.25.3496: 帯の判定=描いてある四角
import { phaseJustChanged } from './bossScript';
import { IDOL_NEUTRAL_RULED_MS } from './bossRebuild'; // ★社長裁定2026-08-27: 偶像のインターバル=1.2秒(移動しながら)
import { neutralVerb, punishTrigger, advanceLingerMs, type NeutralVerb } from './bossSkeleton';
import { resolveBossHateAim, resolveBossLockedHateAim, type HateSide } from './bossHate';
import {
  IDOL_TUNING, IDOL_PUNISH, IDOL_NEUTRAL_BAND,
  IDOL_VERB_SPEED_MULT, IDOL_TIMING, IDOL_MOVES_ALL, IDOL_ORB_SPREAD_RAD,
  idolZone, idolPhaseForHealth, idolFanCount, idolOrbCount, idolWaveActive,
  idolShot, idolShotFireMs, idolMoveTiming, isIdolShot, idolGunMuzzle,
  IDOL_LEAP_CROUCH_STATE, IDOL_LEAP_AIR_STATE, idolLeapLanding, idolLeapGroundEase, idolLeapAirProgress,
  idolLeapReady, idolLeapFar,
  idolPickString, idolPounceEligible, idolPounceLanding, IDOL_POUNCE_FULL,
  type IdolMove, type IdolShotSlot, type IdolShotSpec,
} from './idolScript';
import { HEAVY_GRENADE_FUSE_MS, HEAVY_GRENADE_DAMAGE, HEAVY_GRENADE_SPEED } from './grenadeSpec';

export interface IdolSfx {
  /** 予兆SE。gain=音量の倍率(既定1。体力半分からの飛び込みの着地直後の拳は `IDOL_POUNCE_PUNCH_ALERT_GAIN`)。 */
  alert: (gain?: number) => void;
  counter: (gain?: number) => void;
  reward: (gain?: number) => void;
  // v0.25.3700(社長指示・プレイヤー近似流用): 技SEの追加分。全て () => void。
  shot: () => void;
  snipe: () => void;
  throwNade: () => void;
  /** 笑い声(社長提供2026-10-05「登場シーンとか、技の時にたまに」)。 */
  laugh?: () => void;
  /** 拳で壁・プロップを壊す(社長指示2026-10-20)。呼び手が壊す処理(utils/labCrawlerTick.breakLabObstaclesInSweep)を渡す。無ければ壊さない。 */
  breakObstacles?: (ax: number, ay: number, bx: number, by: number, halfW: number, gameTime: number) => void;
  /** 大ジャンプの踏み切り(社長指示2026-10-20)。超遠=画面の外のことが多いので、音で「跳んだ」を知らせる。 */
  leap?: () => void;
  /** 大ジャンプの着地(派手さの音・判定なし)。 */
  land?: () => void;
}
/** 飛び込みの着地直後の拳の予兆SEの音量(通常の7割)。近距離の拳は音でも読ませる・踏み切りの予兆SEと区別する。 */
export const IDOL_POUNCE_PUNCH_ALERT_GAIN = 0.7;
/** 大ジャンプの着地の画面の揺れ(描画のみ・派手さの絵)。小さく短く=ダメージの揺れと取り違えない。 */
export const IDOL_LEAP_LAND_SHAKE_MS = 220;
export const IDOL_LEAP_LAND_SHAKE_MAG = 8; // クリエイティブ監査#8: 4では大ジャンプの着地の重さが出ない。向き=着地点→自機

/** 技で笑う頻度: 前に笑ってからこの数の技を出し、かつこの時間が経っていたら笑う(乱数を使わない=テストの再現性を崩さない)。 */
export const IDOL_LAUGH_EVERY_MOVES = 3;
export const IDOL_LAUGH_MIN_GAP_MS = 9000;
export const NOOP_IDOL_SFX: IdolSfx = {
  alert: () => {}, counter: () => {}, reward: () => {},
  shot: () => {}, snipe: () => {}, throwNade: () => {},
};

/** ラン単位の状態(useGameLoop / プローブがラン開始時に作り直す)。 */
export interface IdolTickState {
  seq: IdolMove[];        // 進行中のストリング(空=中立)
  step: number;           // 次に出す段のindex
  strafeDir: 1 | -1;      // 並走の向き
  wavePending: boolean;   // Phase2の第二波が未発火か
  farSince: number; meleeSince: number; angleSince: number; lastAngle: number;
  /**
   * 誘導弾(毎フレーム旋回させる対象)。**旋回速度は毎フレーム引き直す**ので、
   * ここには「どの技から出た弾か」だけを持つ(メーカーで旋回速度を変えると飛行中の弾にも効く)。
   */
  homing: { id: string; move: IdolMove; side: HateSide }[];
  // ---- 射撃部品の連射(v0.25.2638) ----
  shotSlot: IdolShotSlot | null;  // いま撃っている枠
  shotWavesLeft: number;          // 残りの斉射数
  shotNextAt: number;             // 次の斉射の時刻(gameTime)
  shotAngle: number;              // aimMode=1(予告開始で固定)のロック角
  shotWaveIdx: number;            // 何斉射目か(waveTurnDeg の回転に使う)
  // ---- 偏差撃ち(aimMode=2)のためのプレイヤー速度 ----
  lastPx: number; lastPy: number; playerVx: number; playerVy: number;
  /** 笑い声: 登場で笑った個体・最後に笑った時刻・それから出した技の数。 */
  laughedIdolId?: string; lastLaughAt?: number; movesSinceLaugh?: number;
  /** 大ジャンプ(社長指示2026-10-20): 狙いの相手が超遠に居続けた時間(ms・何をしていても数え、超遠を外れたら0)と、次に跳べる時刻(gameTime)。 */
  leapFarMs: number; leapReadyAt: number;
  /**
   * 体力半分からの飛び込み→拳(社長指示2026-11-30): 次に出せる時刻(gameTime)と、いま跳んでいる大ジャンプの種類
   * (`orb`=超遠からの大ジャンプ→追尾弾 / `pounce`=目の前へ降りて台本の続き=拳…)。
   */
  pounceReadyAt: number; leapKind: 'orb' | 'pounce';
  /** 新技の先振り(utils/newMovePreRoll.ts): 飛び込みの数え始め(gameTime・未設定=まだ数えていない)と、直前の技が飛び込みだったか。 */
  pounceSinceAt?: number; pounceWasLast: boolean;
  /**
   * ★PACING_PUZZLE.md §16-H(硬直中は全ての時計が止まる)。**Enemy に無い時計**
   * (ここの `shotNextAt`)を硬直の間だけ預かる袋。書き手は `tickModuleClockFreeze` だけ。
   */
  clockFreeze?: EnemyClockStash;
}
/**
 * ★**副作用を持たせてはいけない**(v0.25.2625の実バグ)。
 * 呼び出し側は `useRef(createIdolTickState())` の形で使うが、**`useRef` の引数は毎レンダー評価される**
 * (refが初回の値を保持するだけで、式そのものは毎回走る)。ここに `clearIdolPlayback()` を仕込んだところ、
 * パネルが再描画するたびに再生要求が消え、**▶を押しても技が1フレームで止まる**症状になった。
 * 「新ランで再生状態も消す」のは**リセット地点(useGameLoop)で明示的に呼ぶ**こと。
 */
export const createIdolTickState = (): IdolTickState => ({
  seq: [], step: 0, strafeDir: 1, wavePending: false,
  farSince: 0, meleeSince: 0, angleSince: 0, lastAngle: 0, homing: [],
  shotSlot: null, shotWavesLeft: 0, shotNextAt: 0, shotAngle: 0, shotWaveIdx: 0,
  lastPx: 0, lastPy: 0, playerVx: 0, playerVy: 0,
  leapFarMs: 0, leapReadyAt: 0,
  pounceReadyAt: 0, leapKind: 'orb',
  pounceSinceAt: undefined, pounceWasLast: false,
});

// ============================================================================================
// ボスメーカーの「個別再生」(BOSS_MAKER.md・社長要望v0.25.2625)
// > 停止中は技、動きごとに再生ボタンで個々に再生できる様にしたい
//
// 押した技を**即座に開始**する。CD・距離帯・ストリングの抽選は**全部バイパス**する
// (「いま見たい技を見る」ための道具なので、条件が揃うまで待たせない)。
//
// 置き場所: パネル(React)は `IdolTickState` の実体を持てない(useGameLoopのrefの中)ので、
// **モジュール変数の要求箱**を経由する。tickが毎フレーム先頭で1回だけ引き取る。
// 掟: 強制発動の前に**進行中のストリング・第二波の予約・懲罰シグナルを必ずリセット**する
// (中途半端な状態が残ると以後の挙動が「たまに変」になり、原因究明が地獄になる)。
// ============================================================================================
interface IdolPlayRequest { move?: IdolMove; verb?: NeutralVerb | null; leap?: 'orb' | 'pounce'; solo: boolean; loop: boolean }
let pendingPlay: IdolPlayRequest | null = null;
/** 単独再生の実行中(=停止中でも tick を進めてよい)。硬直明けに false へ戻る。 */
let soloActive = false;
/** 維持中の移動語彙(null=通常の中立判断)。技の抽選は止める=その動きだけを見るため。 */
let verbHold: NeutralVerb | null = null;
/** ループ再生中の技(null=1回で止まる)。 */
let loopMove: IdolMove | null = null;
/** 単独再生で**台本ごと**見せる(飛び込み→拳→…の▶)。true の間は1段で止めずに台本の終わりまで進める。 */
let soloSeqPlay = false;

/** 技を1つだけ再生する。solo=停止中でもこの技が終わるまで進めて、終わったらまた止まる。 */
export const requestIdolMovePlay = (move: IdolMove, opts?: { solo?: boolean; loop?: boolean }): void => {
  // ループ中の技をもう一度押したら**停止**(移動語彙の▶と同じトグルの作法)。
  // ループのON/OFFトグルは「次に押す再生」に効くだけなので、走っているループを止める手段がここに要る。
  if (loopMove === move) { pendingPlay = { verb: null, solo: false, loop: false }; return; }
  pendingPlay = { move, solo: opts?.solo ?? false, loop: opts?.loop ?? false };
};
/**
 * 大ジャンプを1回だけ再生する(距離・クールダウンを無視・ループ無し)。
 * kind='orb'(既定)=大ジャンプ→即・追尾弾 / 'pounce'=体力半分からの飛び込み→拳→…の台本を頭から(体力の条件も無視)。
 */
export const requestIdolLeapPlay = (opts?: { solo?: boolean; kind?: 'orb' | 'pounce' }): void => {
  pendingPlay = { leap: opts?.kind ?? 'orb', solo: opts?.solo ?? false, loop: false };
};
/** 移動語彙を維持する(同じものを再度指定 or null で解除)。終わりが無いので押し続ける形。 */
export const requestIdolVerbPlay = (verb: NeutralVerb | null): void => {
  pendingPlay = { verb: verbHold === verb ? null : verb, solo: false, loop: false };
};
/** 停止中でも tick を回す必要があるか(useGameLoop のポーズ判定が読む)。 */
export const idolPlaybackActive = (): boolean => soloActive || verbHold !== null || pendingPlay !== null;
/** 画面表示用(どの語彙を維持中か・どの技をループ中か)。 */
export const getIdolPlayback = (): { verb: NeutralVerb | null; loop: IdolMove | null } => ({ verb: verbHold, loop: loopMove });
export const clearIdolPlayback = (): void => { pendingPlay = null; soloActive = false; verbHold = null; loopMove = null; soloSeqPlay = false; };

const ORB_ID_PREFIX = 'proj-idolorb-';
const SHOT_ID_PREFIX = 'proj-idolshot-';
/** aimMode=1(予告開始で固定)のロック線の長さ(px)。判定は弾が持つので**描画の都合だけ**の値。 */
const SHOT_LOCK_VIS_RANGE = 900;
// **技の一覧から機械的に組む**(v0.25.2638)。手書きの配列は射撃枠を足した時に必ず取りこぼす
// ——予告中にカウンターが通らない/硬直の青白tintが出ない、という形で静かに壊れる。
const WINDUP_STATES = IDOL_MOVES_ALL.map(m => `idol-${m}-windup`);
const RECOVER_STATES = IDOL_MOVES_ALL.map(m => `idol-${m}-recover`);
export const IDOL_WINDUP_STATES: readonly string[] = WINDUP_STATES;
export const IDOL_RECOVER_STATES: readonly string[] = RECOVER_STATES;
/** 休符(REST)の州。W6と同じ「完全静止+青白tint+次技抽選なし」だが、**カウンターは通る**。 */
export const IDOL_REST_STATE = 'idol-rest';
/** 連射中(斉射と斉射の間)。予告は終わっているので**カウンターは通らない**(snipeのactiveと同じ扱い)。 */
const FIRE_SUFFIX = '-fire';
/**
 * 射撃部品の連射州の一覧。**外へ公開する**——予告台帳(ghostTelegraph)の網羅テストは
 * ソースの文字列リテラルを走査するが、ここは関数で州名を組んでいるので走査では見えない。
 * 「実装が持っている州の正本」をエクスポートして、台帳側がそれと突き合わせる形にする。
 */
export const IDOL_FIRE_STATES: readonly string[] =
  IDOL_MOVES_ALL.filter(isIdolShot).map(m => `idol-${m}${FIRE_SUFFIX}`);
/** 大ジャンプの州(社長指示2026-10-20)。州名は idolScript の定数=予告台帳の網羅テストが走査で拾えないので、ここを正本として渡す。 */
export const IDOL_LEAP_STATES: readonly string[] = [IDOL_LEAP_CROUCH_STATE, IDOL_LEAP_AIR_STATE];

type BossStateName = NonNullable<Enemy['bossState']>;
const windupState = (m: IdolMove): BossStateName => `idol-${m}-windup` as BossStateName;
const recoverState = (m: IdolMove): BossStateName => `idol-${m}-recover` as BossStateName;
const fireState = (m: IdolShotSlot): BossStateName => `idol-${m}${FIRE_SUFFIX}` as BossStateName;
/** 状態名から技名を取り出す(`idol-s3-windup` → `s3`)。 */
const moveOfState = (st: string, suffix: string): IdolMove =>
  st.slice('idol-'.length, st.length - suffix.length) as IdolMove;

/**
 * 実際に制御すべきアイドル1体を選ぶ(純関数)。v0.25.2614・社長報告「ボスモードだからかな？アイドル動かない」。
 *
 * 事故: ラボ資料のステージでは `resetGame` が**固定・休眠のアイドル**を最奥に置く。そこへ `?idolnow=1`
 * が**2体目**をプレイヤーの近くへ強制召喚するので、盤面にアイドルが2体並ぶ。コントローラは
 * `enemies.find(e => e.type === 'idol')` で**配列の先頭1体しか見ていなかった**ため、先に置かれた
 * 遠くの休眠個体が拾われ、起床判定に落ちて `runIdolTick` が一度も呼ばれない
 * ⇒ **プレイヤーの隣にいる2体目が誰にも動かされず、完全に静止する。**
 *
 * 対策は2段構え(どちらか片方でも症状は消えるが、両方やって再発の芽を摘む):
 *  1. 強制召喚の側で**既存のアイドルを消してから**出す(=盤面のアイドルは常に1体・呼び出し側)。
 *  2. ここで**起きている個体を優先**して選ぶ(万一2体並んでも、動く方が確実に制御される)。
 */
export const pickActiveIdol = (enemies: readonly Enemy[]): Enemy | undefined => {
  let dormantOne: Enemy | undefined;
  for (const e of enemies) {
    if (e.type !== 'idol') continue;
    if (!e.dormant) return e;          // 起きている個体が最優先
    dormantOne ??= e;                   // 休眠しかいなければ先頭の1体(=従来どおり起床判定に回す)
  }
  return dormantOne;
};

export const runIdolTick = (
  idol: Enemy,
  s: IdolTickState,
  newGameTime: number,
  deltaTime: number,
  moveSpeedMult: number,
  sfx: IdolSfx,
  _counterEnabled: boolean, // ★カウンター憲法(v0.25.3947)で面成立が消えたため未使用(呼び出し側の形は変えない)
  onPlayerDeath: (x: number, y: number) => void,
): void => {
  const store = useGameStore.getState();
  const player = store.player;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const icx = idol.x + idol.width / 2, icy = idol.y + idol.height / 2;
  const dt = deltaTime * moveSpeedMult;
  const dist = Math.hypot(pcx - icx, pcy - icy);
  const zone = idolZone(dist);
  const patch: Partial<Enemy> = {};

  // ---- 起床(社長裁定v0.25.2613): 距離200px+視線 に加えて**被弾でも起きる** ----------------------
  // 「探しに行った人だけが会う」意図(§6.28-20)は壊れない: 撃てている=既に見つけているため。
  // 感知範囲(aggroRange=200)は据え置き。起床の距離/視線判定は呼び出し側が持つ(壁クエリが要るため)。
  if (idol.dormant) {
    if (idol.lastHit !== undefined && idol.lastHit > 0) {
      useGameStore.setState(st => ({
        enemies: st.enemies.map(e => e.id === idol.id
          ? { ...e, dormant: false, bossState: 'chase', bossNextActionAt: newGameTime + 400 } : e),
      }));
    }
    return;
  }

  // 登場(眠りから覚めた最初のフレーム)で笑う=1体につき1回。
  if (s.laughedIdolId !== idol.id) {
    s.laughedIdolId = idol.id; s.lastLaughAt = newGameTime; s.movesSinceLaugh = 0;
    sfx.laugh?.();
  }

  // v0.25.2624(社長報告「反撃してワープするとかならず消える」)の**保険**。
  // 本体の修正は useGameLoop 側(アイドルを汎用ボスのカウンターワープから除外)だが、
  // 汎用側が alpha を 0 にする経路は他にも増えうる。**専用コントローラで動く以上、
  // 自分の見た目を1へ戻す責務は自分にある**ので、消えたままにならないようここでも戻す。
  // (描画は container.alpha に使われる値。ゲーム判定には一切影響しない。)
  if ((idol.reaperWarpAlpha ?? 1) < 1) patch.reaperWarpAlpha = 1;

  const hpFrac = idol.maxHealth > 0 ? idol.health / idol.maxHealth : 1;
  const phase = idolPhaseForHealth(hpFrac);
  if (phaseJustChanged(idol.bossPhase, phase)) patch.bossPhaseFlashUntil = newGameTime + 1200;
  patch.bossPhase = phase;
  const st = idol.bossState ?? 'chase';
  /**
   * ★紫の完全気絶(ポスチャーブレイク)中か。**攻撃も移動も完全停止**する(社長指示v0.25.2892)。
   *
   * 他のボスは全員これを見ているのに、アイドルだけ抜けていた(v0.25.2613で状態機械を
   * useGameLoop からこのファイルへ移設した時に落ちた)。結果、**リティクルは紫になるのに
   * 弾を撃ち続ける**状態だった。出どころを揃える:
   *   ・裏ボス4体 = useGameLoop の `frozen`(bossFullStun 込み)で状態機械ごとスキップ
   *   ・天使6体   = angelBossTick の各tick先頭で `chase` へ戻す
   *   ・アイドル  = ここ(同じ形)
   * `bossFullStunUntil` は gameStore の紫発火が `stunUntil` と同時に打つ単一の出どころ。
   */
  const fullStun = idol.bossFullStunUntil !== undefined && newGameTime < idol.bossFullStunUntil;
  /**
   * トラップ拘束(rootUntil)中か。angelBossTick.ts(社長裁定v0.25.1690「トラップ中は他のボスと
   * 揃えて停止」・v0.25.1688の移動半減から改訂)と同じ掟: **攻撃の実行中(chase以外)は完走させ、
   * chase(移動/次攻撃の起点)だけを凍結する**——tickを丸ごと止めると時計だけ先へ進み、
   * root明けにツイーンが瞬間完了=テレポートに見えるため。他のボスは全員これを見ているのに、
   * アイドルだけ抜けていた(fullStunと同じ経緯・v0.25.2895)。
   */
  // ★格闘の食らいの固まり(research/BRAWLER.md §11-1・社長指示2026-11-08「ボスも、雑魚と共通の止まりにしよう」)も拘束と同じ止め方
  //   (chase の間だけ凍結・技の最中は完走=brawlerHeldNow は技の最中に偽)。
  const rooted = idol.rootUntil !== undefined && newGameTime < idol.rootUntil;
  //   ★格闘の固まりは追いかけに加えて休符・技の後の硬直でも止める(社長指示2026-11-09「技を出し終えた隙に殴って固める」)。
  //   止めている間は状態機械を回さない(休符・硬直の期限は enemyClocks が据え置く=明けたら続きから)。
  const brHeld = brawlerStopOnlyNow(idol, newGameTime, Date.now()); // 格闘の浮き(§12-1)も同じ(社長承認2026-11-09)
  /**
   * ★PACING_PUZZLE.md §16-H(社長指示2026-09-19「硬直中はタイマーがゼロのままストップ」)。
   * `Enemy` のフィールドは `updateEnemies` の前処理(`tickEnemyClockFreeze`)が見るが、
   * **このコントローラのモジュール状態(`shotNextAt`)には台帳が届かない**ので、ここで1本預ける。
   * 述語は全敵共通の `isEnemyFrozenForClocks`(ノックバックは含めない=H-4 (f))。
   */
  tickModuleClockFreeze(
    s,
    [
      { key: 'shotNextAt', kind: 'deadline', base: 'game', get: () => s.shotNextAt, set: v => { s.shotNextAt = v; } },
      { key: 'leapReadyAt', kind: 'deadline', base: 'game', get: () => s.leapReadyAt, set: v => { s.leapReadyAt = v; } },
      { key: 'pounceReadyAt', kind: 'deadline', base: 'game', get: () => s.pounceReadyAt, set: v => { s.pounceReadyAt = v; } },
      { key: 'pounceSinceAt', kind: 'start', base: 'game', get: () => s.pounceSinceAt, set: v => { s.pounceSinceAt = v; } },
    ],
    isEnemyFrozenForClocks(idol, newGameTime, Date.now()), newGameTime, Date.now(),
  );
  const fresh = (): Enemy => useGameStore.getState().enemies.find(e => e.id === idol.id) ?? idol;
  const hateAim = () => resolveBossHateAim(idol, { x: pcx, y: pcy }, useGameStore.getState().summons, newGameTime);
  const lockedHateAim = (side: HateSide = patch.hateTarget ?? idol.hateTarget ?? 'player') =>
    resolveBossLockedHateAim({ ...idol, hateTarget: side }, { x: pcx, y: pcy }, useGameStore.getState().summons);

  // ---- プレイヤーの速度(偏差撃ち aimMode=2 のため・v0.25.2638) --------------------------------
  // store はプレイヤー速度を持たないので、**前フレームとの差**から出す。dt=0のフレームでは更新しない
  // (0除算で速度が爆発し、偏差が画面外を狙う)。
  if (deltaTime > 0.0001) {
    s.playerVx = (pcx - s.lastPx) / deltaTime;
    s.playerVy = (pcy - s.lastPy) / deltaTime;
  }
  s.lastPx = pcx; s.lastPy = pcy;

  // ---- 誘導弾の旋回(毎フレーム・上限3発=負荷1/10) ---------------------------------------------
  // 速度155 > プレイヤー104.4 なので走っても振り切れない。**旋回速度1.5rad/sは有限**なので、
  // 密着して小さく回れば内側に入って外せる=「近づくほど安全」の主題そのもの(詰めた側の報酬)。
  // v0.25.2638: 射撃部品の誘導弾も同じ経路へ乗せる。旋回速度は**技ごと**に引く。
  if (s.homing.length > 0) {
    const live = new Set(useGameStore.getState().projectiles.map(p => p.id));
    s.homing = s.homing.filter(h => live.has(h.id));
    if (s.homing.length > 0) {
      const rate = new Map<string, { turn: number; side: HateSide }>();
      for (const h of s.homing) {
        rate.set(h.id, {
          turn: isIdolShot(h.move)
            ? (idolShot(h.move).homingDeg * Math.PI) / 180
            : IDOL_TUNING.shape.orbTurnRate,
          side: h.side,
        });
      }
      useGameStore.setState(state => ({
        projectiles: state.projectiles.map(p => {
          const homing = rate.get(p.id);
          if (homing === undefined) return p;
          const target = lockedHateAim(homing.side);
          const cur = Math.atan2(p.direction.y, p.direction.x);
          const want = Math.atan2(target.y - (p.y + p.height / 2), target.x - (p.x + p.width / 2));
          let d = want - cur;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          const step = Math.max(-homing.turn * dt, Math.min(homing.turn * dt, d));
          const a = cur + step;
          return { ...p, direction: { x: Math.cos(a), y: Math.sin(a) } };
        }),
      }));
    }
  }

  // ★カウンター憲法(社長裁定2026-08-26「攻撃判定と窓が重なった時だけがカウンター成立」・v0.25.3947):
  // 偶像の面成立(全windup/全recover/**待機idol-rest**)を丸ごと除去した——どれも攻撃判定ゼロの成立
  // だった(W7の横展開は本憲法が上書き)。偶像への対処=拳のストリングは hitCapsule 爆風パリィ
  // (判定の瞬間)・弾は反射・全技回避可、が従来どおり残る。守護霊のカウンター請求も同基準で消える。
  const countered = false;

  // 社長指示v0.25.3439: 銃技(aim/fan/snipe/orb/射撃部品)の起点=立ち絵で銃がある高さの、狙う側の
  // 絵の端(idolGunMuzzle・idolScript)。発射・ロック2点・予告線・武器絵が全て同じ純関数を読む。
  const gunMuzzleFor = (aimX: number): { x: number; y: number } =>
    idolGunMuzzle(icx, idol.y + idol.height, aimX - icx);

  // ---- 技の開始(ストリングの1段を出す) --------------------------------------------------------
  /** 技の時にたまに笑う(3つ目の技ごと・前の笑いから9秒以上)。大ジャンプは跳ぶ瞬間に数える。 */
  const countMoveAndMaybeLaugh = (): void => {
    s.movesSinceLaugh = (s.movesSinceLaugh ?? 0) + 1;
    if (s.movesSinceLaugh >= IDOL_LAUGH_EVERY_MOVES && newGameTime - (s.lastLaughAt ?? -1e9) >= IDOL_LAUGH_MIN_GAP_MS) {
      s.movesSinceLaugh = 0; s.lastLaughAt = newGameTime;
      sfx.laugh?.();
    }
  };
  /**
   * quiet=大ジャンプの着地直後の追尾弾。予兆SEと笑いの数えは**しゃがみ/踏み切りで1回だけ**済ませてあるので、
   * ここでは鳴らさず数えない(1回の跳びにつき1回・品質監査C1)。
   */
  const beginMove = (m: IdolMove, windupMs?: number, quiet = false): void => {
    if (!quiet) { sfx.alert(); countMoveAndMaybeLaugh(); }
    s.wavePending = idolWaveActive(m, phase);
    patch.bossState = windupState(m);
    // windupMs=大ジャンプの着地直後の追尾弾(溜めが短い)。描画は溜めの頭(bossWindupStartAt)〜明け(bossStateUntil)で
    // 予告の進みを出す=溜めの長さが技ごとに違っても「出る=溜め開始 / 消え切る=発射」がずれない。
    patch.bossStateUntil = newGameTime + (windupMs ?? idolMoveTiming(m).windup);
    patch.bossWindupStartAt = newGameTime;
    if (isIdolShot(m)) {
      const aim = hateAim();
      patch.hateTarget = aim.side;
      // 射撃部品(v0.25.2638)。狙いの決め方が「予告開始で固定」なら**ここで線をロック**する
      // =掟W4(テルを出したら必ずその向きへ撃つ)。描画側は同じ2点を読むので赤い線と一致する。
      const sp = idolShot(m);
      s.shotSlot = m;
      s.shotWaveIdx = 0;
      if (Math.round(sp.aimMode) === 1) {
        // 社長指示v0.25.3439: 起点=銃口(立ち絵の銃の高さ×狙う側の端)。ロックの2点ごと銃口基準にする。
        const mz = gunMuzzleFor(aim.x);
        s.shotAngle = Math.atan2(aim.y - mz.y, aim.x - mz.x);
        patch.aiFromX = mz.x; patch.aiFromY = mz.y;
        patch.aiTargetX = mz.x + Math.cos(s.shotAngle) * SHOT_LOCK_VIS_RANGE;
        patch.aiTargetY = mz.y + Math.sin(s.shotAngle) * SHOT_LOCK_VIS_RANGE;
      }
    } else if (m === 'snipe') {
      // 掟W4: 溜め開始で線をロック(テルを出したら必ず撃つ)。図形=判定=描画が同じ2点を読む。
      // 社長指示v0.25.3439: 起点=銃口。
      const aim = hateAim();
      const mz = gunMuzzleFor(aim.x);
      const dl = Math.hypot(aim.x - mz.x, aim.y - mz.y) || 1;
      patch.aiFromX = mz.x; patch.aiFromY = mz.y;
      patch.aiTargetX = mz.x + ((aim.x - mz.x) / dl) * IDOL_TUNING.shape.snipeRange;
      patch.aiTargetY = mz.y + ((aim.y - mz.y) / dl) * IDOL_TUNING.shape.snipeRange;
      patch.hateTarget = aim.side;
    } else if (m === 'aim' || m === 'fan' || m === 'orb' || m === 'punch') {
      // ★v0.25.3978(社長報告「アイドルの拳の当たり判定が予告通りではなさそう」): この4技は実行時に
      // **ヘイト対象**(守護霊も含む)へ撃つのに、赤い予告だけがプレイヤー向きに描かれていた=
      // 「赤いのに当たらない/赤くないのに当たる」。狙い(ヘイト対象の点)を aiTarget へ書き、
      // 描画は**この2値を読むだけ**にする(判定はstore側・pixiは読むだけの掟)。溜め中は下の各
      // windup分岐が毎フレーム追従更新する=最終フレームの値が実行時の hateAim() と一致する。
      const aim = hateAim();
      patch.aiTargetX = aim.x; patch.aiTargetY = aim.y;
      patch.hateTarget = aim.side;
    } else if (m === 'roll' || m === 'nade') {
      // nade(v0.25.3444・社長指示「バックロールしながら手榴弾を投げる」)もrollと同じ後方ロックを取る
      // (距離=shape.rollDist・同じ動作は同じ数字)。投擲は溜め明け(idol-nade開始の瞬間)に行う。
      const aim = hateAim();
      const dl = Math.hypot(icx - aim.x, icy - aim.y) || 1;
      patch.aiFromX = icx; patch.aiFromY = icy;
      patch.aiTargetX = icx + ((icx - aim.x) / dl) * IDOL_TUNING.shape.rollDist;
      patch.aiTargetY = icy + ((icy - aim.y) / dl) * IDOL_TUNING.shape.rollDist;
      patch.hateTarget = aim.side;
    }
  };

  /** 段が1つ終わった: 第二波→次の段→休符 の順で決める。 */
  const afterMove = (m: IdolMove): void => {
    if (s.wavePending) {
      // ★Phase2の第二波(ER §2-15 約束の王ラダーンP2): 同じ技をもう一度、短い予告で。
      // **同じ予告図形/同じ判定を再利用する**ので「赤いのに当たらない/赤くないのに当たる」が起きない。
      s.wavePending = false;
      sfx.alert();
      patch.bossState = windupState(m);
      patch.bossStateUntil = newGameTime + IDOL_TUNING.waveDelayMs;
      patch.bossWindupStartAt = newGameTime;
      return;
    }
    // ボスメーカーの単独再生: この技だけを見せる約束なので、ストリングへは続けない。
    if (soloActive) {
      if (loopMove !== null) { beginMove(loopMove); return; } // ループ再生(同じ技を繰り返す)
      // 台本ごとの再生(飛び込みの▶): 台本の終わりまで進める。
      if (soloSeqPlay && s.step < s.seq.length) { beginMove(s.seq[s.step++]); return; }
      soloActive = false; soloSeqPlay = false;
      s.seq = []; s.step = 0;
      patch.bossState = 'chase';
      patch.bossNextActionAt = newGameTime + IDOL_TUNING.neutral.minMs;
      return;
    }
    if (s.step < s.seq.length) {
      // ★段の切れ目への割り込み(設計チャット判断2026-10-20「離れた瞬間に来る方が面白い」): 次の段へ移る所で
      // 超遠0.8秒・クールダウン明けなら跳ぶ(残りの段は捨てる)。技の最中(溜め・発射・硬直)には割り込まない。
      if (leapGo()) { beginLeap(); return; }
      beginMove(s.seq[s.step++]); return;
    }
    // ストリング終端=休符(必ず入る)。
    s.seq = []; s.step = 0;
    patch.bossState = IDOL_REST_STATE;
    // ★社長裁定2026-08-27「アイドル1.2秒。×2は削除」: インターバルは間合い調整の時間=**移動しながら**
    // (下のIDOL_REST_STATEブロックが中立と同じ語彙で動く)。クリのCD倍率(既存仕様v2422)は据え置き。
    // 過去の裁定(事実): v3952=+600 / v3954=×2 / 旧休符1.7秒=完全静止。本裁定が上書き。
    patch.bossStateUntil = newGameTime + IDOL_NEUTRAL_RULED_MS * bossCritCdMult(fresh(), newGameTime) * bossLowHpCdMult(fresh()); // 体力半分未満は×0.7(2026-11-30)
  };

  const toRecover = (m: IdolMove): void => {
    patch.bossState = recoverState(m);
    patch.bossStateUntil = newGameTime + idolMoveTiming(m).recover;
  };

  /**
   * 弾を1発撃つ。**弾の性能は技ごと**(社長指示v0.25.2628「弾速度とか個別にしないと」)。
   * `createEnemyProjectile` は size から x/y を逆算する(中心合わせ)ので、**生成時に渡す**
   * ——生成後に上書きすると位置がズレる。
   */
  const fire = (move: 'aim' | 'fan', tx: number, ty: number, ox?: number, oy?: number): void =>
    useGameStore.getState().addProjectile(
      // ox/oy=銃口(社長指示v0.25.3439)。スリィエルの環と同じoriginオーバーライドを使う。
      createEnemyProjectile(idol, player, tx, ty, ox, oy, IDOL_TUNING.bullet[move]),
    );

  /**
   * 射撃部品の狙う向き(rad)。**3つの決め方**(`aimMode`):
   *  - 0 追従: 撃つ瞬間の固定ヘイト対象へ(技の途中で対象側は切り替えない)
   *  - 1 固定: 予告の開始でロック済み(`s.shotAngle`)=**歩いて避けられる**
   *  - 2 偏差: 固定ヘイト対象の移動先を読む。弾の到達時間ぶんだけ先へ置く=**まっすぐ走り続けると当たる**
   *
   * ★2は「読めなさ」ではなく「読み合い」を作るための物(社長方針: MAXは密度で作る)。
   * 止まる/曲がるで外れる=プレイヤー側に必ず答えがある。
   */
  const shotAimAngle = (sp: IdolShotSpec, mzx: number, mzy: number): number => {
    const mode = Math.round(sp.aimMode);
    if (mode === 1) return s.shotAngle;
    const aim = lockedHateAim();
    if (mode !== 2) return Math.atan2(aim.y - mzy, aim.x - mzx);
    const spd = Math.max(1, sp.speed);
    let tx = aim.x, ty = aim.y;
    const ghost = aim.side === 'ghost'
      ? useGameStore.getState().summons.find(su => su.kind === 'ghost-ally' && su.ghostBossId === idol.id)
      : undefined;
    // 相手は3択(research/ESCORT_TARGETED.md §5): プレイヤー=前フレームとの差の速度 / 守護霊=その速度 / 進軍NPC=軍人の速度(escort.vx/vy)。
    // 英雄の犬(research/HERO_DOG.md): 犬の速度で偏差撃ち。
    const dogU = aim.side === 'dog' ? useGameStore.getState().summons.find(su => su.kind === 'hero-dog' && su.expiresAt === undefined) : undefined;
    // 英雄(research/MUTANT_HERO.md §3-2): 英雄の速度で偏差撃ち。
    const targetVx = aim.side === 'ghost' ? (ghost?.vx ?? 0) : dogU ? (dogU.vx ?? 0) : aim.hero ? aim.hero.vx : aim.escort ? aim.escort.vx : s.playerVx;
    const targetVy = aim.side === 'ghost' ? (ghost?.vy ?? 0) : dogU ? (dogU.vy ?? 0) : aim.hero ? aim.hero.vy : aim.escort ? aim.escort.vy : s.playerVy;
    // 到達時間→予測位置→到達時間、の2回で十分収束する(弾速がプレイヤー速度より十分速いため)。
    // 距離・角度とも銃口(mzx/mzy)基準(社長指示v0.25.3439)。
    for (let i = 0; i < 2; i++) {
      const t = Math.hypot(tx - mzx, ty - mzy) / spd;
      tx = aim.x + targetVx * t;
      ty = aim.y + targetVy * t;
    }
    return Math.atan2(ty - mzy, tx - mzx);
  };

  /**
   * 射撃部品の1斉射。`count` 本を `spreadDeg` ずつ開いて撃つ。誘導があれば旋回リストへ登録する。
   * `createEnemyProjectile` は size から x/y を逆算するので**生成時にプロファイルを渡す**
   * (生成後に上書きすると弾の位置がズレる=BOSS_MAKER.md §2-4)。
   */
  const fireShotVolley = (slot: IdolShotSlot, waveIdx: number): void => {
    const sp = idolShot(slot);
    const n = Math.max(1, Math.round(sp.count));
    // 起点=銃口(社長指示v0.25.3439)。固定(aimMode=1)は溜め開始でロックした2点の始点(=その時の銃口)を
    // そのまま使う=予告の赤い線と発射点が厳密一致。追従/偏差は今の狙い側の銃口を毎斉射取り直す。
    const mz = Math.round(sp.aimMode) === 1 && idol.aiFromX !== undefined && idol.aiFromY !== undefined
      ? { x: idol.aiFromX, y: idol.aiFromY }
      : gunMuzzleFor(lockedHateAim().x);
    const base = shotAimAngle(sp, mz.x, mz.y) + (waveIdx * sp.waveTurnDeg * Math.PI) / 180;
    const spread = (sp.spreadDeg * Math.PI) / 180;
    const half = (n - 1) / 2;
    const profile = { speed: sp.speed, damage: sp.damage, size: sp.size };
    const homing = sp.homingDeg > 0;
    for (let k = 0; k < n; k++) {
      const a = base + (k - half) * spread;
      const p = createEnemyProjectile(
        idol, player, mz.x + Math.cos(a) * 100, mz.y + Math.sin(a) * 100, mz.x, mz.y, profile,
      );
      if (homing) {
        p.id = `${SHOT_ID_PREFIX}${idol.id}-${slot}-${newGameTime}-${waveIdx}-${k}`;
        s.homing.push({ id: p.id, move: slot, side: patch.hateTarget ?? idol.hateTarget ?? 'player' });
      }
      useGameStore.getState().addProjectile(p);
    }
  };

  /** 射撃の予告が終わった: 1斉射目を撃ち、連射があれば連射州へ、無ければ硬直へ。 */
  const startShotFire = (slot: IdolShotSlot): void => {
    const sp = idolShot(slot);
    s.shotSlot = slot;
    s.shotWaveIdx = 0;
    fireShotVolley(slot, 0);
    const waves = Math.max(1, Math.round(sp.waves));
    if (waves <= 1) { toRecover(slot); return; }
    s.shotWavesLeft = waves - 1;
    s.shotNextAt = newGameTime + Math.max(0, sp.intervalMs);
    patch.bossState = fireState(slot);
    patch.bossStateUntil = newGameTime + idolShotFireMs(sp);
  };

  /**
   * 帯(カプセル)の当たり判定を1件積む。**ダメージは技ごと**(社長報告v0.25.2629)。
   * 旧は `idol.damage`(=接触ダメージの流用)で、技ごとに変えられなかった。
   */
  const hitCapsule = (
    fx: number, fy: number, tx: number, ty: number, halfW: number, damage: number,
    // v0.25.2653: **押し出しも技ごと**(社長要望「押しやる殴り」)。距離(px)で受けて初速へ直す。
    knockback?: { distPx: number; ms: number },
  ): void => {
    useGameStore.setState(state => ({
      pumpkinBlasts: [...state.pumpkinBlasts, {
        x: (fx + tx) / 2, y: (fy + ty) / 2, radius: halfW, damage, enemyId: idol.id,
        retaliate: true, // 被弾反撃の対象(偶像の殴りはこの部品だけが積む)
        capsule: { fx, fy, tx, ty, halfWidth: halfW },
        origin: { x: icx, y: icy }, // research/SHIELD_BLOCK.md §1-1: 帯の起点=作った瞬間の偶像の中心(盾の影の判定源)
        ...(knockback ? { kbSpeed: knockbackSpeedFor(knockback.distPx, knockback.ms), kbMs: knockback.ms } : {}),
      }],
    }));
  };

  // ---- 大ジャンプ(社長指示2026-10-20「アイドルから大きく離れると、大ジャンプして少し手前に移動してきて
  // すぐ様、誘導弾を打つ台本追加」) ------------------------------------------------------------------
  // しゃがむ(その場) → 空中(地面の座標が着地点へ慣性つきで移る・高さは絵だけ=idolLeapLiftPx) → 着地の瞬間に
  // 追尾弾の溜め(短い)。**着地にダメージは無い**=赤い予告も出さない。空中も無敵にしない(弾は当たる)。
  const playCtx = (): PlayableAreaCtx => {
    const st0 = useGameStore.getState();
    return {
      farBackdrop: st0.farBackdrop,
      labTheme: st0.stageTheme === 'lab' && !st0.indoorMode,
      corridorMode: st0.corridorMode,
      m0AdvanceLimitX: st0.m0AdvanceLimitX, m0LeftLimitX: st0.m0LeftLimitX,
      corridorRunInActive: st0.corridorRunInActive,
    };
  };
  /**
   * kind='orb'=超遠からの大ジャンプ→追尾弾(台本への割り込み) / 'pounce'=体力半分からの飛び込み台本の1段目
   * (呼ぶ前に s.seq へ続きの段=拳…を積んでおく。着地でその続きを出す)。CDは別々に持ち、跳んだ直後は
   * もう一方も `pounce.crossLockMs` だけ出さない(続けて2回跳ばない)。
   */
  const beginLeap = (kind: 'orb' | 'pounce' = 'orb'): void => {
    s.leapFarMs = 0;
    s.leapKind = kind;
    if (kind === 'pounce') s.pounceSinceAt = newGameTime;
    const P = IDOL_TUNING.pounce;
    if (kind === 'orb') {
      s.leapReadyAt = newGameTime + IDOL_TUNING.leap.cooldownMs * bossLowHpCdMult(fresh()); // 体力半分未満は×0.7(2026-11-30)
      s.pounceReadyAt = Math.max(s.pounceReadyAt, newGameTime + P.crossLockMs);
      // 台本への割り込み: 進行中の段・第二波・懲罰シグナルを持ち越さない(終わったら休符→通常の流れ)。
      s.seq = []; s.step = 0;
    } else {
      s.pounceReadyAt = newGameTime + P.cooldownMs * bossLowHpCdMult(fresh()); // 体力半分未満は×0.7(2026-11-30)
      s.leapReadyAt = Math.max(s.leapReadyAt, newGameTime + P.crossLockMs);
    }
    s.wavePending = false;
    s.farSince = 0; s.meleeSince = 0;
    patch.bossState = IDOL_LEAP_CROUCH_STATE;
    patch.bossStateUntil = newGameTime + IDOL_TUNING.leap.crouchMs;
    patch.bossWindupStartAt = newGameTime;
    // しゃがみの頭で予兆SE(クリエイティブ監査#3: 姿も音も無いと超遠からは何も読めない)。1回の跳びにつきここだけ。
    sfx.alert();
  };
  /**
   * 飛び込みの着地点: 目の前(拳の帯の内側)・重ならない・行ける帯の中(壁よけ→帯のクランプを通した点で確かめる)。
   * 条件を満たす点が無ければ null(=飛び込みはやめる)。
   */
  const pounceLandingFor = (aim: { x: number; y: number }): { x: number; y: number } | null => {
    const st0 = useGameStore.getState();
    const labOut0 = st0.stageTheme === 'lab' && !st0.indoorMode;
    return idolPounceLanding(icx, icy, aim.x, aim.y, {
      standOffPx: IDOL_TUNING.pounce.standOffPx, reachPx: IDOL_TUNING.shape.punchRange,
      selfW: idol.width, selfH: idol.height, targetW: player.width, targetH: player.height,
      clamp: (cx, cy) => {
        let p0 = { x: cx, y: cy };
        if (labOut0) p0 = nudgeToClearLabSpot(p0.x, p0.y, idol.width, idol.height);
        const c = clampRectToPlayableArea(p0.x - idol.width / 2, p0.y - idol.height / 2, idol.width, idol.height, playCtx());
        return { x: c.x + idol.width / 2, y: c.y + idol.height / 2 };
      },
    });
  };
  /** 通常の台本(飛び込み抜き)を引いて1段目を出す。引けなければ中立へ。 */
  const pickNormalString = (): void => {
    const ready = Object.fromEntries(IDOL_MOVES_ALL.map(m => [m, true])) as Record<IdolMove, boolean>;
    const seq = idolPickString(zone, phase, ready, false);
    if (seq && seq.length > 0) {
      s.seq = seq.filter((m): m is IdolMove => m !== 'leap'); s.step = 0;
      if (s.seq.length > 0) { beginMove(s.seq[s.step++]); return; }
    }
    s.seq = []; s.step = 0;
    patch.bossState = 'chase';
    patch.bossNextActionAt = newGameTime + IDOL_TUNING.neutral.minMs;
  };
  /** 踏み切り: 着地点をこの瞬間の狙いで決める(しゃがんでいる間に相手が動いても、跳ぶ先は跳ぶ瞬間の相手)。 */
  const takeOffLeap = (): void => {
    const L = IDOL_TUNING.leap;
    const aim = hateAim();
    // 壁・プロップの中に降りない(ステージ2の屋外=ゴール・UVバーと同じ nudgeToClearLabSpot)+行ける帯の中へ。
    // 寄せた結果が相手に近すぎたら(minGapPx 未満)、線上で手前距離を足して試し直す(品質監査B3)。
    const st0 = useGameStore.getState();
    const labOut = st0.stageTheme === 'lab' && !st0.indoorMode;
    const settle = (standOff: number): { x: number; y: number } => {
      let p0 = idolLeapLanding(icx, icy, aim.x, aim.y, standOff);
      if (labOut) p0 = nudgeToClearLabSpot(p0.x, p0.y, idol.width, idol.height);
      const c = clampRectToPlayableArea(p0.x - idol.width / 2, p0.y - idol.height / 2, idol.width, idol.height, playCtx());
      return { x: c.x + idol.width / 2, y: c.y + idol.height / 2 };
    };
    let land: { x: number; y: number };
    if (s.leapKind === 'pounce') {
      const pl = pounceLandingFor(aim);
      if (!pl) {
        // しゃがんでいる間に相手が動いて降りられる点が無くなった: 飛び込みはやめて通常の台本を引き直す(B2)。
        s.leapKind = 'orb'; s.seq = []; s.step = 0;
        pickNormalString();
        return;
      }
      land = pl;
    } else {
      land = settle(L.standOffPx);
      for (const extra of [40, 80, 130, 200]) {
        if (Math.hypot(land.x - aim.x, land.y - aim.y) >= L.minGapPx) break;
        land = settle(L.standOffPx + extra);
      }
    }
    patch.aiFromX = icx; patch.aiFromY = icy;
    patch.aiTargetX = land.x; patch.aiTargetY = land.y;
    patch.hateTarget = aim.side;
    patch.bossState = IDOL_LEAP_AIR_STATE;
    patch.bossStateUntil = newGameTime + L.airMs;
    sfx.leap?.();
    countMoveAndMaybeLaugh();
  };
  /** 空中の1フレーム。地面の座標を着地点へ(慣性つき)。着地したら true(位置は着地点ちょうど)。 */
  const stepLeapAir = (): boolean => {
    const fx = idol.aiFromX ?? icx, fy = idol.aiFromY ?? icy;
    const tx = idol.aiTargetX ?? icx, ty = idol.aiTargetY ?? icy;
    const landed = newGameTime >= (idol.bossStateUntil ?? 0);
    const g = landed ? 1 : idolLeapGroundEase(idolLeapAirProgress(idol.bossStateUntil, newGameTime));
    patch.x = (fx + (tx - fx) * g) - idol.width / 2;
    patch.y = (fy + (ty - fy) * g) - idol.height / 2;
    if (landed) {
      // 着地の派手さ(判定なし): 音+揺れ(着地点→自機の向き)。砂埃・地割れは描画(pixiScene の idolLeapWasAir=空中の州から出た瞬間)が着いた点で出す。
      sfx.land?.();
      const sdx = pcx - tx, sdy = pcy - ty, sdl = Math.hypot(sdx, sdy) || 1;
      useGameStore.getState().triggerShake(IDOL_LEAP_LAND_SHAKE_MS, IDOL_LEAP_LAND_SHAKE_MAG, sdx / sdl, sdy / sdl);
    }
    return landed;
  };
  /** 跳んでよいか: ボスメーカーの再生・維持中でなく、アテンション中でなく、生きていて、超遠が続きCDが明けている。
   *  呼ぶのは中立と「段の切れ目」(afterMove・間明けの次段)だけ=技の最中には割り込まない。 */
  const leapGo = (): boolean =>
    verbHold === null && !soloActive && !useGameStore.getState().attention && idol.health > 0
    && idolLeapReady(s.leapFarMs, newGameTime, s.leapReadyAt);

  // 超遠に居続けた時間(相手は技と同じ狙い=ヘイト対象)。**アイドルが何をしていても数える**(超遠を外れたら0)。
  // 跳ぶのは中立からだけ(技の最中・休符=プレイヤーのターンには割り込まない)なので、「技の最中は数えない」に
  // すると、休符(約0.7秒)+中立(1フレームで次の台本を引く)の間に0.8秒へ届かず**一度も跳ばない**(実測)。
  // ⇒ 超遠が0.8秒続いていれば、中立か、台本の次の段へ移る切れ目で跳ぶ。
  if (verbHold === null && !soloActive) {
    const la = hateAim();
    s.leapFarMs = advanceLingerMs(s.leapFarMs, idolLeapFar(Math.hypot(la.x - icx, la.y - icy)), deltaTime * 1000);
  } else {
    s.leapFarMs = 0;
  }

  // ---- 状態機械 -------------------------------------------------------------------------------
  // ---- ボスメーカー: 要求箱の引き取り(毎フレーム先頭で1回) --------------------------------------
  let forcedThisFrame = false;
  if (pendingPlay !== null) {
    const req = pendingPlay;
    pendingPlay = null;
    if (req.verb !== undefined) {
      // 移動語彙の維持/解除。技は出さない=その動きだけを見る。
      verbHold = req.verb;
      soloActive = false; loopMove = null; soloSeqPlay = false;
      s.seq = []; s.step = 0; s.wavePending = false;
      s.farSince = 0; s.meleeSince = 0; s.angleSince = 0;
      patch.bossState = 'chase';
      // 維持中は抽選しない。**解除した時は通常の中立へ必ず戻す**——ここを MAX のままにすると
      // 「再生をやめたのにボスが二度と技を出さない」状態で置き去りになる(実機で踏んだ)。
      patch.bossNextActionAt = verbHold !== null
        ? Number.MAX_SAFE_INTEGER
        : newGameTime + IDOL_TUNING.neutral.minMs;
      forcedThisFrame = true;
    } else if (req.move) {
      // 掟: 中途半端な状態を持ち越さない(ストリング/第二波/懲罰シグナルを全部リセットしてから始める)。
      s.seq = []; s.step = 0; s.wavePending = false;
      s.farSince = 0; s.meleeSince = 0; s.angleSince = 0;
      s.homing = []; s.shotWavesLeft = 0; s.shotSlot = null;
      verbHold = null;
      soloActive = req.solo; soloSeqPlay = false;
      loopMove = req.loop ? req.move : null;
      beginMove(req.move); // CD・距離帯・抽選を全部バイパスして即開始
      forcedThisFrame = true;
    } else if (req.leap) {
      // 大ジャンプの単独再生(距離・クールダウンを無視)。掟どおり持ち越しを全部捨ててから始める。
      s.seq = []; s.step = 0; s.wavePending = false;
      s.farSince = 0; s.meleeSince = 0; s.angleSince = 0;
      s.homing = []; s.shotWavesLeft = 0; s.shotSlot = null;
      verbHold = null; loopMove = null;
      soloActive = req.solo;
      if (req.leap === 'pounce') {
        // 飛び込みの▶: 体力・CD・帯を無視して台本を頭から(続く台本=拳→手榴弾→ロール→狙撃線)。
        s.seq = IDOL_POUNCE_FULL.filter((m): m is IdolMove => m !== 'leap'); s.step = 0;
        soloSeqPlay = req.solo;
        beginLeap('pounce');
      } else {
        soloSeqPlay = false;
        beginLeap();
      }
      forcedThisFrame = true;
    }
  }

  if (fullStun && st === IDOL_LEAP_AIR_STATE) {
    // ★空中で紫: 宙で止めない・地面へ瞬間移動させない(慣性MUST・品質監査A2)。空中の時計は止まらない
    // (enemyClocks.isEnemyFrozenForClocks の例外)ので着地まで飛び切り、着地したら技(追尾弾)は出さずに中立へ
    // =以後は上の紫の分岐が気絶として止める(既存の作法)。
    if (stepLeapAir()) {
      patch.bossState = 'chase';
      patch.bossNextActionAt = newGameTime + IDOL_TUNING.neutral.minMs;
      // 台本へは進まない=飛び込みの続き(拳…)を持ち越さない(B3)。
      s.seq = []; s.step = 0; s.leapKind = 'orb';
    }
    patch.bossMoveCutPending = undefined;
  } else if (fullStun) {
    // ★紫の完全気絶: 状態機械を丸ごとスキップ=技も弾も出ない・座標も書かない(=移動しない)。
    // 解除後はチェイスから再開する。**持ち越しを全部捨てる**のは裏ボスが `bossBurstLeft` を
    // クリアしているのと同じ理由——残しておくと、解除直後に「止まっていた分の連射/次の段」が
    // まとめて暴発する(s.shotNextAt は既に過去になっている)。
    // ★`s.homing`(発射済みの誘導弾の旋回)は消さない。既に飛んでいる弾は他のボスでも飛び続ける
    // =「撃った後の弾」は気絶で消える物ではない。
    patch.bossState = 'chase';
    patch.bossNextActionAt = newGameTime + IDOL_TUNING.neutral.minMs;
    s.seq = []; s.step = 0; s.wavePending = false;
    s.shotWavesLeft = 0; s.shotSlot = null;
    patch.bossMoveCutPending = undefined; // 紫が勝つ(技は既に全部捨てた)
  } else if (idol.bossMoveCutPending && st !== IDOL_LEAP_AIR_STATE) {
    // ★カウンターで「出していた1手だけ」を終わらせる(社長指示2026-10-01・counterCut.ts)。
    // 爆風/帯のパリィ(combatTick)が立てた旗を引き取る。行き先は休符(=間)。休符は中立と同じ
    // 語彙で動く(裁定2026-08-27「アイドルは止まらない」)ので、技の絵は消えて歩き/立ち絵へ戻る。
    // ★ストリングの残り(s.seq/s.step)は捨てない=間が明けたら次の段から出す(v0.25.4592「台本は続ける」)。
    // 段の途中の持ち越し(第二波・射撃部品の残り波)だけ捨てる(残すと間が明けた瞬間に暴発する)。
    patch.bossMoveCutPending = undefined;
    s.wavePending = false;
    s.shotWavesLeft = 0; s.shotSlot = null;
    // しゃがみ(飛び込みの1段目)を切られたら、続き(拳…)は捨てる=跳ばずに拳だけ出す、にしない(B1)。
    if (st === IDOL_LEAP_CROUCH_STATE) { s.seq = []; s.step = 0; s.leapKind = 'orb'; }
    patch.bossState = IDOL_REST_STATE;
    patch.bossStateUntil = newGameTime + COUNTER_CUT_GAP_MS;
  } else if ((rooted && st === 'chase') || brHeld) {
    // トラップ拘束中(chaseのみ凍結): 移動も新規攻撃も出さない。patchには何も積まず、
    // そのまま末尾のクランプ/setStateへ抜ける。fullStunと違い連射持ち越しの暴発経路は無いので
    // (rootは移動と新規攻撃を止めるだけ)、s.seq等のリセットは不要。
  } else if (forcedThisFrame) {
    // ボスメーカーの強制発動フレーム: 上で patch を組み終えているので通常遷移はスキップ。
  } else if (countered) {
    // カウンター成立フレームは遷移をスキップ(counterHitが休符まで設定済み)。
  } else if (st === 'chase' && leapGo()) {
    // === 大ジャンプ: 台本(ストリング)への割り込み。抽選の時刻(bossNextActionAt)を待たない=離れたらすぐ来る ===
    beginLeap();
  } else if (st === IDOL_LEAP_CROUCH_STATE) {
    // しゃがむ(その場で止まる)。明けたら踏み切る。
    if (newGameTime >= (idol.bossStateUntil ?? 0)) takeOffLeap();
  } else if (st === IDOL_LEAP_AIR_STATE) {
    // 空中: カウンターで「技を切る」旗が立っていても空中では受けない(切る技が無い=ただの移動)。
    if (idol.bossMoveCutPending) patch.bossMoveCutPending = undefined;
    // 着地した瞬間に追尾弾の溜め(短い=「すぐ様」)。予告・絵・弾は通常の追尾弾と同じ州・同じ経路。
    if (stepLeapAir()) {
      if (s.leapKind === 'pounce') {
        // 飛び込みの着地: 台本の続き(拳)の溜めをこの瞬間から始める。予兆SE・笑いの数えは踏み切りで済ませてある=quiet。
        s.leapKind = 'orb';
        if (s.step < s.seq.length) {
          beginMove(s.seq[s.step++], undefined, true);
          // 近距離の拳は音でも読ませる(B5)。踏み切りの予兆SEと区別するため通常の7割。
          sfx.alert(IDOL_POUNCE_PUNCH_ALERT_GAIN);
        } else { s.seq = []; s.step = 0; patch.bossState = 'chase'; patch.bossNextActionAt = newGameTime; }
      } else {
        beginMove('orb', IDOL_TUNING.leap.orbWindupMs, true);
      }
    }
  } else if (st === 'chase') {
    // === NEUTRAL: 主戦帯を維持する(監査レポート§2-5の移動語彙4つ) ===
    // ボスメーカーで語彙を維持中はそれを使う(通常は距離から判断)。
    const verb: NeutralVerb = verbHold ?? neutralVerb(dist, IDOL_NEUTRAL_BAND, false);
    // ボスのクリ半減(社長指示v0.25.2422)。裏ボス/天使は移動の入口で掛けているのに、
    // アイドルだけ抜けていた(v0.25.2895)。CD×2(bossCritCdMult)は別経路で既に効いている。
    const spd = idol.speed * IDOL_VERB_SPEED_MULT[verb] * dt * bossSlowMult(idol, newGameTime);
    const ux = dist > 0.001 ? (pcx - icx) / dist : 0, uy = dist > 0.001 ? (pcy - icy) / dist : 0;
    if (verb === 'close') { patch.x = idol.x + ux * spd; patch.y = idol.y + uy * spd; }
    else if (verb === 'retreat') { patch.x = idol.x - ux * spd; patch.y = idol.y - uy * spd; }
    else { patch.x = idol.x + (-uy * s.strafeDir) * spd; patch.y = idol.y + (ux * s.strafeDir) * spd; }

    // 懲罰シグナルの積み上げ(ER原則⑤・§6.38 B0で純関数抽出=advanceLingerMs)。
    const stepMs = deltaTime * 1000;
    s.farSince = advanceLingerMs(s.farSince, dist > IDOL_NEUTRAL_BAND.max, stepMs);
    s.meleeSince = advanceLingerMs(s.meleeSince, zone === 'melee', stepMs);
    const ang = Math.atan2(pcy - icy, pcx - icx);
    let dAng = Math.abs(ang - s.lastAngle);
    while (dAng > Math.PI) dAng = Math.abs(dAng - Math.PI * 2);
    s.angleSince = advanceLingerMs(s.angleSince, dAng <= (IDOL_TUNING.sameAngleDeg * Math.PI) / 180, stepMs);
    s.lastAngle = ang;

    if (verbHold === null && newGameTime >= (idol.bossNextActionAt ?? 0)) {
      const pun = punishTrigger({ farMs: s.farSince, meleeMs: s.meleeSince, sameAngleMs: s.angleSince }, IDOL_PUNISH);
      if (pun.flipStrafe) { s.strafeDir = (s.strafeDir === 1 ? -1 : 1); s.angleSince = 0; }
      if (pun.move) {
        s.farSince = 0; s.meleeSince = 0;
        s.seq = []; s.step = 0;
        s.pounceWasLast = false; // 新技の先振り: 台本の1段目を始める所だけで書く(懲罰は飛び込みではない)
        beginMove(pun.move);
      } else {
        // CDの概念はまだ無い(全技いつでも使える)。**技の一覧から機械的に組む**ので
        // 射撃枠を足しても取りこぼさない。
        const ready = Object.fromEntries(IDOL_MOVES_ALL.map(m => [m, true])) as Record<IdolMove, boolean>;
        // 体力半分からは飛び込み→拳の台本も同じ山で引く(社長指示2026-11-30)。アテンション中は跳ばない(大ジャンプと同じ)。
        const pounceOk = idolPounceEligible(hpFrac, newGameTime, s.pounceReadyAt)
          && !useGameStore.getState().attention && idol.health > 0;
        // ★新技(飛び込み)の先振り(utils/newMovePreRoll.ts): 体力半分までは数えない。18秒出ていなければ必ず。
        const nm = newMoveHistory(s.pounceSinceAt, s.pounceWasLast, hpFrac < IDOL_TUNING.pounce.hpBelow, newGameTime);
        s.pounceSinceAt = nm.sinceAt;
        let seq = idolPickString(zone, phase, ready, pounceOk, Math.random, nm.history);
        // 降りられる目の前が無い(帯の端・壁に挟まれた等)なら、飛び込みはやめて通常の台本を引き直す(B2)。
        if (seq && seq[0] === 'leap' && !pounceLandingFor(hateAim())) seq = idolPickString(zone, phase, ready, false);
        // 新技の先振り: 「直前の台本が飛び込みだったか」は台本を引いて1段目を始めるここ(と懲罰)だけで書く。
        // 続きの段(拳…)・ボスメーカーの再生では書き換えない(書き換えると着地の拳で毎回 false に戻り連発止めが効かない)。
        if (seq && seq[0] === 'leap') {
          s.seq = seq.slice(1).filter((m): m is IdolMove => m !== 'leap'); s.step = 0;
          s.pounceWasLast = true;
          beginLeap('pounce');
        } else if (seq) {
          s.seq = seq.filter((m): m is IdolMove => m !== 'leap'); s.step = 0;
          s.pounceWasLast = false;
          beginMove(s.seq[s.step++]);
        }
      }
    }
  } else if (st === IDOL_REST_STATE) {
    // === REST(インターバル): ★社長裁定2026-08-27「止まるのはおかしい。アイドルなら遠距離に逃げるべき。
    // インターバルは移動系の行動はOK・静止はNG(硬直以外で)」——完全静止をやめ、中立と同じ移動語彙で
    // 主戦帯へ調整する(遠すぎれば詰め・近すぎれば離脱・帯内は横回り=neutralVerbが距離から選ぶ)。
    // 攻撃はしない(次のストリングは休符明けから)=「プレイヤーのターン」の意味は攻撃停止として残る。
    {
      const verb: NeutralVerb = neutralVerb(dist, IDOL_NEUTRAL_BAND, false);
      const spd = idol.speed * IDOL_VERB_SPEED_MULT[verb] * dt * bossSlowMult(idol, newGameTime);
      const ux = dist > 0.001 ? (pcx - icx) / dist : 0, uy = dist > 0.001 ? (pcy - icy) / dist : 0;
      if (verb === 'close') { patch.x = idol.x + ux * spd; patch.y = idol.y + uy * spd; }
      else if (verb === 'retreat') { patch.x = idol.x - ux * spd; patch.y = idol.y - uy * spd; }
      else { patch.x = idol.x + (-uy * s.strafeDir) * spd; patch.y = idol.y + (ux * s.strafeDir) * spd; }
    }
    if (newGameTime >= (idol.bossStateUntil ?? 0) && s.step < s.seq.length) {
      // ★カウンターで1手を終えた後の間(社長指示2026-10-01): ストリングの残りがあれば次の段から出す。
      // 通常の休符はストリング終端で入る(s.seq=[])のでここへは来ない。
      // ここも「次の段へ移る所」=大ジャンプの割り込み先(段の切れ目と同じ判断)。
      if (leapGo()) beginLeap();
      else beginMove(s.seq[s.step++]);
    } else if (newGameTime >= (idol.bossStateUntil ?? 0)) {
      // 休符明け=即・次の行動抽選が可能(間合い調整は休符中に済ませた。旧: さらに中立0.7〜1.3秒を足していた)。
      patch.bossState = 'chase';
      patch.bossNextActionAt = newGameTime;
    }
  } else if (st === 'idol-aim-windup') {
    { // ★v0.25.3978: 溜め中は狙い(ヘイト対象)を毎フレーム追従して aiTarget へ(赤い予告が読む)。
      const aimT = hateAim();
      patch.aiTargetX = aimT.x; patch.aiTargetY = aimT.y; patch.hateTarget = aimT.side;
    }
    if (newGameTime >= (idol.bossStateUntil ?? 0)) {
      const aim = hateAim();
      const mz = gunMuzzleFor(aim.x); // 社長指示v0.25.3439: 起点=銃口
      fire('aim', aim.x, aim.y, mz.x, mz.y);
      sfx.shot(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
      patch.hateTarget = aim.side;
      toRecover('aim');
    }
  } else if (st === 'idol-fan-windup') {
    { // ★v0.25.3978: 溜め中は狙い(ヘイト対象)を毎フレーム追従して aiTarget へ(赤い予告が読む)。
      const aimT = hateAim();
      patch.aiTargetX = aimT.x; patch.aiTargetY = aimT.y; patch.hateTarget = aimT.side;
    }
    if (newGameTime >= (idol.bossStateUntil ?? 0)) {
      const aim = hateAim();
      patch.hateTarget = aim.side;
      const count = idolFanCount(phase);
      const mz = gunMuzzleFor(aim.x); // 社長指示v0.25.3439: 起点=銃口(角度も銃口から取る)
      const ang = Math.atan2(aim.y - mz.y, aim.x - mz.x);
      const half = (count - 1) / 2;
      for (let k = 0; k < count; k++) {
        const a = ang + (k - half) * IDOL_TUNING.shape.fanSpreadStep;
        fire('fan', mz.x + Math.cos(a) * 100, mz.y + Math.sin(a) * 100, mz.x, mz.y);
      }
      sfx.shot(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用・1回の発射イベントにつき1回)
      toRecover('fan');
    }
  } else if (st === 'idol-orb-windup') {
    { // ★v0.25.3978: 溜め中は狙い(ヘイト対象)を毎フレーム追従して aiTarget へ(赤い予告が読む)。
      const aimT = hateAim();
      patch.aiTargetX = aimT.x; patch.aiTargetY = aimT.y; patch.hateTarget = aimT.side;
    }
    if (newGameTime >= (idol.bossStateUntil ?? 0)) {
      const aim = hateAim();
      patch.hateTarget = aim.side;
      const n = idolOrbCount(phase);
      const mz = gunMuzzleFor(aim.x); // 社長指示v0.25.3439: 起点=銃口
      const base = Math.atan2(aim.y - mz.y, aim.x - mz.x);
      const ids: string[] = [];
      for (let k = 0; k < n; k++) {
        const a = base + (k - (n - 1) / 2) * IDOL_ORB_SPREAD_RAD; // 少し散らして出す(全弾が同じ線に乗らない)
        // 追尾弾も**技ごとの弾**として生成時に渡す(size は x/y の逆算に使うので後から書けない)。
        // 速度は既存パス `shape.orbSpeed` が正(値を二重に持たない・社長指示v0.25.2628)。
        const p = createEnemyProjectile(
          idol, player, mz.x + Math.cos(a) * 100, mz.y + Math.sin(a) * 100, mz.x, mz.y,
          { speed: IDOL_TUNING.shape.orbSpeed, damage: IDOL_TUNING.bullet.orb.damage, size: IDOL_TUNING.bullet.orb.size },
        );
        p.id = `${ORB_ID_PREFIX}${idol.id}-${newGameTime}-${k}`;
        useGameStore.getState().addProjectile(p);
        ids.push(p.id);
      }
      for (const id of ids) s.homing.push({ id, move: 'orb', side: aim.side });
      sfx.shot(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用・1回の発射イベントにつき1回)
      toRecover('orb');
    }
  } else if (st === 'idol-nade-windup') {
    // 手榴弾(社長指示v0.25.3442「プレイヤーの手榴弾と同じ仕様」→v0.25.3444「バックロールしながら投げる」):
    // 溜め明けの瞬間にプレイヤー方向へ投げ、同時に後方ロール('idol-nade'=rollと同じ移動)へ入る。
    // 転がり(壁バウンド+減速)はgameStoreのgrenade物理、信管2秒の爆発(半径66・プレイヤーへ)は
    // useGameLoopのhostile分岐が担う。接触ダメージ無し=判定は爆発の赤円のみ(collisionUtilsで除外)。
    if (newGameTime >= (idol.bossStateUntil ?? 0)) {
      const aim = hateAim();
      const ndx = aim.x - icx, ndy = aim.y - icy;
      const ndl = Math.hypot(ndx, ndy) || 1;
      // mastery: none(敵の弾=hostile・無い弾は none に解決)
      useGameStore.getState().addProjectile({
        id: `proj-idol-nade-${idol.id}-${Math.floor(newGameTime)}`,
        x: icx - 7, y: icy - 7, width: 14, height: 14,
        speed: HEAVY_GRENADE_SPEED, damage: HEAVY_GRENADE_DAMAGE,
        direction: { x: ndx / ndl, y: ndy / ndl },
        weaponType: 'grenade', weaponKey: 'idol-heavy-grenade',
        duration: HEAVY_GRENADE_FUSE_MS, createdAt: Date.now(),
        passthrough: false, hitEnemies: [], hostile: true, reflected: false,
      });
      sfx.throwNade(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
      patch.hateTarget = aim.side;
      patch.bossState = 'idol-nade';
      patch.bossStateUntil = newGameTime + IDOL_TIMING.nade.active;
    }
  } else if (st === 'idol-nade') {
    // 後方ロール(rollと同じ・aiFrom→aiTargetをactiveで等分。無敵なし=rollと同じ掟)。
    const fx = idol.aiFromX ?? icx, fy = idol.aiFromY ?? icy;
    const tx = idol.aiTargetX ?? icx, ty = idol.aiTargetY ?? icy;
    const t = Math.max(0, Math.min(1, 1 - ((idol.bossStateUntil ?? newGameTime) - newGameTime) / IDOL_TIMING.nade.active));
    patch.x = (fx + (tx - fx) * t) - idol.width / 2;
    patch.y = (fy + (ty - fy) * t) - idol.height / 2;
    if (newGameTime >= (idol.bossStateUntil ?? 0)) toRecover('nade');
  } else if (st === 'idol-snipe-windup') {
    if (newGameTime >= (idol.bossStateUntil ?? 0)) {
      patch.bossState = 'idol-snipe';
      patch.bossStateUntil = newGameTime + IDOL_TIMING.snipe.active;
      sfx.snipe(); // v0.25.3700: 技SE(社長指示・プレイヤー近似流用)
    }
  } else if (st === 'idol-snipe') {
    // ロック済みの線上のみ判定(点-線分距離のカプセル)。図形=判定=描画が同じ2点を読む。
    const fx = idol.aiFromX ?? icx, fy = idol.aiFromY ?? icy;
    const tx0 = idol.aiTargetX ?? icx, ty0 = idol.aiTargetY ?? icy;
    const pr = Math.max(player.width, player.height) / 2;
    // research/SHIELD_BLOCK.md §2/§8(レーザー=壁・光線の幅): 狙撃線を盾の影で割る(影の中央は盾の面で止まり、外の縁は全長のまま)。
    // 割った帯の並びをプレイヤー・守護霊・英雄・軍人の全員に使う(distToBandRect は両端を半幅ぶん伸ばす=tipExt)。絵は pixiScene が同じ関数で割る。
    const idShield = currentFriendlyShield();
    const idSplit = idShield ? splitBeamAtShield(fx, fy, tx0, ty0, IDOL_TUNING.shape.snipeHalfWidth, idShield, true) : null;
    const idReaches = (hx: number, hy: number, hr: number): boolean => idSplit
      ? beamStripsHit(idSplit.strips, hx, hy, hr, true)
      : distToBandRect({ x: hx, y: hy }, { x: fx, y: fy }, { x: tx0, y: ty0 }, IDOL_TUNING.shape.snipeHalfWidth) <= hr;
    if (idSplit && idShield) noteShieldBeam(idShield, idSplit, deltaTime, idol); // 後ろに誰も居なくても毎秒10
    // research/MUTANT_HERO.md §4-2: 同じ帯で守護霊と英雄にも当てる(プレイヤーの判定は不変)。
    hitThirdParties({ kind: 'test', fx, fy, hits: idReaches }, IDOL_TUNING.moveDamage.snipe, idol.id, 'idol-snipe');
    if (idReaches(pcx, pcy, pr)) {
      const died = useGameStore.getState().damagePlayer(IDOL_TUNING.moveDamage.snipe, `${enemyDeathLabel(idol.type)}の狙撃`, pcx, pcy, undefined, undefined, 'idol-snipe', undefined, undefined, { type: idol.type, id: idol.id }); // G4a計測タグ(記録専用)
      if (died) onPlayerDeath(pcx, pcy);
    }
    // ★格闘の構えで受けられた光線はここで中断=満了と同じ処理で技の後の休みへ(research/BRAWLER.md §12-3d・社長指示2026-11-10)
    if (takeBrawlerBeamCut(idol.id, newGameTime) || newGameTime >= (idol.bossStateUntil ?? 0)) toRecover('snipe');
  } else if (st === 'idol-punch-windup') {
    { // ★v0.25.3978: 溜め中は狙い(ヘイト対象)を毎フレーム追従して aiTarget へ(赤い予告が読む)。
      const aimT = hateAim();
      patch.aiTargetX = aimT.x; patch.aiTargetY = aimT.y; patch.hateTarget = aimT.side;
    }
    if (newGameTime >= (idol.bossStateUntil ?? 0)) {
      const aim = hateAim();
      patch.hateTarget = aim.side;
      const ang = Math.atan2(aim.y - icy, aim.x - icx);
      hitCapsule(
        icx, icy,
        icx + Math.cos(ang) * IDOL_TUNING.shape.punchRange, icy + Math.sin(ang) * IDOL_TUNING.shape.punchRange,
        IDOL_TUNING.shape.punchHalfWidth, IDOL_TUNING.moveDamage.punch,
        IDOL_TUNING.moveKnockback.punch,
      );
      // 拳の通り道の壁・プロップを壊す(社長指示2026-10-20・判定=拳と同じ帯)。
      sfx.breakObstacles?.(
        icx, icy,
        icx + Math.cos(ang) * IDOL_TUNING.shape.punchRange, icy + Math.sin(ang) * IDOL_TUNING.shape.punchRange,
        IDOL_TUNING.shape.punchHalfWidth, newGameTime,
      );
      toRecover('punch');
    }
  } else if (st === 'idol-roll-windup') {
    if (newGameTime >= (idol.bossStateUntil ?? 0)) {
      patch.bossState = 'idol-roll';
      patch.bossStateUntil = newGameTime + IDOL_TIMING.roll.active;
    }
  } else if (st === 'idol-roll') {
    // §6.28-20「無敵は付けない」=詰めた側の報酬。i-frame等は一切付与しない。
    const fx = idol.aiFromX ?? icx, fy = idol.aiFromY ?? icy;
    const tx = idol.aiTargetX ?? icx, ty = idol.aiTargetY ?? icy;
    const t = Math.max(0, Math.min(1, 1 - ((idol.bossStateUntil ?? newGameTime) - newGameTime) / IDOL_TIMING.roll.active));
    patch.x = (fx + (tx - fx) * t) - idol.width / 2;
    patch.y = (fy + (ty - fy) * t) - idol.height / 2;
    if (newGameTime >= (idol.bossStateUntil ?? 0)) toRecover('roll');
  } else if (st.endsWith('-windup') && isIdolShot(moveOfState(st, '-windup'))) {
    // === 射撃部品の予告明け(v0.25.2638) ===
    if (newGameTime >= (idol.bossStateUntil ?? 0)) {
      const slot = moveOfState(st, '-windup') as IdolShotSlot;
      startShotFire(slot);
    }
  } else if (st.endsWith(FIRE_SUFFIX)) {
    // === 射撃部品の連射中: 間隔ごとに次の斉射を出す ===
    // **1フレームに複数斉射が溜まっても撃ち切る**(低フレームレートで弾数が減らない=数字どおり出る)。
    const slot = moveOfState(st, FIRE_SUFFIX) as IdolShotSlot;
    const sp = idolShot(slot);
    const interval = Math.max(1, sp.intervalMs);
    while (s.shotWavesLeft > 0 && newGameTime >= s.shotNextAt) {
      s.shotWaveIdx += 1;
      fireShotVolley(slot, s.shotWaveIdx);
      s.shotWavesLeft -= 1;
      s.shotNextAt += interval;
    }
    if (s.shotWavesLeft <= 0 || newGameTime >= (idol.bossStateUntil ?? 0)) toRecover(slot);
  } else if (RECOVER_STATES.includes(st)) {
    // W6: 硬直中は完全静止+青白tint(描画側)+次技抽選なし。硬直明けに第二波/次段/休符を決める。
    if (newGameTime >= (idol.bossStateUntil ?? 0)) {
      afterMove(moveOfState(st, '-recover'));
    }
  } else {
    patch.bossState = 'chase';
    patch.bossNextActionAt = newGameTime;
  }

  // v0.25.2617: **プレイヤーが行けない場所へボスを出さない**(社長報告「m2は移動できる範囲が
  // 限られてるのに、ボスだけその外に移動してる」)。中立の移動語彙(close/retreat/strafe)も
  // 離脱ローリングも生の座標を書いていたため、ステージ2の廊下帯(|中心Y| ≤ 200)を平気で越えていた。
  // プレイヤーは `clampRectToPlayableArea` を通っているので、**同じ純関数を同じように通す**
  // =「行ける帯」の定義が1本のまま(片方だけ直すとズレる、と playableArea.ts に明記されている)。
  // 追いかけられない相手は戦えない=理不尽なので、帯の外へは出さない。
  if (patch.x !== undefined || patch.y !== undefined) {
    const c = clampRectToPlayableArea(
      patch.x ?? idol.x, patch.y ?? idol.y, idol.width, idol.height, playCtx(),
    );
    patch.x = c.x; patch.y = c.y;
  }

  if (Object.keys(patch).length) {
    useGameStore.setState(stt => ({ enemies: stt.enemies.map(e => (e.id === idol.id ? { ...e, ...patch } : e)) }));
  }
};
