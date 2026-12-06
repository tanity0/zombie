// 武器の技(熟練度10・research/WEAPON_TECHNIQUES.md §1・§1b・§2・§5)の出撃中の進行。
// 入力(タッチ=VirtualJoystick / PC・パッド=pcPress)が押す・離すを呼び、useGameLoop が毎フレーム tickGunTech を呼ぶ。
// 判定の中身(出せるか・溜め・離しの種類・各技の数値)は utils/weaponTechniques.ts の純関数。ここは store を読んで技を出すだけ。
//
// ★溜めの状態はこのモジュールの中に持つ(毎フレーム store に書かない=CLAUDE.md React re-render discipline)。
//   store に書くのは技を出した瞬間(弾・弾倉・再使用の時刻)だけ。描画(pixiScene)は getGunTechView() を読むだけ。
// ★スローは出さない(STAY GOLD だけが例外=第2便)。慣性: 弾・爆発・押し返しは既存の物(加減速つき)を使う。
import { playSfx, playSfxLayers } from '../audio/audioManager';
import { useGameStore, isBrawlerMode, isMeleeOnlyMode, skillOutgoingDamageMult, skillBloodAwakenDamageMult, abilityInvulnPatch, shieldPlayableCtx, MELEE_RADIUS, notifyTechProc } from '../store/gameStore';
import type { Enemy, Player, Projectile, Weapon } from '../types/game';
import {
  WT_BURST_INTERVAL_MS, WT_FINISHING_MULT, WT_IMPACT_RADIUS_PX, WT_GROUND_RADIUS_PX, WT_GROUND_PUSH_MULT,
  WT_QUICK_SWAP_RELOAD_MULT, WT_CURSE_RADIUS_PX, WT_CURSE_PUSH_MULT, WT_LOB_FLIGHT_MS, WT_INCENDIARY_SPREAD_PX,
  WT_FROST_RADIUS_PX, WT_FROST_LIFE_MS, WT_FROST_TICK_MS, WT_FROST_TICK_FRAC, WT_FROST_SLOW_PCT, WT_FROST_SLOW_MS,
  WT_METEOR_DROP_DELAY_MS, WT_METEOR_DROP_RADIUS_PX, WT_METEOR_DROP_DAMAGE_MULT, WT_BLACK_HOLE_FORWARD_PX, WT_BLACK_HOLE_TRAVEL_MS,
  WT_BLACK_HOLE_LIFE_MS, WT_BLACK_HOLE_PULL_RADIUS_PX, WT_BLACK_HOLE_PULL_MULT, WT_METEOR_FLIGHT_MS, WT_METEOR_HIT_RADIUS_PX,
  WT_METEOR_PUSH_MULT, WT_GLOW_DELAY_MS, WT_STEP_MS, WT_STAY_GOLD_HIT_RADIUS_PX, WT_STAY_GOLD_SLOW_SCALE, WT_SLASH_REACH_MULT, WT_TECH_SEEK_MIN_PX,
  type WeaponTechniqueKey,
} from '../data/weaponTechniques';
import {
  gunTechUsable, gunTechCdReady, gunTechNextReadyAt, gunTechNoCooldown, gunTechUsesAmmo, gunTechPress, gunTechTick, gunTechReleaseKind, gunTechReleaseBlocked,
  gunTechHoldsFire, gunTechChargeExpired, gunTechAimMoved, gunTechStanceDepth, headshotStage, headshotMult,
  fastScanCharging, scanBoostRetarget, SCAN_BOOST_IDLE, type ScanBoostClock,
  lobTarget, meteorRingPoints, meteorRingRadius, meteorLandDelayMs, stepShotPlan, stepShotVelocity, stepShotPose, stepShotRollSign, stepShotSlow, stayGoldPlan, stayGoldVelocity, stayGoldPose, stayGoldShotTimes, gazeBeamParams,
  gunTechSlashStepPatch, gunTechSlashStepDist, gunTechSlashStepMs, gunTechSlashSeekPx,
  curseBloomFlowers, curseFlowerState, curseBloomDone, type CurseBloom, type CurseFlower,
  type GunTechCharge, type GunTechChargeCtx, type GunTechRelease, type StepShotPlan,
} from './weaponTechniques';
import { EYE_LASER_HALFWIDTH } from './eyeLaserGun';
import { SCAN_BEAT_MS } from './scanSensor';
import { BLOB_MUZZLE_PX, BLOB_WEAPON_KEY } from './blobShot';
import { ROCKET_CHARGE_MS } from './rocketLauncher';
import { clampRectToPlayableArea } from '../world/playableArea';
import { wsBlastRadiusMult } from './weaponSkills';
import {
  getActiveGun, isReloading, aimDirection, computeShotDirections, projectileFlightStats, gunShotBaseDamage, gunShotCritChance,
  weaponAfterGunShot, effectiveReloadMs, gunFireSfxKey, gunReloadSfxKey, EYE_LASER_WEAPON_KEY, gunEffectiveRangePx,
  getGuns, isManualOnlyGunKey, refillWeaponMagazine, weaponReloadReserve, weaponAmmoTypeFor, AMMO_FIELD,
  GLAUNCHER_ROLL_DETONATE_PX, ROCKET_WEAPON_KEY, ALCHEMY_WEAPON_KEY,
} from './weaponUtils';
import { gunMasteryKeyOfWeaponKey, type MasteryKey } from '../data/mastery';
import { masteryMultOf } from './mastery';
import { recoilSpecForWeapon } from './combatFeel';
import { playerAutoFireAllowed } from './autoFireToggle';
import { isAimableEnemy } from './brawler';
import { counterOpportunityOpen } from './playerTraits';
import { GLOW_R_XS, GLOW_R_S } from './glowTiers';
import { projSeen, projFadeHidden } from './projGameView';
import { projLabAimHidden } from './projSpawnFade';
import { isPointInZoomedViewport } from './cameraZoom';
import { aimEnemyDist2 } from './enemyUtils';

// ── モジュールの状態(ラン単位) ──
let charge: GunTechCharge | null = null;
/** 溜めが消えた・離した時の構えの深さ(絵が加減速つきで戻す起点)。 */
let stanceEnd: { at: number; sink: number } | null = null;
/** 溜めを入れ替える(消える時は構えの戻りの起点を残す)。 */
const setCharge = (next: GunTechCharge | null): void => {
  if (charge && next !== charge && (!next || next.dead)) {
    const now = Date.now();
    const sink = gunTechStanceDepth(charge, null, now);
    stanceEnd = sink > 0.001 ? { at: now, sink } : stanceEnd;
  }
  charge = next;
};
/**
 * 全弾発射の撃ち出し(gameTime)。order=撃つ銃の id の並び(発動した銃→持っている銃の並び)・idx=いま撃っている銃・
 * homeId=発動した銃(撃ち終わり・中断で持ち戻す)・seq=何発目(弾の id を分ける)。
 */
interface BurstQueue { homeId: string; order: string[]; idx: number; nextAt: number; seq: number }
let burst: BurstQueue | null = null;
/** 高速スキャンの拍の時計(溜めている間だけ速い・tickGunTech が溜めの有無で切り替える)。 */
let scanClock: ScanBoostClock = SCAN_BOOST_IDLE;
/** 高速スキャンの技名を出した溜め(押した時刻で見分ける・溜め直すたびに出す)。 */
let scanNameShownPressAt = -Infinity;
/** 呪い殺すの頼み(newGunsTick の衛星弾の進行が次の step で爆ぜさせる)。 */
let curseRequested = false;
/** 技(または何も出さない離し)を出した離しの時刻(実時間)。衛星弾の「離した瞬間に放つ」をこの離しでは出さない。 */
let releaseConsumedAt = -Infinity;
/** 衛星弾の回っている数(newGunsTick が毎 step 書く)。 */
let orbitCount = 0;
let lastGameTime = -1;
/** ヘッドショットの段を跨いだ音(この押下で鳴らした段)。 */
let hsClick: { pressAt: number; stage: number } | null = null;
/** 溜め斬りの体の振りの絵(実時間・描画だけ=store の振りの時刻は書かない=移動の硬直・向きの固定・スーパーアーマーは動かない)。 */
let techSwingVisAt = 0;
/** 呪い殺すの溜めの間に咲く亡霊の花(絵だけ・判定なし・実時間)。 */
let curseBloom: CurseBloom | null = null;
let curseFlowers: CurseFlower[] = [];

// ── 第2便: 場に残る物・動き(ラン単位・時計はすべて gameTime) ──
/** 焼夷弾・凍結弾・衝撃弾の投げた弾(放物線で飛んでいる間)。 */
export interface GunTechLob { id: string; tech: 'incendiary' | 'frost-shot' | 'impact-shot'; gunKey: string; sx: number; sy: number; tx: number; ty: number; at: number; landAt: number; dmg: number }
/** 凍結弾の冷気(判定を持つ床=絵は判定と同じ半径)。 */
export interface GunTechFrost { id: string; x: number; y: number; r: number; at: number; until: number; nextTickAt: number; dmg: number; gunKey: string }
/** 流星の光弾(打ち上げ→落ちる)。落ちる所の印は判定(WT_METEOR_HIT_RADIUS_PX)と同じ大きさで、着弾(landAt)で消える。 */
export interface GunTechStar { id: string; fromX: number; fromY: number; x: number; y: number; at: number; landAt: number; dmg: number; gunKey: string; pushFromX: number; pushFromY: number }
/** プレイヤーを動かす技(ステップ撃ち・STAY GOLD)。 */
export type GunTechMove =
  | { kind: 'step'; at: number; durMs: number; gunId: string; gunKey: string; plan: StepShotPlan; targetId: string | null }
  | { kind: 'stay-gold'; at: number; durMs: number; gunId: string; gunKey: string; dir: { x: number; y: number }; dist: number; shot: number; dmg: number };
/** 溜め斬り: 踏み込みが着いた時(gameTime)に斬る。 */
interface GunTechSlashPending { at: number; gunKey: string; targetId: string | null }
let slashPending: GunTechSlashPending | null = null;
/** STAY GOLD の1発の筋(絵だけ・上限つき)。x,y=着弾の地面・h=撃った時の体の高さ。 */
export interface GunTechTracer { x: number; y: number; h: number; at: number; seq: number; last: boolean }
const TRACER_MAX = 12;
/**
 * 着弾・踏み込みなどの絵の出来事(絵だけ・判定なし・gameTime)。描画(pixi/gunTechFx.ts)が出来事からの経過時間で
 * 炎の舌・氷片・光柱・岩片・砂埃などを id の固定シードで描く(粒の状態は持たない=経過時間の式だけ)。上限つき。
 * x,y=地面の点 / r=大きさの元(判定の半径など) / dx,dy=向き(踏み込み・すべり) / h=宙の高さ / last=最後の1発。
 */
export type GunTechFxKind = 'incendiary' | 'frost' | 'frost-end' | 'star' | 'gold' | 'meteor' | 'step-kick' | 'step-land';
export interface GunTechFxEvent { id: number; kind: GunTechFxKind; x: number; y: number; at: number; r: number; dx: number; dy: number; h: number; last: boolean }
const FX_EVENT_MAX = 64;
/** 一番長く残る出来事(隕石の焦げ跡 2.5 秒)より少し長く持つ。 */
const FX_EVENT_LIFE_MS = 2800;
let fxEvents: GunTechFxEvent[] = [];
let fxSeq = 0;
const pushFx = (kind: GunTechFxKind, x: number, y: number, at: number, o: Partial<Pick<GunTechFxEvent, 'r' | 'dx' | 'dy' | 'h' | 'last'>> = {}): void => {
  const keep = fxEvents.filter(e => at - e.at < FX_EVENT_LIFE_MS && e.at <= at);
  if (keep.length >= FX_EVENT_MAX) keep.shift();
  keep.push({ id: ++fxSeq, kind, x, y, at, r: o.r ?? 0, dx: o.dx ?? 0, dy: o.dy ?? 0, h: o.h ?? 0, last: o.last ?? false });
  fxEvents = keep;
};
/** 隕石落としの着弾(useGameLoop の空爆の処理から・絵だけ)。 */
export const noteGunTechMeteorImpact = (x: number, y: number, r: number, gameTime: number): void => { pushFx('meteor', x, y, gameTime, { r }); };
let lobs: GunTechLob[] = [];
let frosts: GunTechFrost[] = [];
let stars: GunTechStar[] = [];
let move: GunTechMove | null = null;
let tracers: GunTechTracer[] = [];
let fieldSeq = 0;
/**
 * 凝視が照射を始めた(useGameLoop のアイレーザーの状態機械が振りの向きとパルスの時計を合わせる・1回だけ)。
 * continued=照射の途中から切り替えた(振りの向き・角速度はそのまま続ける=光線が跳ばない)。
 */
let gazeStart: { angle: number; continued: boolean } | null = null;
/** ブラックホールの置き口(newGunsTick が差し込む=循環 import を作らない)。 */
type BlackHoleFn = (gameTime: number, sx: number, sy: number, dirX: number, dirY: number,
  hold: { travelPx: number; travelMs: number; lifeMs: number; pullRadius: number; pullMult: number }) => boolean;
let blackHoleFn: BlackHoleFn = () => false;
/** newGunsTick が塊弾の置き口を差し込む。 */
export const setGunTechBlackHoleFn = (fn: BlackHoleFn): void => { blackHoleFn = fn; };
/** 全弾発射が塊弾(グラヴィティガン)を1発撃つ口(newGunsTick が差し込む・塊弾の通常の撃ち方で出す)。撃てたら true。弾倉は呼び手が使う。 */
type BlobShotFn = (gameTime: number, dirX: number, dirY: number) => boolean;
let blobShotFn: BlobShotFn = () => false;
export const setGunTechBlobShotFn = (fn: BlobShotFn): void => { blobShotFn = fn; };
const clearField = (): void => { lobs = []; frosts = []; stars = []; move = null; tracers = []; gazeStart = null; fxEvents = []; slashPending = null; };

/** テスト・新しいランで片付ける。 */
export const resetGunTechRun = (): void => {
  charge = null; stanceEnd = null; burst = null; scanClock = SCAN_BOOST_IDLE; scanNameShownPressAt = -Infinity; curseRequested = false; releaseConsumedAt = -Infinity; orbitCount = 0; lastGameTime = -1;
  hsClick = null; techSwingVisAt = 0; clearField(); fieldSeq = 0; curseBloom = null; curseFlowers = [];
};

// ── 読み口 ──
/** 描画が読む(溜めの光・ヘッドショットの段階メーター)。 */
export const getGunTechView = (): {
  charge: GunTechCharge | null; lobs: readonly GunTechLob[]; frosts: readonly GunTechFrost[]; stars: readonly GunTechStar[];
  move: GunTechMove | null; tracers: readonly GunTechTracer[]; fx: readonly GunTechFxEvent[];
} => ({ charge, lobs, frosts, stars, move, tracers, fx: fxEvents });
/** STAY GOLD の宙の姿(絵だけ: 高さ px・体の回り rad)。宙に居ない時は null。 */
export const gunTechStayGoldPose = (gameTime: number): { h: number; spin: number } | null => {
  if (!move || move.kind !== 'stay-gold') return null;
  const u = (gameTime - move.at) / move.durMs;
  return u >= 0 && u <= 1 ? stayGoldPose(u) : null;
};
/** ステップ撃ちの側転の姿(絵だけ: 高さ px・体の回り rad=回る向きの符号込み・右へ進む=時計回り)。回り込んでいない時は null。 */
export const gunTechStepPose = (gameTime: number): { h: number; spin: number } | null => {
  if (!move || move.kind !== 'step') return null;
  const u = (gameTime - move.at) / move.durMs;
  return u >= 0 && u <= 1 ? stepShotPose(u, stepShotRollSign(move.plan)) : null;
};
/** 呪い殺すの溜めの花(描画が読む・絵だけ)。いま見えるべき花が無い時は null。 */
export const getGunTechCurseBloom = (): { bloom: CurseBloom; flowers: readonly CurseFlower[] } | null => (curseBloom ? { bloom: curseBloom, flowers: curseFlowers } : null);
/** 凝視の照射を始めた合図を受け取る(1回だけ)。 */
export const consumeGunTechGazeStart = (): { angle: number; continued: boolean } | null => { const g = gazeStart; gazeStart = null; return g; };
/** 溜めの構えの深さ(0..1・描画が体を沈める)。 */
export const gunTechStanceSink = (now = Date.now()): number => gunTechStanceDepth(charge, stanceEnd, now);
/**
 * 描画が体を描く時に渡すプレイヤー(絵だけ): 溜め斬りの直後は、近接の振りの絵の時計(meleeSwingAt)をその瞬間に差し替えた写しを返す。
 * store には書かない=判定・移動・振りの後の硬直・向きの固定は今のまま。振りの絵が終わった後・普通の振りの方が新しい時はそのまま返す。
 */
export const gunTechSwingVisPlayer = <T extends { meleeSwingAt: number }>(p: T, now = Date.now()): T =>
  techSwingVisAt > (p.meleeSwingAt || 0) && now - techSwingVisAt >= 0 && now - techSwingVisAt < 600 ? { ...p, meleeSwingAt: techSwingVisAt } : p;
/** 溜め中=オート射撃を止める(useGameLoop の構えている銃の経路と newGunsTick)。 */
export const isGunTechHoldingFire = (now = Date.now()): boolean => gunTechHoldsFire(charge, now) || burst !== null || move !== null || slashPending !== null; // 全弾発射の撃ち出し・ステップ撃ち/STAY GOLD の動きの間も止める(弾を取り合わない)
/** 高速スキャンの拍の時計(newGunsTick の拍の番号・HUD の目盛り・足元の拍の絵が読む)。溜めていない間も同じ参照を返す。 */
export const gunTechScanBoost = (): ScanBoostClock => scanClock;
/** 呪い殺すの頼みを受け取る(1回だけ true)。 */
export const consumeGunTechCurse = (): boolean => { const r = curseRequested; curseRequested = false; return r; };
/** この離しは技に使われた=衛星弾の「離した瞬間に放つ」を出さない(離しから少しの間)。 */
export const gunTechReleaseConsumed = (nowPerf = Date.now()): boolean => nowPerf - releaseConsumedAt < 250;
/** 衛星弾の回っている数(newGunsTick が書く)。 */
export const noteGunTechOrbitCount = (n: number): void => { orbitCount = n; };

// ── 状態の集め方 ──
const isLockedNow = (): boolean => {
  const st = useGameStore.getState();
  // 銃を撃てない間(newGunsTick.gunLocked と同じ並び)。循環を避けるため store の関数を直接使う。
  return lockedOf(st.player, st.gameTime, st.gameWon) || !playerAutoFireAllowed(st);
};
// gunLocked は newGunsTick に置いてある(newGunsTick → このモジュールの向きだけにしたいので、判定は呼び手から差し込む)。
let lockedOf: (p: Player, gameTime: number, gameWon: boolean) => boolean = () => false;
/** newGunsTick が gunLocked を差し込む(循環 import を作らない)。 */
export const setGunTechLockedFn = (fn: (p: Player, gameTime: number, gameWon: boolean) => boolean): void => { lockedOf = fn; };

const moveInputNow = (): boolean => {
  const st = useGameStore.getState();
  const i = st.inputState;
  return st.swipeDirection !== null || !!(i && (i.up || i.down || i.left || i.right));
};

const chargeCtxNow = (): { ctx: GunTechChargeCtx; gun: Weapon | undefined } => {
  const st = useGameStore.getState();
  const p = st.player;
  const gun = getActiveGun(p);
  const tech = gun ? gunTechUsable(p, gun.key) : null;
  return {
    gun,
    ctx: {
      tech,
      cdReady: !!gun?.key && (gunTechNoCooldown(tech) || gunTechCdReady(p.gunTechReadyAt, gun.key, st.gameTime)),
      magazine: gun?.magazine ?? 0,
      noAmmoGun: !!gun?.noAmmo,
      reloading: !!gun && isReloading(p, gun.id),
      // 格闘・刀の間は銃が止まっている=技は出ない(スキャンセンサーも格闘の間は技なし・§5)。
      locked: isMeleeOnlyMode(p) || isBrawlerMode(p) || isLockedNow(),
      moveInput: moveInputNow(),
      // アイレーザーは溜め(charging)・照射(firing)の途中でも技の溜めに入れる(社長指示2026-12-05「凝視は出てる途中から切り替えれるように」)。
      // 照射の途中で凝視が出たら、その照射を凝視へ切り替える(fireGunTech の 'gaze')。出ている照射は溜めの間も止めない。
      orbitBullets: orbitCount,
    },
  };
};

// ── 入力 ──
/** 押した(指を置いた・主ボタンを押した)。aim=PC のカーソル(画面の座標・タッチ/キー/パッドは null)。 */
export const gunTechPressDown = (aim: { x: number; y: number } | null): void => {
  // 構えている銃に出せる技が無い=何もしない(今までの押下に1bitも触れない)。
  const p0 = useGameStore.getState().player;
  const g0 = getActiveGun(p0);
  if (!g0 || !gunTechUsable(p0, g0.key)) { setCharge(null); return; }
  const { ctx, gun } = chargeCtxNow();
  setCharge(gun?.key ? gunTechPress(ctx, Date.now(), { id: gun.id, key: gun.key }, useGameStore.getState().player.health, aim) : null);
};

/** 撃たずに離した(blur・別の入力に食われた)。溜めを消すだけ。 */
export const gunTechClear = (): void => { setCharge(null); };

/**
 * 離した。'tech'=技を出した / 'none'=何も出さない(溜めの途中で消えた押下を0.5秒以上押していた) / 'normal'=今まで通り。
 * 'tech' と 'none' の時、呼び手はこの離しの他の働きを全部止める(§1b)。
 * 'tech' でカウンターの窓が開いていた(=近くの敵が赤い攻撃を出している)時は counter=true: 呼び手が近接の振りを出し、見た目だけ消す(§5 #5 訂正)。
 */
export const gunTechReleaseUp = (): { kind: GunTechRelease; counter: boolean } => {
  const st = useGameStore.getState();
  // 毎フレームの判定より先に離した時も同じ結果: 動いている(移動の入力・PC のカーソル)離しは今まで通り。
  const now = Date.now();
  // 安全弁の上限を過ぎた溜め(毎フレームの判定より先に離した時も同じ)は溜めていない扱い=今まで通りの離し。
  const c = charge && !gunTechChargeExpired(charge, now) && !moveInputNow() && !gunTechAimMoved(charge.aim, st.mouseAim) ? charge : null;
  setCharge(null);
  const kind = gunTechReleaseKind(c, now);
  if (kind === 'normal' || !c) return { kind: 'normal', counter: false };
  // 溜めは装填中・弾倉0でも入れる。離した瞬間に撃てない(装填中・弾倉0)なら技は出さない=普通の離し(待ちも弾も使わない・社長指示2026-12-04)。
  // 全弾発射だけは弾倉0・装填中でも出す(強制的に装填してから撃つ技・社長裁定2026-12-05)。撃てる銃が1つも無い時だけ出さない。
  if (kind === 'tech' && gunTechReleaseBlockedFor(st.player, c.gunId, c.tech)) return { kind: 'normal', counter: false };
  releaseConsumedAt = now;
  if (kind === 'none') return { kind, counter: false };
  const fired = fireGunTech(c, now - c.pressAt);
  if (!fired) return { kind: 'none', counter: false };
  const counter = counterWindowOpenNow();
  showGunTechName(c.tech);
  return { kind, counter };
};

/**
 * 技が出た瞬間、通信の下のスキル発動の行に技名を積む(社長指示2026-12-05「技名出すの新しい仕組み作らないで！スキル名が出る既存の仕組みだよ！」)。
 * 格闘の技と同じ口(notifyTechProc・鍵 'tech:gun-<技>'・名前は WEAPON_TECHNIQUES・印は抉り打ちと同じ「つなぎ」)。
 */
const showGunTechName = (tech: WeaponTechniqueKey): void => { notifyTechProc(`gun-${tech}`); };

/** 離した瞬間にカウンターが成立しうるか(カウンターの窓が開いている/近くの敵が赤い攻撃の最中)。 */
const counterWindowOpenNow = (): boolean => {
  const st = useGameStore.getState();
  const p = st.player;
  const now = Date.now();
  if (now >= p.counterWindowStart && now <= p.counterWindowEnd) return true;
  return counterOpportunityOpen(st.enemies, p.x + p.width / 2, p.y + p.height / 2, st.gameTime);
};

// ── 毎フレーム ──
/** useGameLoop が毎フレーム呼ぶ。溜めの時計・溜まった合図・全弾発射の撃ち出し。 */
export const tickGunTech = (gameTime: number, moveInput: boolean): void => {
  if (gameTime < lastGameTime) { setCharge(null); curseBloom = null; curseFlowers = []; burst = null; scanClock = SCAN_BOOST_IDLE; clearField(); } // 新しいラン(前のランの溜め・動き・撃ち出しを持ち越さない=オート射撃を止めたまま始めない)
  lastGameTime = gameTime;
  if (charge) {
    const st = useGameStore.getState();
    const p = st.player;
    const gun = getActiveGun(p);
    const r = gunTechTick(charge, Date.now(), {
      moveInput, aim: st.mouseAim ? { x: st.mouseAim.x, y: st.mouseAim.y } : null,
      activeGunId: gun?.id, health: p.health,
      locked: isMeleeOnlyMode(p) || isBrawlerMode(p) || isLockedNow(),
      reloading: !!gun && isReloading(p, gun.id),
    });
    setCharge(r.charge);
    if (r.ready) chargeReadyFx();
    // アイレーザーの自分の溜め(charging)は、技の溜めの光が出たら取り消す(オート射撃を止めるのと同じ所から・照射の途中は触らない)。
    // 取り消した後は useGameLoop の状態機械が「技の溜め中は溜めを始めない」で待つ。
    if (charge && gun?.key === EYE_LASER_WEAPON_KEY && gun.eyeLaserPhase === 'charging' && gunTechHoldsFire(charge, Date.now())) {
      useGameStore.setState(s => ({ player: { ...s.player, weapons: s.player.weapons.map(w => (w.id === gun.id ? { ...w, eyeLaserPhase: undefined, eyeLaserTargetId: undefined } : w)) } }));
    }
    headshotStageClick();
  }
  // 高速スキャン: 溜めている間だけ拍が速い(溜めが消えた・離した瞬間から通常へ寄せる)。
  const scanning = fastScanCharging(charge, Date.now());
  scanClock = scanBoostRetarget(scanClock, gameTime, SCAN_BEAT_MS, scanning);
  // 高速スキャンは離しで何も出さない技なので、溜めが始まった瞬間(光が出る時)に技名を1回出す(溜め直すたびに出る)。
  if (scanning && charge && charge.pressAt !== scanNameShownPressAt) { scanNameShownPressAt = charge.pressAt; showGunTechName('fast-scan'); }
  stepCurseBloom();
  if (burst) stepBurst(gameTime, moveInput);
  if (lobs.length > 0) stepLobs(gameTime);
  if (frosts.length > 0) stepFrosts(gameTime);
  if (stars.length > 0) stepStars(gameTime);
  if (move) stepMove(gameTime);
  if (slashPending && !(gameTime < slashPending.at)) fireSlashHit(); // 着く時刻が数でない(NaN)時も斬って終える=オート射撃を止めたまま残らない
  if (tracers.length > 0 && gameTime - tracers[0].at > 400) tracers = tracers.filter(t => gameTime - t.at <= 400);
};

// ── 技を出す ──
const playerCenter = (p: Player): { x: number; y: number } => ({ x: p.x + p.width / 2, y: p.y + p.height / 2 });

/**
 * 敵が画面に見えているか(技の狙いの門・社長報告2026-12-05「技がぜんぜん当たらない。敵をオートターゲティングしてない？」)。
 * 物差しは既存の可視判定: 研究所=絵が描かれているか(projLabAimHidden)/屋外=投影のゲームの画面に中心が入るか(projSeen・
 * 投影が無い時はズーム込みの画面 isPointInZoomedViewport)+湧きの薄い入りの間は見えていない(projFadeHidden)。英雄の heroOnScreen と同じ並び。
 */
export const gunTechEnemyOnScreen = (e: Enemy): boolean => {
  const st = useGameStore.getState();
  if (projLabAimHidden(e, st.gameTime)) return false;
  if (projFadeHidden(e, st.gameTime)) return false;
  const cx = e.x + e.width / 2, cy = e.y + e.height / 2;
  return projSeen(cx, cy, 0, isPointInZoomedViewport(cx, cy, st.camera, st.gameBounds, st.viewZoom));
};
/** 技が狙ってよい敵=狙える敵(isAimableEnemy)のうち、生きていて画面に見えている敵。 */
export const gunTechAimCandidates = (enemies: readonly Enemy[]): Enemy[] =>
  enemies.filter(e => e.health > 0 && isAimableEnemy(e) && gunTechEnemyOnScreen(e));

/** 銃の手元(溜めの光・合図の置き場所)。向いている方へ少し前・胸の高さ。 */
export const gunTechHandPoint = (p: Pick<Player, 'x' | 'y' | 'width' | 'height' | 'lastDirection'>): { x: number; y: number } => {
  const face = (p.lastDirection?.x ?? 1) < 0 ? -1 : 1;
  return { x: p.x + p.width / 2 + face * 14, y: p.y + p.height * 0.45 };
};

const chargeReadyFx = (): void => {
  const g = useGameStore.getState();
  const h = gunTechHandPoint(g.player);
  g.spawnGlow(h.x, h.y, GLOW_R_XS, 'rgba(255,214,120,', 140, true);
  // 溜まった合図: 手元から輪が大きく走る(減速しながら広がる)。体の加算の白(90ms)は描画が readyAt から出す。
  g.spawnRing(h.x, h.y, 4, 54, 'rgba(255,232,170,0.9)', 2, 260, true);
  playSfx('anchor-plant', 0.75, undefined, 1.5);
};

/** ヘッドショットの段を跨いだ瞬間の短いカチッ(サブウェポンのチャージ通知と同じ音を短く切る・3段目は音程を上げる)。 */
const headshotStageClick = (): void => {
  const c = charge;
  if (!c || c.dead || c.tech !== 'headshot') return;
  if (!hsClick || hsClick.pressAt !== c.pressAt) hsClick = { pressAt: c.pressAt, stage: 0 };
  const st = headshotStage(Date.now() - c.pressAt);
  if (st <= hsClick.stage) return;
  hsClick.stage = st;
  playSfx('reload', 0.55, 140, st >= 3 ? 1.35 : 1);
};

/** 熟練度・統計・スキルの合流点を通した「通常の1発分」(範囲の技の1体ごとの量)。散弾は1発の全部の粒。 */
const oneShotDamage = (gun: Weapon, p: Player, gameTime: number): number => {
  const mk = (gunMasteryKeyOfWeaponKey(gun.key) ?? 'none') as MasteryKey;
  return Math.max(1, Math.round(gunShotBaseDamage(gun, p, gameTime) * (gun.count ?? 1)
    * skillOutgoingDamageMult(p) * skillBloodAwakenDamageMult(p) * masteryMultOf(p, mk)));
};

/** 技の弾を作る(fireWeapon と同じ合流点=素ダメージ・会心率・熟練度のキー)。散弾は粒ごと。 */
const buildTechShots = (
  gun: Weapon, p: Player, dir: { x: number; y: number }, gameTime: number,
  o: { damageMult?: number; passthrough?: boolean; speedMult?: number; extra?: Partial<Projectile>; tag: string },
): Projectile[] => {
  const { size, speed } = projectileFlightStats(gun);
  const dmg = gunShotBaseDamage(gun, p, gameTime) * (o.damageMult ?? 1);
  const crit = gunShotCritChance(gun, p, gameTime);
  const now = Date.now();
  const c = playerCenter(p);
  const dirs = computeShotDirections(gun, dir);
  const shotId = `tech-${gun.id}-${now}-${o.tag}`;
  return dirs.map((d, i) => ({
    id: `proj-tech-${gun.id}-${now}-${o.tag}-${i}`,
    x: c.x - size / 2, y: c.y - size / 2, width: size, height: size,
    speed: speed * (o.speedMult ?? 1),
    damage: dmg, direction: d,
    weaponType: gun.category as Projectile['weaponType'], weaponKey: gun.key,
    masteryKey: (gunMasteryKeyOfWeaponKey(gun.key) ?? 'none') as MasteryKey,
    shotId, duration: 1400, createdAt: now,
    passthrough: o.passthrough ?? !!gun.passthrough, hitEnemies: [],
    pierce: gun.pierce, hostile: false, reflected: false, critChance: crit,
    knockbackMult: gun.knockbackMult, postureMult: gun.postureMult,
    ...(o.extra ?? {}),
  }));
};

/** 撃った絵と音(通常の射撃と同じ: 発射音・銃口の光・反動)。 */
const shotFx = (gun: Weapon, p: Player, dir: { x: number; y: number }, big = false, glowR?: number): void => {
  const g = useGameStore.getState();
  const c = playerCenter(p);
  playSfx(gunFireSfxKey(gun.category, gun.key), big ? 1 : 0.9);
  g.spawnGlow(c.x + dir.x * 18, c.y + dir.y * 18, glowR ?? (big ? GLOW_R_S : 22), 'rgba(255,238,170,', big ? 160 : 90, true);
  const rs = recoilSpecForWeapon(gun, big ? 1.8 : 1);
  g.triggerKick(rs.kickPx, rs.kickMs, -dir.x, -dir.y, rs.overshoot);
};

/** 弾倉を1発使う(ゴーストシューターの抽選も通常と同じ)。 */
const spendOneRound = (gunId: string): void => {
  const now = Date.now();
  useGameStore.setState(s => ({
    player: { ...s.player, weapons: s.player.weapons.map(w => (w.id === gunId ? weaponAfterGunShot(w, s.player, now) : w)) },
  }));
};

/** 装填に入れる(弾が残っていても)。mult=装填の時間の倍率。 */
const forceReload = (gunId: string, mult: number): void => {
  const st = useGameStore.getState();
  const p = st.player;
  const gun = p.weapons.find(w => w.id === gunId);
  if (!gun || gun.noAmmo || gun.isMelee) return;
  const ms = effectiveReloadMs(gun, p) * mult;
  useGameStore.setState(s => ({ player: { ...s.player, reloadingWeaponId: gunId, reloadEndsAt: Date.now() + ms } }));
  playSfx(gunReloadSfxKey(gun.key), 1, ms);
};

/** 技を出す。出せたら true(銃が無い等で出せない時は false=再使用も使わない)。heldMs=押していた長さ。 */
const fireGunTech = (c: GunTechCharge, heldMs: number): boolean => {
  const st = useGameStore.getState();
  const p = st.player;
  const gun = p.weapons.find(w => w.id === c.gunId);
  if (!gun) return false;
  const gt = st.gameTime;
  const tech: WeaponTechniqueKey = c.tech;
  // 再使用の待ち(銃ごと・出した瞬間から10秒)。待ちを使わない技は書かない。
  if (!gunTechNoCooldown(tech)) useGameStore.setState(s => ({ player: { ...s.player, gunTechReadyAt: { ...(s.player.gunTechReadyAt ?? {}), [c.gunKey]: gunTechNextReadyAt(gt, tech) } } }));
  const live = (): Player => useGameStore.getState().player;
  // 画面に見えている一番近い敵へ(居なければ前方=最後に向いた方)。画面の外の敵は狙わない(社長報告2026-12-05)。
  const aimable = gunTechAimCandidates(st.enemies);
  const dir = aimDirection(p, aimable);
  const range = Math.max(gunEffectiveRangePx(gun, p), WT_TECH_SEEK_MIN_PX); // 敵の方へ寄せる技が届く上限
  switch (tech) {
    case 'headshot': {
      const stage = headshotStage(heldMs);
      const mult = headshotMult(stage);
      // 段で発射の絵を変える(絵だけ): 輪の大きさ・画面の揺れ・3段目だけ大きな光。命中の演出(寄り・停止・閃光)も同じ段(utils/headshotImpact)。
      const sv = Math.max(1, Math.min(3, stage)) as 1 | 2 | 3;
      const shots = buildTechShots(gun, p, dir, gt, { damageMult: mult, passthrough: true, tag: 'hs', extra: { headshotStage: sv } });
      spendOneRound(gun.id);
      shots.forEach(s => useGameStore.getState().addProjectile(s));
      shotFx(gun, p, dir, true, sv >= 3 ? GLOW_R_S : 22);
      playSfx('headshot', 0.7);
      useGameStore.getState().spawnRing(p.x + p.width / 2 + dir.x * 20, p.y + p.height / 2 + dir.y * 20, 4, [34, 52, 76][sv - 1], 'rgba(120,190,255,0.9)', 2, 220, true);
      if (sv >= 2) useGameStore.getState().triggerShake(sv >= 3 ? 220 : 120, undefined, -dir.x, -dir.y);
      return true;
    }
    case 'full-burst': {
      // 発動の瞬間に、対象の銃(発動した銃→持っている銃の並び)をみな通常のリロードと同じ量だけ満たし(予備弾も同じ式で減る)、
      // 弾倉に弾がある銃だけを順に撃ち尽くす(社長指示2026-12-05)。
      const ids = fullBurstTargetIds(p, gun);
      useGameStore.setState(s => ({ player: fullBurstReloadAll(s.player, ids) }));
      const filled = live();
      const order = ids.filter(id => (filled.weapons.find(w => w.id === id)?.magazine ?? 0) > 0);
      burst = { homeId: gun.id, order, idx: 0, nextAt: gt, seq: 0 };
      stepBurst(gt, false);
      return true;
    }
    case 'finishing-shot': {
      const shots = buildTechShots(gun, p, dir, gt, { damageMult: WT_FINISHING_MULT, tag: 'fin', extra: { techPostureKey: 'gun-tech-finishing' } });
      spendOneRound(gun.id);
      shots.forEach(s => useGameStore.getState().addProjectile(s));
      shotFx(gun, p, dir, true);
      useGameStore.getState().triggerShake(180, undefined, -dir.x, -dir.y);
      forceReload(gun.id, 1); // 残弾に限らず装填に入る
      return true;
    }
    case 'ground-shot': {
      const g = useGameStore.getState();
      const foot = { x: p.x + p.width / 2, y: p.y + p.height - 4 };
      const dmg = oneShotDamage(gun, p, gt);
      spendOneRound(gun.id);
      shotFx(gun, p, { x: 0, y: 1 }, true, GLOW_R_XS); // 発射の光は小さく(足元の土煙が白く飛ばないように)
      // 足元の地面へ撃ち込む: 砂埃が外へ走り、輪が広がる(派手さの絵=判定より大きく)。
      g.spawnRing(foot.x, foot.y, 10, WT_GROUND_RADIUS_PX * 1.15, 'rgba(240,226,190,0.85)', 5, 420, true);
      g.spawnRing(foot.x, foot.y, 6, WT_GROUND_RADIUS_PX * 0.7, 'rgba(255,255,255,0.7)', 2, 260, true);
      // 爆発の絵は足元より少し下(体に被せない)・土の色に寄せる。大きさは今のまま。
      g.spawnExplosionFx(foot.x, foot.y + 8, WT_GROUND_RADIUS_PX * 0.55, 0xc9a46a);
      for (const d of groundShotDust()) {
        g.spawnImageMark(foot.x + Math.cos(d.a) * 16, foot.y + Math.sin(d.a) * 8, 'fx/dust-puff', {
          scale: d.scale, scaleY: d.scale * 1.2, duration: d.ms, tint: 0x8a857e, alpha: d.alpha,
          moveX: Math.cos(d.a) * d.move, moveY: Math.sin(d.a) * d.move * 0.43,
          fadeFrom: 0.3, growFrom: 0.5, growPow: 2,
        });
      }
      g.triggerShake(220, undefined, 0, 1);
      playSfx('heavy-impact', 0.7);
      g.gunTechBlast(foot.x, foot.y, WT_GROUND_RADIUS_PX, dmg, c.gunKey, { lift: false, pushMult: WT_GROUND_PUSH_MULT });
      return true;
    }
    case 'charge-slash': {
      // 見えている一番近い敵が踏み込み+刃の届く所に居れば、その敵へ向かって踏み込み(手前で止まる)、着いた瞬間に斬る。
      // 居なければ向いている方へ踏み込んで空振り(社長指示2026-12-05「踏み込みさらに倍に」「技が当たらない」)。
      spendOneRound(gun.id);
      const pc = playerCenter(p);
      const reach = MELEE_RADIUS * WT_SLASH_REACH_MULT;
      const seek = gunTechSlashSeekPx(reach);
      let tgt: Enemy | null = null;
      let bd = seek * seek;
      for (const e of aimable) { const d2 = aimEnemyDist2(pc.x, pc.y, e); if (d2 <= bd) { bd = d2; tgt = e; } }
      const edge = tgt ? Math.sqrt(bd) : null;
      const face = tgt ? (() => { const dx = tgt.x + tgt.width / 2 - pc.x, dy = tgt.y + tgt.height / 2 - pc.y; const l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; })() : (p.lastDirection ?? { x: 1, y: 0 });
      // 刃の届く所まで詰める(届いていても一歩は出る=踏み込みの見せ場)。速さは WT_SLASH_STEP_PX/WT_SLASH_STEP_MS のまま。
      const dist = edge === null ? gunTechSlashStepDist(null) : Math.max(24, gunTechSlashStepDist(edge));
      const ms = gunTechSlashStepMs(dist);
      useGameStore.setState(s => ({ player: { ...s.player, lastDirection: { x: face.x, y: face.y }, ...gunTechSlashStepPatch(face, Date.now(), dist) } }));
      playSfx('katana-dash', 0.6, undefined, 1.1);
      slashPending = { at: gt + ms, gunKey: c.gunKey, targetId: tgt?.id ?? null };
      if (ms <= 0) fireSlashHit();
      return true;
    }
    case 'quick-swap': {
      forceReload(gun.id, WT_QUICK_SWAP_RELOAD_MULT);
      const h = gunTechHandPoint(live());
      // 手元の輪を2重に(2つ目は少し遅れて大きく)。
      useGameStore.getState().spawnRing(h.x, h.y, 4, 40, 'rgba(255,232,170,0.85)', 2, 220, true);
      setTimeout(() => {
        const h2 = gunTechHandPoint(live());
        useGameStore.getState().spawnRing(h2.x, h2.y, 4, 56, 'rgba(255,232,170,0.7)', 2, 260, true);
      }, 80);
      return true;
    }
    case 'curse-kill': {
      curseRequested = true; // 衛星弾の進行(newGunsTick)が、次の step で回っている弾を外向きへ弾き出してから爆ぜさせる
      scatterCurseBloom(); // 溜めの間に咲いた花が一瞬で散る(絵だけ)
      return true;
    }
    case 'incendiary':
    case 'frost-shot':
    case 'impact-shot': {
      // 一番近い敵の足元(居なければ前方)へ放物線で投げる。着弾で 焼夷弾=火炎瓶の床 / 凍結弾=冷気 / 衝撃弾=範囲の当たり1回(社長「衝撃弾も焼夷弾みたいに飛んで」2026-12-05)。
      const from = { x: p.x + p.width / 2, y: p.y + p.height - 4 };
      const near = nearestAimable(p, aimable);
      const t0 = lobTarget(from, near ? { x: near.x + near.width / 2, y: near.y + near.height } : null, p.lastDirection);
      const t = clampGroundPoint(t0.x, t0.y);
      spendOneRound(gun.id);
      shotFx(gun, p, { x: t.x - from.x, y: t.y - from.y }, true, GLOW_R_XS);
      lobs = [...lobs, { id: `wt-lob-${++fieldSeq}`, tech, gunKey: c.gunKey, sx: from.x, sy: from.y, tx: t.x, ty: t.y, at: gt, landAt: gt + WT_LOB_FLIGHT_MS, dmg: oneShotDamage(gun, p, gt) }];
      return true;
    }
    case 'meteor-drop': {
      // 今の狙いのサークル(PHILL と同じレティクル)の所へ、遅れて隕石。半径は積んだ時に確定(爆風拡大の倍率込み=印と同じ値)。
      // 落とす所=見えている一番近い敵の位置(社長の意図・2026-12-05)。居なければ今の狙いのサークル。
      const pc = playerCenter(p);
      const r = WT_METEOR_DROP_RADIUS_PX * wsBlastRadiusMult(p, gun.key);
      const mNear = nearestAimable(p, aimable);
      const mAt = mNear ? clampGroundPoint(mNear.x + mNear.width / 2, mNear.y + mNear.height / 2) : { x: pc.x + p.phillReticleDX, y: pc.y + p.phillReticleDY };
      const ok = useGameStore.getState().queueSignalMeteor(mAt.x, mAt.y, r, WT_METEOR_DROP_DELAY_MS, WT_METEOR_DROP_DAMAGE_MULT);
      if (!ok) return false;
      spendOneRound(gun.id);
      shotFx(gun, p, { x: 0, y: -1 }, true, GLOW_R_XS);
      playSfx('grenade-launcher-fire', 0.9);
      return true;
    }
    case 'black-hole': {
      // 前方(一番近い敵の方・居なければ向いている方)へ出て留まる塊。引き寄せと触れている敵の当たりは塊弾の進行(newGunsTick)が持つ。
      // 留まる所=見えている一番近い敵の所(射程まで・近い時は WT_BLACK_HOLE_FORWARD_PX)。出ていく速さは今のまま(距離に比例して長く)。
      const pc = playerCenter(p);
      const sx = pc.x + dir.x * BLOB_MUZZLE_PX, sy = pc.y + dir.y * BLOB_MUZZLE_PX;
      const bNear = nearestAimable(p, aimable);
      const bDist = bNear ? Math.hypot(bNear.x + bNear.width / 2 - pc.x, bNear.y + bNear.height / 2 - pc.y) : WT_BLACK_HOLE_FORWARD_PX;
      const bReach = Math.max(WT_BLACK_HOLE_FORWARD_PX, Math.min(Math.max(WT_BLACK_HOLE_FORWARD_PX, range), bDist));
      const bTravel = Math.max(0, bReach - BLOB_MUZZLE_PX);
      const bBase = Math.max(1, WT_BLACK_HOLE_FORWARD_PX - BLOB_MUZZLE_PX);
      const ok = blackHoleFn(gt, sx, sy, dir.x, dir.y, {
        travelPx: bTravel, travelMs: Math.round(WT_BLACK_HOLE_TRAVEL_MS * Math.max(1, bTravel / bBase)), lifeMs: WT_BLACK_HOLE_LIFE_MS,
        pullRadius: WT_BLACK_HOLE_PULL_RADIUS_PX, pullMult: WT_BLACK_HOLE_PULL_MULT,
      });
      if (!ok) return false;
      spendOneRound(gun.id);
      shotFx(gun, p, dir, true, GLOW_R_XS);
      playSfx('heavy-impact', 0.45, undefined, 0.7);
      return true;
    }
    case 'meteor': {
      // 自分の周り 360° へ光弾を打ち上げ、WT_METEOR_FLIGHT_MS 後に輪の上へ均等に落ちる(星弓の360度均等固定版)。
      const foot = { x: p.x + p.width / 2, y: p.y + p.height - 4 };
      const hand = gunTechHandPoint(p);
      const dmg = oneShotDamage(gun, p, gt);
      spendOneRound(gun.id);
      shotFx(gun, p, { x: 0, y: -1 }, true, GLOW_R_XS);
      playSfx('homing-lock', 0.6, undefined, 1.3);
      // 輪の半径=見えている一番近い敵までの距離(足元から・射程まで)・1発目はその敵の方(敵が離れていても降る)。
      const sNear = nearestAimable(p, aimable);
      const sDx = sNear ? sNear.x + sNear.width / 2 - foot.x : 0, sDy = sNear ? sNear.y + sNear.height / 2 - foot.y : 0;
      const ringR = meteorRingRadius(sNear ? Math.hypot(sDx, sDy) : null, range);
      const pts = meteorRingPoints(foot.x, foot.y, sNear ? { x: sDx, y: sDy } : p.lastDirection, undefined, ringR);
      const castSeed = fieldSeq;
      stars = [...stars, ...pts.map((q, i) => {
        const t = clampGroundPoint(q.x, q.y);
        // 落ちる時刻を発ごとに時計回りで 0〜100ms ずらす(印はその発の着弾の瞬間に消え、当たりもその発の時刻で出る)。
        return { id: `wt-star-${++fieldSeq}`, fromX: hand.x, fromY: hand.y, x: t.x, y: t.y, at: gt, landAt: gt + WT_METEOR_FLIGHT_MS + meteorLandDelayMs(i, pts.length, castSeed), dmg, gunKey: c.gunKey, pushFromX: foot.x, pushFromY: foot.y };
      })];
      return true;
    }
    case 'gaze': {
      // アイレーザーの照射を、太さ・届く距離・威力を技の倍率にして1回(照射の長さは通常と同じ)。溜めは技の溜めで済んでいるので、すぐ照射に入る。
      // 照射の途中なら、その照射を凝視へ切り替える(社長指示2026-12-05): 今の射線の向きから続け(跳ばない)、照射の時計は凝視の分を頭から。
      const pc = playerCenter(p);
      const gz = gazeBeamParams(EYE_LASER_HALFWIDTH, gunEffectiveRangePx(gun, p), gunShotBaseDamage(gun, p, gt));
      const near = nearestAimable(p, aimable, gz.range);
      const liveGun = useGameStore.getState().player.weapons.find(w => w.id === gun.id);
      const liveBeam = useGameStore.getState().eyeLaserBeam;
      const continued = liveGun?.eyeLaserPhase === 'firing' && !!liveBeam;
      const ang = continued && liveBeam
        ? Math.atan2(liveBeam.by - liveBeam.ay, liveBeam.bx - liveBeam.ax)
        : near ? Math.atan2(near.y + near.height / 2 - pc.y, near.x + near.width / 2 - pc.x) : Math.atan2(dir.y, dir.x);
      useGameStore.setState(s => ({
        player: {
          ...s.player,
          weapons: s.player.weapons.map(w => (w.id === gun.id ? {
            ...w, magazine: Math.max(0, (w.magazine ?? 0) - 1), eyeLaserPhase: 'firing' as const, eyeLaserPhaseAt: gt,
            eyeLaserTargetId: near?.id, eyeLaserPulseDamage: gz.pulseDamage, eyeLaserEndedAt: undefined, eyeLaserGaze: true,
            eyeLaserGazeSwitchAt: continued ? gt : undefined,
          } : w)),
        },
      }));
      useGameStore.getState().setEyeLaserBeam({ ax: pc.x, ay: pc.y, bx: pc.x + Math.cos(ang) * gz.range, by: pc.y + Math.sin(ang) * gz.range });
      gazeStart = { angle: ang, continued };
      shotFx(gun, p, { x: Math.cos(ang), y: Math.sin(ang) }, true, GLOW_R_XS);
      useGameStore.getState().triggerShake(160, undefined, -Math.cos(ang), -Math.sin(ang));
      useGameStore.getState().triggerKick(7, 220, -Math.cos(ang), -Math.sin(ang), 0.25); // 照射の出だしの小さな押し込み(描画のみ)
      return true;
    }
    case 'step-shot': {
      // 一番近い敵へ1発 → その敵を中心に時計回りへ回り込む(加減速・その間は無敵)→ 着いた所でもう1発(弾倉は最初の1発だけ使う)。
      const near = nearestAimable(p, aimable);
      const shots = buildTechShots(gun, p, dir, gt, { tag: 'st0' });
      spendOneRound(gun.id);
      shots.forEach(s => useGameStore.getState().addProjectile(s));
      shotFx(gun, p, dir, true);
      const pc = playerCenter(p);
      move = {
        kind: 'step', at: gt, durMs: WT_STEP_MS, gunId: gun.id, gunKey: c.gunKey,
        plan: stepShotPlan(pc, near ? { x: near.x + near.width / 2, y: near.y + near.height / 2 } : null, p.lastDirection),
        targetId: near?.id ?? null,
      };
      playSfx('katana-dash', 0.55, undefined, 1.25);
      // 出始めスロー→加速(社長指示2026-12-05・名指し): 回り込みの前半で等速へ戻る(着地の後に残さない)。
      { const sl = stepShotSlow(WT_STEP_MS); useGameStore.getState().triggerTimeSlow(sl.scale, sl.durationMs, sl.holdMs); }
      { const v0 = stepShotVelocity(move.plan, 0.25, WT_STEP_MS); const l0 = Math.hypot(v0.vx, v0.vy) || 1; pushFx('step-kick', pc.x, p.y + p.height, gt, { dx: v0.vx / l0, dy: v0.vy / l0 }); } // 踏み出しの砂埃(絵だけ)
      stepMove(gt);
      return true;
    }
    case 'stay-gold': {
      // バク宙(加減速・無敵)。宙の間、真下の地面へ連射(着弾で小範囲)。宙の間だけスロー。
      // 見えている一番近い敵が居れば、その敵の方へ跳んで上を越え(着地は向こう側)、宙の間に真下へ撃ち込む(社長指示2026-12-05「ステイゴールドとか敵に向かって行かない」)。
      // 居なければ今まで通り向いている方の逆へバク宙。速さは今のまま(距離が伸びた分だけ宙が長い)。
      spendOneRound(gun.id);
      const gNear = nearestAimable(p, aimable);
      const plan = stayGoldPlan(playerCenter(p), gNear ? { x: gNear.x + gNear.width / 2, y: gNear.y + gNear.height / 2 } : null, p.lastDirection, range);
      move = { kind: 'stay-gold', at: gt, durMs: plan.airMs, gunId: gun.id, gunKey: c.gunKey, dir: plan.dir, dist: plan.dist, shot: 0, dmg: oneShotDamage(gun, p, gt) };
      if (gNear) useGameStore.setState(s => ({ player: { ...s.player, lastDirection: { x: plan.dir.x, y: plan.dir.y } } }));
      // 宙(gameTime)を 0.4 倍で見せる: 実時間で宙の2倍保ってから 0.15 秒で等速へ戻す(着地後にスローを残さない)。
      useGameStore.getState().triggerTimeSlow(WT_STAY_GOLD_SLOW_SCALE, plan.airMs * 2 + 150, plan.airMs * 2);
      playSfx('katana-dash', 0.7, undefined, 0.85);
      const foot = { x: p.x + p.width / 2, y: p.y + p.height };
      useGameStore.getState().spawnRing(foot.x, foot.y, 6, 46, 'rgba(240,226,190,0.8)', 3, 320, true); // 蹴った地面の輪
      stepMove(gt);
      return true;
    }
    default:
      return false;
  }
};

/**
 * 呪い殺すの花(絵だけ): 溜めの光が出た瞬間(0.15秒)から、そのときの足元の周りに咲き始める。
 * 溜めが消えた(動いた・被弾・技を出さずに離した)=ゆっくり萎む。技が出た=scatterCurseBloom が一瞬で散らす。
 */
const stepCurseBloom = (): void => {
  const now = Date.now();
  const c = charge;
  const live = !!c && !c.dead && c.tech === 'curse-kill' && now - c.pressAt >= WT_GLOW_DELAY_MS && !gunTechChargeExpired(c, now);
  const startAt = c ? c.pressAt + WT_GLOW_DELAY_MS : 0;
  if (live && (!curseBloom || curseBloom.startAt !== startAt)) {
    const p = useGameStore.getState().player;
    const seed = Math.floor(startAt) ^ 0x2c1b3c6d;
    curseBloom = { x: p.x + p.width / 2, y: p.y + p.height, startAt, endAt: null, fired: false, seed };
    curseFlowers = curseBloomFlowers(seed);
    return;
  }
  if (curseBloom && curseBloom.endAt === null && !(live && curseBloom.startAt === startAt)) curseBloom = { ...curseBloom, endAt: now };
  if (curseBloomDone(curseBloom, now)) { curseBloom = null; curseFlowers = []; }
};

/** 呪い殺すが出た瞬間: 咲いていた花が一瞬で散る(花びらの粒が外へ・花は約0.15秒で消える)。絵だけ。 */
const scatterCurseBloom = (): void => {
  const b = curseBloom;
  if (!b || b.endAt !== null) return;
  const now = Date.now();
  const g = useGameStore.getState();
  for (const f of curseFlowers) {
    const st = curseFlowerState(b, f, now);
    if (!st || st.alpha < 0.05) continue;
    // 花の頭(絵の高さ66px×大きさ×伸び の上の方)から、足元から外へ向かう粒。
    const hx = b.x + f.dx, hy = b.y + f.dy - 66 * f.scale * Math.min(1, st.rise) * 0.7;
    g.spawnBurst(hx, hy, f.variant % 2 === 0 ? '#c9a3d6' : '#e6d8b8', 7);
  }
  curseBloom = { ...b, endAt: now, fired: true };
};

/** 溜め斬りの踏み込みが着いた: 今の位置で斬る(絵の振り・音・当たりは store の gunTechChargeSlash)。 */
const fireSlashHit = (): void => {
  const sp = slashPending;
  if (!sp) return;
  slashPending = null;
  if (useGameStore.getState().player.health <= 0) return;
  techSwingVisAt = Date.now(); // 体が振る(近接の振りの絵だけ)
  const hit = useGameStore.getState().gunTechChargeSlash(sp.gunKey, sp.targetId);
  playSfx(hit ? 'slash-damage' : 'katana-dash', hit ? 1 : 0.7);
  if (hit) playSfx('heavy-impact', 0.5);
};

/** 一番近い狙える敵(中心どうしの距離・maxDist の外は無し)。 */
const nearestAimable = (p: Player, aimable: readonly import('../types/game').Enemy[], maxDist = Infinity): import('../types/game').Enemy | null => {
  const pc = playerCenter(p);
  let best: import('../types/game').Enemy | null = null;
  let bd = maxDist * maxDist;
  for (const e of aimable) {
    if (e.health <= 0) continue;
    const d = (e.x + e.width / 2 - pc.x) ** 2 + (e.y + e.height / 2 - pc.y) ** 2;
    if (d <= bd) { bd = d; best = e; }
  }
  return best;
};

/** 地面の点を行ける帯の内側へ(落ちる・燃える・凍る所が、プレイヤーが追えない所に出ない)。 */
const clampGroundPoint = (x: number, y: number): { x: number; y: number } => {
  try {
    const r = clampRectToPlayableArea(x - 1, y - 1, 2, 2, shieldPlayableCtx());
    return { x: r.x + 1, y: r.y + 1 };
  } catch { return { x, y }; }
};

/** 焼夷弾・凍結弾: 着弾したら床を置く。衝撃弾: 着弾した所で範囲の当たりを1回(雑魚は浮かせて技を止める・強個体/ボスは体勢5%)。 */
const stepLobs = (gameTime: number): void => {
  const landed = lobs.filter(l => gameTime >= l.landAt);
  if (landed.length === 0) return;
  lobs = lobs.filter(l => gameTime < l.landAt);
  const g = useGameStore.getState();
  for (const l of landed) {
    if (l.tech === 'impact-shot') {
      gunTechImpactAt(l.tx, l.ty, { radius: WT_IMPACT_RADIUS_PX, damage: l.dmg, lift: true, gunKey: l.gunKey });
    } else if (l.tech === 'incendiary') {
      // 火炎瓶の床を流用(燃える時間・延焼・当たりは火炎瓶と同じ・熟練度=その銃)。
      g.spawnGroundFire(l.tx, l.ty, undefined, undefined, l.gunKey as MasteryKey, undefined, WT_INCENDIARY_SPREAD_PX);
      pushFx('incendiary', l.tx, l.ty, gameTime, { r: WT_INCENDIARY_SPREAD_PX }); // 炎の舌・火の粉(pixi/gunTechFx.ts)
      playSfx('bomb', 0.45, undefined, 1.2);
    } else {
      frosts = [...frosts, { id: `wt-frost-${++fieldSeq}`, x: l.tx, y: l.ty, r: WT_FROST_RADIUS_PX, at: gameTime, until: gameTime + WT_FROST_LIFE_MS, nextTickAt: gameTime, dmg: Math.max(1, Math.round(l.dmg * WT_FROST_TICK_FRAC)), gunKey: l.gunKey }];
      pushFx('frost', l.tx, l.ty, gameTime, { r: WT_FROST_RADIUS_PX }); // 白い閃光・氷片(pixi/gunTechFx.ts)
      playSfx('skadi-ice', 0.6);
    }
  }
};

/** 凍結弾の冷気: WT_FROST_TICK_MS ごとに中の敵へダメージと鈍足(技は止めない・体勢値は削らない)。 */
const stepFrosts = (gameTime: number): void => {
  const g = useGameStore.getState();
  for (const f of frosts) {
    if (gameTime >= f.until || gameTime < f.nextTickAt) continue;
    g.gunTechBlast(f.x, f.y, f.r, f.dmg, f.gunKey, { lift: false, pushMult: 0, mode: 'plain', slow: { pct: WT_FROST_SLOW_PCT, ms: WT_FROST_SLOW_MS } });
    f.nextTickAt += WT_FROST_TICK_MS;
    if (f.nextTickAt <= gameTime) f.nextTickAt = gameTime + WT_FROST_TICK_MS; // 取りこぼした周期は捨てる
  }
  const alive = frosts.filter(f => gameTime < f.until);
  if (alive.length !== frosts.length) {
    for (const f of frosts) if (gameTime >= f.until) pushFx('frost-end', f.x, f.y, f.until, { r: f.r }); // 終わりに氷が砕ける(絵だけ)
    frosts = alive;
  }
};

/** 流星: 落ちた光弾から小範囲のダメージ+外向きの押し返し(§5 #3 の線=雑魚は技を止める・強個体/ボスは体勢値)。 */
const stepStars = (gameTime: number): void => {
  const landed = stars.filter(t => gameTime >= t.landAt);
  if (landed.length === 0) return;
  stars = stars.filter(t => gameTime < t.landAt);
  const g = useGameStore.getState();
  for (const t of landed) {
    pushFx('star', t.x, t.y, gameTime, { r: WT_METEOR_HIT_RADIUS_PX }); // 光柱・火花(pixi/gunTechFx.ts)
    g.gunTechBlast(t.x, t.y, WT_METEOR_HIT_RADIUS_PX, t.dmg, t.gunKey, { lift: false, pushMult: WT_METEOR_PUSH_MULT, pushFrom: { x: t.pushFromX, y: t.pushFromY }, chipKey: 'gun-tech-meteor' });
  }
  playSfx('bomb', 0.5, undefined, 1.25);
  g.triggerShake(200, undefined, 0, 1);
};

/** 動きの器(移動の経路=壁・木の刻み解決と行ける帯の clamp を通る)へ、この瞬間の速さを書く。無敵もこの間だけ伸ばす。 */
const writeTechLunge = (vx: number, vy: number): void => {
  const now = Date.now();
  useGameStore.setState(s => ({
    player: {
      ...s.player, lungeVx: vx, lungeVy: vy, lungeUntil: now + 150, lungeMs: 150, lungeShape: 'tech', lungeHoldUntil: 0,
      ...abilityInvulnPatch(s.player, now, 150),
    },
  }));
};
const stopTechLunge = (): void => {
  useGameStore.setState(s => (s.player.lungeShape === 'tech'
    ? { player: { ...s.player, lungeVx: 0, lungeVy: 0, lungeUntil: 0, lungeShape: undefined } }
    : {}));
};

/** ステップ撃ち・STAY GOLD の動き(gameTime の進みで速さを決める=スロー中も同じ道のり)。 */
const stepMove = (gameTime: number): void => {
  const m = move;
  if (!m) return;
  const st = useGameStore.getState();
  const p = st.player;
  if (p.health <= 0) { move = null; stopTechLunge(); return; }
  // 安全弁: 長さが数でない・0以下の動きは今すぐ終える(u が NaN のままだと終わらず、オート射撃を止めたまま残る)。
  const u = Number.isFinite(m.durMs) && m.durMs > 0 ? (gameTime - m.at) / m.durMs : 1;
  if (m.kind === 'stay-gold') {
    // 連射: 宙に上がってからの時刻ごとに、真下の地面へ1発(着弾で小範囲)。
    const times = stayGoldShotTimes(m.durMs);
    while (m.shot < times.length && gameTime - m.at >= times[m.shot]) {
      const gun = p.weapons.find(w => w.id === m.gunId);
      const foot = { x: p.x + p.width / 2, y: p.y + p.height };
      const pose = stayGoldPose(Math.max(0, Math.min(1, (gameTime - m.at) / m.durMs)));
      const last = m.shot === times.length - 1;
      const tr: GunTechTracer = { x: foot.x, y: foot.y, h: pose.h, at: gameTime, seq: m.shot, last };
      tracers = tracers.length >= TRACER_MAX ? [...tracers.slice(1), tr] : [...tracers, tr];
      if (gun) playSfx(gunFireSfxKey(gun.category, gun.key), 0.5);
      pushFx('gold', foot.x, foot.y, gameTime, { r: WT_STAY_GOLD_HIT_RADIUS_PX, h: pose.h + p.height * 0.5, last, dx: m.dir.x, dy: m.dir.y }); // 焦げ・火の粉・薬莢(pixi/gunTechFx.ts)
      st.gunTechBlast(foot.x, foot.y, WT_STAY_GOLD_HIT_RADIUS_PX, m.dmg, m.gunKey, { lift: false, pushMult: 0, mode: 'plain' });
      m.shot++;
    }
  }
  if (!(u < 1)) {
    move = null;
    stopTechLunge();
    if (m.kind === 'step') {
      // 着いた所でもう1発(同じ敵が居ればその敵へ・居なければ一番近い敵/前方)。弾倉は使わない。
      const p2 = useGameStore.getState().player;
      const gun = p2.weapons.find(w => w.id === m.gunId);
      if (gun) {
        const tgt = m.targetId ? useGameStore.getState().enemies.find(e => e.id === m.targetId && e.health > 0) : undefined;
        const pc = playerCenter(p2);
        let d = tgt ? { x: tgt.x + tgt.width / 2 - pc.x, y: tgt.y + tgt.height / 2 - pc.y } : aimDirection(p2, gunTechAimCandidates(useGameStore.getState().enemies));
        const l = Math.hypot(d.x, d.y) || 1;
        d = { x: d.x / l, y: d.y / l };
        buildTechShots(gun, p2, d, gameTime, { tag: 'st1' }).forEach(s2 => useGameStore.getState().addProjectile(s2));
        shotFx(gun, p2, d, true);
      }
      // 着地の砂埃と横すべりの跡(絵だけ)。向き=道筋の終わりの接線。
      const pl = m.plan;
      const ta = pl.kind === 'arc' ? pl.a0 + pl.dTheta : 0;
      const tdx = pl.kind === 'arc' ? -Math.sin(ta) : pl.dirX, tdy = pl.kind === 'arc' ? Math.cos(ta) : pl.dirY;
      pushFx('step-land', p2.x + p2.width / 2, p2.y + p2.height, gameTime, { dx: tdx, dy: tdy });
    } else {
      // 着地: 足元の土煙の輪。
      const foot = { x: p.x + p.width / 2, y: p.y + p.height };
      st.spawnRing(foot.x, foot.y, 8, 58, 'rgba(240,226,190,0.8)', 3, 360, true);
      playSfx('heavy-impact', 0.4, undefined, 1.2);
    }
    return;
  }
  const v = m.kind === 'step' ? stepShotVelocity(m.plan, Math.max(0, u), m.durMs) : stayGoldVelocity(m.dir, Math.max(0, u), m.durMs, m.dist);
  writeTechLunge(v.vx, v.vy);
};

/**
 * 全弾発射の対象の銃: 弾倉と予備弾を持ち、弾を撃ち出す銃(呪銃・スキャンセンサー=弾倉なし/アイレーザー・火炎放射器=弾を出さない/
 * PHILL・シグナルランチャー=自動で撃たない手動の銃 は飛ばす)。グラヴィティガン(塊弾)は対象(塊弾の撃ち方で出す)。
 */
export const fullBurstEligible = (w: Weapon): boolean =>
  !w.isMelee && !!w.ammoType && !w.noAmmo && !isManualOnlyGunKey(w.key) && (!w.nonProjectile || w.key === BLOB_WEAPON_KEY);

/** 全弾発射の対象の銃の並び(発動した銃→持っている銃の並び・対象外は除く)。 */
export const fullBurstTargetIds = (p: Player, gun: Weapon): string[] =>
  [gun, ...getGuns(p).filter(w => w.id !== gun.id)].filter(fullBurstEligible).map(w => w.id);

/** 全弾発射で撃てる銃が1つでもあるか(一括装填した後に弾倉に弾が残る銃がある)。無ければ技は出さない(空振りで待ちを使わない)。 */
export const fullBurstCanFire = (p: Player, gunId: string): boolean => {
  const gun = p.weapons.find(w => w.id === gunId);
  if (!gun) return false;
  const ids = fullBurstTargetIds(p, gun);
  const q = fullBurstReloadAll(p, ids);
  return ids.some(id => (q.weapons.find(w => w.id === id)?.magazine ?? 0) > 0);
};

/**
 * 離した瞬間に技を出せないか(true=普通の離しに戻す)。全技共通は gunTechReleaseBlocked(装填中・弾倉0なら出さない)。
 * 全弾発射だけは弾倉0・装填中でも出す(一括装填で装填を終わらせる)。撃てる銃が1つも無い時だけ出さない(社長裁定2026-12-05)。
 */
export const gunTechReleaseBlockedFor = (p: Player, gunId: string, tech: WeaponTechniqueKey): boolean => {
  const g = p.weapons.find(w => w.id === gunId);
  if (!g) return false;
  if (tech === 'full-burst') return !fullBurstCanFire(p, gunId);
  return gunTechReleaseBlocked({ noAmmoGun: !!g.noAmmo, reloading: isReloading(p, g.id), magazine: g.magazine ?? 0 });
};

/**
 * 全弾発射の「リロード済みとする」: ids の銃の弾倉を、通常のリロードと同じ式(refillWeaponMagazine・予備弾の減り方も同じ・
 * 無限弾の銃は予備弾を書き戻さない)で満たした Player を返す。予備弾を同じ種類で分け合う銃は並びの順に取る。装填中だった銃は装填を終える。
 */
export const fullBurstReloadAll = (p: Player, ids: readonly string[]): Player => {
  let q = p;
  for (const id of ids) {
    const w = q.weapons.find(x => x.id === id);
    if (!w) continue;
    const t = weaponAmmoTypeFor(w, q);
    const field = t ? AMMO_FIELD[t] : undefined;
    const filled = refillWeaponMagazine(w, q, weaponReloadReserve(w, q));
    // 弾が1発も動かなくても(予備0で弾倉に残りがある銃)、装填中なら装填は終わらせる=装填中のまま撃ち出しに加わらない。
    if (filled.moved <= 0) {
      if (q.reloadingWeaponId === id) q = { ...q, reloadingWeaponId: '', reloadEndsAt: 0 };
      continue;
    }
    q = {
      ...q,
      weapons: q.weapons.map(x => (x.id === id ? filled.weapon : x)),
      ...(w.infiniteAmmo || !field ? {} : { [field]: filled.reserve }),
      ...(q.reloadingWeaponId === id ? { reloadingWeaponId: '', reloadEndsAt: 0 } : {}),
    };
  }
  return q;
};

/** 構えている銃を持ち替える(HUD の武器アイコンも切り替わる)。錬金砲から離れたら育てた石を消す(弾切れの自動切替と同じ後始末)。 */
const burstSwitchTo = (id: string): void => {
  useGameStore.setState(s => {
    if (s.player.activeWeaponId === id) return {};
    const prev = s.player.weapons.find(w => w.id === s.player.activeWeaponId);
    const next = s.player.weapons.find(w => w.id === id);
    const leavingAlchemy = prev?.key === ALCHEMY_WEAPON_KEY && next?.key !== ALCHEMY_WEAPON_KEY;
    return {
      player: { ...s.player, activeWeaponId: id },
      ...(leavingAlchemy ? { enemies: s.enemies.map(e => ((e.alchemyStoneStage ?? 0) > 0 ? { ...e, alchemyStoneStage: undefined } : e)) } : {}),
    };
  });
};

/** 撃ち終わり・中断: 発動した銃へ持ち戻す(撃ち尽くした銃は、構えた時に通常どおり装填に入る=autoSwitchIfDry / startReload)。 */
const endBurst = (): void => {
  const b = burst;
  burst = null;
  if (!b) return;
  if (useGameStore.getState().player.weapons.some(w => w.id === b.homeId)) burstSwitchTo(b.homeId);
};

/** 並びの今の銃から、弾倉に弾が残っている銃まで進める(無ければ order の外=撃ち終わり)。 */
const burstSkipEmpty = (b: BurstQueue): Weapon | undefined => {
  const p = useGameStore.getState().player;
  while (b.idx < b.order.length) {
    const g = p.weapons.find(w => w.id === b.order[b.idx]);
    if (g && (g.magazine ?? 0) > 0) return g;
    b.idx++;
  }
  return undefined;
};

/** 全弾発射の1発(その銃の通常の1回の射撃: 散弾なら粒の全部・二丁なら2発・グレネードは転がり・ロケットは溜め・塊弾は塊)。撃てたら true。 */
const fireBurstRound = (gun: Weapon, dir: { x: number; y: number }, gameTime: number, seq: number): boolean => {
  const p = useGameStore.getState().player;
  if (gun.key === BLOB_WEAPON_KEY) {
    if (!blobShotFn(gameTime, dir.x, dir.y)) return false;
    spendOneRound(gun.id);
    return true;
  }
  const roll = GLAUNCHER_ROLL_DETONATE_PX[gun.key ?? ''];
  let shots = buildTechShots(gun, p, dir, gameTime, { tag: `fb${seq}`, extra: roll !== undefined ? { rollDetonatePx: roll, traveledPx: 0 } : undefined });
  if (gun.key === ROCKET_WEAPON_KEY) shots = shots.map(s => ({ ...s, rocketLaunchSpeed: s.speed, speed: 0, rocketChargeUntil: gameTime + ROCKET_CHARGE_MS }));
  spendOneRound(gun.id);
  shots.forEach(s => useGameStore.getState().addProjectile(s));
  shotFx(gun, p, dir);
  return true;
};

/**
 * 全弾発射の撃ち出し(WT_BURST_INTERVAL_MS ごとに1発・gameTime)。銃を順に持ち替えながら弾倉が尽きるまで撃つ。
 * 狙いは毎発、画面に見えている一番近い敵(居なければ向いている方)。動いたら中断。終わり・中断で発動した銃へ戻す。
 */
const stepBurst = (gameTime: number, moveInput: boolean): void => {
  const b = burst;
  if (!b) return;
  if (moveInput || useGameStore.getState().player.health <= 0) { endBurst(); return; }
  while (burst === b && gameTime >= b.nextAt) {
    const gun = burstSkipEmpty(b);
    if (!gun) { endBurst(); return; }
    burstSwitchTo(gun.id);
    const st = useGameStore.getState();
    const dir = aimDirection(st.player, gunTechAimCandidates(st.enemies));
    if (!fireBurstRound(gun, dir, gameTime, b.seq++)) { b.idx++; continue; } // 撃てない銃は飛ばす(間隔は使わない)
    b.nextAt += WT_BURST_INTERVAL_MS;
    // 撃ち尽くしたら、その場で次の弾のある銃へ持ち替える(構えている銃が空のまま間が空かない)。無ければ撃ち終わり。
    const next = burstSkipEmpty(b);
    if (!next) { endBurst(); return; }
    burstSwitchTo(next.id);
  }
};

/** 衝撃弾の範囲の当たり(半径・1体ごとの量・浮かせるか・熟練度のキー)。 */
export interface GunTechImpactBlast { radius: number; damage: number; lift: boolean; gunKey: string }
/** 衝撃弾が着弾した(投げた弾の着弾=stepLobs から)。範囲の当たりと爆発の絵。 */
export const gunTechImpactAt = (x: number, y: number, b: GunTechImpactBlast): void => {
  const g = useGameStore.getState();
  g.spawnExplosionFx(x, y, b.radius);
  g.spawnRing(x, y, 8, b.radius * 1.2, 'rgba(255,214,150,0.85)', 4, 360, true);
  g.spawnGlow(x, y, GLOW_R_XS, 'rgba(255,200,120,', 200, true);
  playSfx('bomb', 0.6);
  g.gunTechBlast(x, y, b.radius, b.damage, b.gunKey, { lift: b.lift, pushMult: 0 });
};

/** 固定の種の擬似乱数(絵の揺らぎだけ・毎回同じ並び)。 */
const seeded = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** 地面撃ちの砂埃(9個・前側=画面の下側を多め・角度±0.3rad・大きさ・尺・濃さ・走る距離を揺らす)。 */
export const groundShotDust = (): { a: number; scale: number; ms: number; alpha: number; move: number }[] => {
  const r = seeded(0x9e3779b1);
  // 前側(下半分)6個・後ろ側(上半分)3個。
  return [0.25, 0.75, 1.25, 1.75, 2.25, 2.85, 3.75, 4.7, 5.6].map(b => ({
    a: b + (r() * 2 - 1) * 0.3,
    scale: 0.35 + r() * 0.4,
    ms: 420 + r() * 360,
    alpha: 0.6 + r() * 0.2,
    move: 50 + r() * 70,
  }));
};

/** 呪い殺す: 回っている弾の1つが爆ぜる(newGunsTick から・位置は弾の所)。i=何個目(絵の大きさ・粒の数を弾ごとに揺らす・当たりの半径は同じ)。 */
export const gunTechCurseBurstAt = (x: number, y: number, damage: number, gunKey: string, i = 0): void => {
  const g = useGameStore.getState();
  const r = seeded(0x5bd1e995 + i * 977);
  const k = 0.85 + r() * 0.3;
  g.spawnRing(x, y, 6, WT_CURSE_RADIUS_PX * 1.25 * k, 'rgba(232,178,90,0.9)', 3, 340, true);
  g.spawnBurst(x, y, '#e8b25a', 8 + Math.floor(r() * 7));
  g.spawnExplosionFx(x, y, WT_CURSE_RADIUS_PX * k);
  g.gunTechBlast(x, y, WT_CURSE_RADIUS_PX, damage, gunKey, { lift: true, pushMult: WT_CURSE_PUSH_MULT });
};

/** 呪い殺すの爆ぜる音: 2〜3発を同時に重ねる(社長「一気に」=遅らせない・音程だけ少し変えて厚くする)。 */
export const gunTechCurseBurstSfx = (n: number): void => {
  const layers = n >= 3
    ? [{ delayMs: 0, rate: 1, gain: 0.6 }, { delayMs: 0, rate: 0.88, gain: 0.45, maxMs: 500 }, { delayMs: 0, rate: 1.12, gain: 0.35, maxMs: 400 }]
    : [{ delayMs: 0, rate: 1, gain: 0.62 }, { delayMs: 0, rate: 0.9, gain: 0.42, maxMs: 500 }];
  playSfxLayers('bomb', layers);
};

/** テスト用: いまの溜め。 */
export const gunTechChargeForTest = (): GunTechCharge | null => charge;
/** テスト用: 使う弾の数の規則(§5 #2)。 */
export const gunTechRoundsUsed = (tech: WeaponTechniqueKey, magazine: number): number =>
  tech === 'full-burst' ? Math.max(0, magazine) : gunTechUsesAmmo(tech) ? 1 : 0;

/**
 * 技と同じ離しでカウンターの窓が開いていた時(§5 #5 訂正・社長「技は発動するよ そこにカウンターした時の効果も乗る 見た目だけカウンターをスキップする」):
 * 近接の振りを今まで通り出して、カウンターの成立・打ち返し・ダメージ・文字・止めはそのまま通す。振りの絵と動作(踏み込み)だけ描かない。
 */
export const gunTechCounterSwing = (): void => {
  const gs = useGameStore.getState();
  if (!gs.beginMeleeSwing()) return;
  useGameStore.setState(s => ({ player: { ...s.player, meleeSwingHiddenAt: s.player.meleeSwingAt, lungeUntil: 0, lungeVx: 0, lungeVy: 0 } }));
};

/**
 * 入力の離しから呼ぶ1本(タッチ・PC・パッドで同じ)。技が出た(または溜めが消えて何も出さない)離しなら true=呼び手はこの離しの他の働きを全部止める。
 * 技と同じ離しでカウンターの窓が開いていた時は、見た目なしの振りを出す(gunTechCounterSwing)。
 */
export const gunTechReleaseHandled = (): boolean => {
  const r = gunTechReleaseUp();
  if (r.kind === 'normal') return false;
  if (r.counter) gunTechCounterSwing();
  return true;
};

// DEV だけ: ヘッドレスで溜めの光を撮るための窓口(window.__gameStore と同じ作法・本番では付かない)。
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __gunTech?: unknown }).__gunTech = { gunTechPressDown, gunTechReleaseHandled, getGunTechView, gunTechStayGoldPose };
}
