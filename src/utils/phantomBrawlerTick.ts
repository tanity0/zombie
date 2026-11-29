// research/BRAWLER_PHANTOM.md §4・§9-1: 格闘の幻影(拳鬼)の格闘を1tick進める(幻影専用に書く部分)。
//
// 状態機械はプレイヤーと同じ純関数(utils/brawler.ts)。★つながる道(research/BRAWLER.md §19: 道の表・当たった時だけ・取り消しの受付)も
// プレイヤーと同じ純関数(brawlerTechAllowed → brawlerRouteAllows)を読む。台本1〜5の取り消しは表の上・台本7と台本6の1手目は待機から。
// 予備動作(80ms)は「受付の内に決めた時点で成立」=明けて出す時(stepPrep → startTech)に受付を引き直さない(§19-2)。
// 当たりの相手はプレイヤー(と形に入った守護霊・英雄)で、
// 当たった後の解決(盾・カウンター・会心・致命・damagePlayer・体勢)は汎用の幻影の近接と同じ1本
// (phantomTick.landPhantomMeleeOnPlayer)を呼び手から受け取る(循環 import を作らない)。
//
// 対人の規則は今の幻影のまま(社長指示2026-11-10「他の幻影と同じ仕様」): 被弾無敵=近接は互いに無視・遠隔は守る /
// 対人ダメージ ×0.2 / パリィ=窓モデル(格闘の幻影の窓は構えの間だけ開く) / 体勢=対人体勢。
// ★赤い予告は付けない(社長裁定2026-11-10「幻影と同じ配線なので、赤い予告がないならないで、そのままでいい。」)。
import type { Enemy, Player, Projectile } from '../types/game';
import type { BrawlerState, BrawlerTechKind, BrawlerMoveKey } from './brawlerTypes';
import * as BR from './brawler';
import { brawlerProration, brawlerStageMoveKey, brawlerKickMoveKey, brawlerComboDamageMultOnHit } from './brawlerCombo';
import { brawlerSpeedDamageMult, brawlerTimeKeeperDiscount, brawlerOverclockRefunds, brawlerComboEnded } from './brawlerSkills';
import {
  createPhantomBrawlerMind, decidePhantomBrawler, notePlayerStrike, phantomBrawlerBreath, pbInterruptScript, pbSecretAfterLeap, pbOnLeapJumped, pbOnLeapDone, PB_LEAP_FOLLOW_P, pbOnShukuchi, pbUndoStamps,
  pbScriptFinisherKiko, type PhantomBrawlerMind, type PbUndo,
} from './phantomBrawlerAi';
import type { PbTechVariant } from './phantomBrawlerAi';
import { kenkiPrepDue, kenkiPrepStart, type KenkiPrep } from './kenkiPrep';
import { kenkiAccDecAlong, kenkiGuardKbActive, kenkiGuardKbVector, kenkiNewGuardReceive, kenkiGuardCounterKikoDue, KENKI_GUARD_KB_MS } from './kenkiGuardKb';
import { BRAWLER_GUARD_COUNTER_KIKO_MULT } from './brawlerGuard';
import { brawlerCounterMasterReply, brawlerCounterKikoAfterShot, BRAWLER_CM_KIKO_SHOTS as BRCM_KIKO_SHOTS } from './brawlerCounterMaster'; // ★カウンターマスター(格闘): 受けた直後の自動の反撃(プレイヤーと同じ純関数)
import {
  kenkiBulletRetreatRoll, kenkiBulletRetreatDue, kenkiRetreatReady, kenkiRetreatStop, kenkiRetreating, kenkiRetreatDirNow, kenkiRetreatCanCover, kenkiBulletRepick,
} from './kenkiRetreat';
import { BRAWLER_LEVER_GUARD_PUSH_PX, BRAWLER_LEVER_GUARD_PUSH_MS, BRAWLER_LEVER_GUARD_STOP_MS, leverGuardDirOk } from './brawlerLeverGuard';
import { bulletEtaMs, bulletPlanRates, phantomBulletLungeDir, pickBulletPlan, type BulletPlan } from './phantomLunge';
import { BULLET_MOVE_KEYS } from './moveReaction';
import { isPhantomTargetBullet } from './weaponUtils';
import { distToBandRect } from './geometry';
import { hitThirdParties } from './heroBlast';
import { HUMAN_REACTION_MS } from './bossSkeleton';
import { PVP_DAMAGE_SCALE } from './phantomScript';
import {
  useGameStore, huntingMeleeRadius, playerMoveStatMult, skillLevel, PLAYER_KNOCKBACK_SPEED, isCounterActive, enqueueBrawlerSfx, KNOCKBACK_SPEED, KNOCKBACK_DURATION,
  ENEMY_ATTACK_SPEED_MULT, PUMPKIN_CROUCH_MS, PUMPKIN_EXPLOSION_RADIUS, pumpkinRecoverMs, groundJumpAirMsRaw, leverGuardCount, leverGuardFx,
} from '../store/gameStore';
import { groundJumpStep, groundJumpStartCrouch, groundBlastCircleHits } from './groundJump';
import { kenkiLeapEligible, kenkiLeapReadyAt, kenkiNoteHit, kenkiUnderFire, kenkiLeapCrouchMs } from './kenkiLeap';
import type { PlayerProfile } from './playerTraits';
import {
  kenkiNewCounter, kenkiShukuchiShouldFire, kenkiShukuchiReadyAt, kenkiShukuchiCandidates, kenkiShukuchiPick,
} from './kenkiShukuchi';
import { GLOW_R_M, GLOW_R_S } from './glowTiers';
import { brawlerMobHitStage, brawlerMobHitStomp, brawlerMobHitKick, brawlerMobKbForPlayer, type BrawlerMobHit } from './brawlerMobEquiv';

/** 格闘のレベル(技ポイントの上限の段)。記録のサブのレベル(無ければ1)。 */
export const phantomBrawlerLevelOf = (e: Enemy): number => Math.max(1, Math.min(3, e.phantomBuild?.subWeaponLevels?.brawler ?? 1));
/**
 * 格闘のダメージの土台に使うLv(社長指示2026-11-29「孫悟空 はい」)。孫悟空(kenkiLv を持つ)は自分の段で決める:
 * 段1〜2=格闘Lv1 / 段3〜4=Lv2 / 段5=Lv3。それ以外は記録の格闘のLv(phantomBrawlerLevelOf)。技ポイントの上限には使わない。
 */
export const kenkiBrawlerDamageLevel = (kenkiLv: number): number => (kenkiLv >= 5 ? 3 : kenkiLv >= 3 ? 2 : 1);
export const phantomBrawlerDamageLevelOf = (e: Enemy): number =>
  e.kenkiLv !== undefined ? kenkiBrawlerDamageLevel(e.kenkiLv) : phantomBrawlerLevelOf(e);
/**
 * ストライカーの素手 ×1.5(gameStore.strikerMeleeMult の格闘の枝と同じ決まり=ストライカー職で格闘中)。
 * 疑似プレイヤーは格闘を外して作るので strikerMeleeMult は弾切れの判定へ落ちる=ここで同じ決まりを当てる
 * (research/BRAWLER_PHANTOM.md §5-3 の案1)。
 */
export const phantomBrawlerStrikerMult = (cls: string | undefined): number => (cls === 'rogue' ? 1.5 : 1);

/** 格闘の幻影の実行時の持ち越し(PhantomTickState.brawler)。 */
export interface PhantomBrawlerRuntime {
  mind: PhantomBrawlerMind;
  /** 踏み込みの器(詰め・跳び・蹴り・掌底・ステップ)。gameTime 基準。 */
  move: { dx: number; dy: number; dist: number; startAt: number; ms: number; holdUntil: number; shape: 'accel' | 'decel' | 'accdec' } | null;
  /** 弾ごとに1回決めた対処。'retreat'=下がってガード(§16-10)。 */
  bulletPlans: Map<string, BulletPlan | 'done' | 'retreat'>;
  /** 間合いに入った時刻(gameTime・外なら null)。 */
  reachSince: number | null;
  /** 最後に見た幻影の被弾(Enemy.lastHit)。 */
  lastHitSeen: number;
  /** 縮地(§14): 前に見たカウンターの時刻(1回のカウンターで1回まで)と、次に縮地してよい時刻(gameTime)。 */
  lastCounterSeen: number;
  shukuchiReadyAt: number;
  /** 跳びかかり(§15): 次に使えるまで(gameTime)と、最近の被弾の時刻(撃たれ続けているか)。 */
  leapReadyAt: number;
  hitTimes: number[];
  /** 技の予備動作(§16-5・拳鬼だけ)。null=していない。描画には Enemy.gpBrawlerPrep で見せる。 */
  prep: KenkiPrep | null;
  /** 最後に見た「近接で食らった」打刻(Enemy.gpMeleeHurtAt・食らっても技ポイントが貯まる=§16-8)。 */
  lastMeleeHurtSeen: number;
  /** 最後に見た「構えで近接を受けた」時刻(拳鬼が大きく下がる=§16-9。1回の受けで1回まで)。 */
  lastGuardKbSeen: number;
  /** 構えで受けて下がっている締め切り(gameTime)。下がり切るまで次の行動を始めない(途中で止めない=慣性・検収監査2026-11-10)。 */
  guardKbUntil: number;
  /** 最後に見た「レバーガードで受けた」打刻(Enemy.gpLeverGuardAt・§16-10)。1回の受けで1回だけ小さく押され、絵と音を出す。 */
  lastLeverGuardSeen: number;
  /** 予備動作を始めた判断が書いた「使った」打刻の、書く前の値(取り消されたら巻き戻す)。 */
  prepUndo: PbUndo | null;
  /** 予備動作を始めた気功が、台本(2・3)の締めの気功か(決めた時点で決める=溜めの間に台本が打ち切られても近接扱いのまま)。 */
  prepFinisherKiko: boolean;
  /** 締めの気功として出した気功の、行動の始まりの時刻(BrawlerState.startAt)。判定を解く時に弾へ近接扱いの印を持たせる。 */
  finisherKikoStartAt: number;
  /** 予備動作を始めた気功が、構えの反撃の気功か(代金なし・払えるかを見ない・下がる動きを止めない)。 */
  prepCounterKiko: boolean;
  /** 反撃の気功として出した気功の、行動の始まりの時刻(BrawlerState.startAt)。判定を解く時に弾へ反撃の印(威力×1.5)を持たせる。 */
  counterKikoStartAt: number;
  /**
   * ★カウンターマスター(格闘)の気功の二連発(社長裁定2026-11-22): 反撃の気功の発数(1=通常・2=二連発)。構えの受けで決め、1発目を撃った時に読む。
   * 2発目は予備動作なしで間を置いて撃つ(プレイヤーの予約 guardKiko{left} と同じ・brawlerCounterKikoAfterShot)。
   */
  counterKikoShots: number;
  /** 2発目の予約(at=撃つ時刻・Date.now・left=残りの発数)。null=無し。 */
  counterKikoFollow: { at: number; left: number } | null;
  /** 跳びかかりの溜めを始めた時刻(gameTime)。クールダウンは実際に跳んだ時に、この時刻から数えて使う。 */
  leapCrouchAt: number | null;
  /** ★予備動作を始めた技の派生(research/BRAWLER.md §36-1・踵落とし/蹴り上げ/土竜)。 */
  prepVariant?: PbTechVariant;
  /** ★土竜へ派生する時刻(壁時計・地割りの出だしの最初の60msの後=プレイヤーの入力の窓と同じ)。 */
  moguraAt?: number;
}
export const createPhantomBrawlerRuntime = (): PhantomBrawlerRuntime => ({
  mind: createPhantomBrawlerMind(), move: null, bulletPlans: new Map(), reachSince: null, lastHitSeen: 0,
  lastCounterSeen: 0, shukuchiReadyAt: 0, leapReadyAt: 0, hitTimes: [], prep: null, lastMeleeHurtSeen: 0, lastGuardKbSeen: 0,
  guardKbUntil: 0, lastLeverGuardSeen: 0, prepUndo: null, prepFinisherKiko: false, finisherKikoStartAt: -1, leapCrouchAt: null,
  prepCounterKiko: false, counterKikoStartAt: -1, counterKikoShots: 1, counterKikoFollow: null,
});

/** 予備動作を片付ける(終わった・取り消した の共通)。 */
const clearPrep = (rt: PhantomBrawlerRuntime, patch: Partial<Enemy>): void => {
  rt.prep = null; rt.prepUndo = null; rt.prepFinisherKiko = false; rt.prepCounterKiko = false;
  patch.gpBrawlerPrep = undefined;
};
/**
 * 予備動作を取り消す(技は出ない・ポイントは払わない)。気絶・拘束・浮き・紫・近接で殴られた・縮地・構えで受けて下がる(§16-5・§16-7)。
 * 技は出ていないので、決めた時点で書いた「使った」打刻(詰めの蹴り・気功の単発の「直前に出した」・秘奥義の1手目の印)も巻き戻す。
 */
export const phantomBrawlerCancelPrep = (rt: PhantomBrawlerRuntime | undefined, patch: Partial<Enemy>): boolean => {
  if (!rt?.prep) return false;
  pbUndoStamps(rt.mind, rt.prepUndo);
  clearPrep(rt, patch);
  return true;
};

export interface PhantomBrawlerCtx {
  phantom: Enemy;
  rt: PhantomBrawlerRuntime;
  player: Player;
  projectiles: readonly Projectile[];
  /** 疑似プレイヤー(記録のビルド)。無ければプレイヤー本人を土台にする。 */
  actor: Player;
  profile: PlayerProfile;
  t: number;
  nowMs: number;
  deltaTime: number;
  rand: () => number;
  patch: Partial<Enemy>;
  /** 素ダメージ(phantomBrawlerDamage=格闘のLvの土台×装備・スキル×育成。近接武器の damage は見ない)。 */
  baseDamage: number;
  /** 当たった後の解決(phantomTick.landPhantomMeleeOnPlayer を束ねた物)。 */
  land: (bcx: number, bcy: number, mult: number, o: {
    moveKey: string; sourceLabel: string; knockback?: 'none' | { speed: number; dirX: number; dirY: number; ms?: number }; onCountered: () => void;
    /** 範囲技(予告ありの着地の爆風)=プレイヤーの被弾無敵を守る。 */
    area?: boolean;
  }) => 'shield' | 'countered' | 'hit' | 'nodamage';
  /** 行き先を「立てる所」へ(障害物→行ける帯)。 */
  resolveMove: (nx: number, ny: number) => { x: number; y: number };
  /** 一番新しいカウンター成立の時刻(gameTime・近接の窓/構えの受け=gpParriedAt・弾の打ち返し=gpBulletParriedAt の新しい方)。縮地のきっかけ(§14)。 */
  counterAt?: number;
  /** 構えでプレイヤーの近接を受けた時刻(gameTime・gpParriedAt・弾の打ち返しは含めない)。拳鬼が大きく下がる(§16-9)。 */
  meleeCounterAt?: number;
  /** 縮地の音(呼び手が格闘の音の列へ積む)。 */
  shukuchiSfx?: () => void;
  label: string;
}

const edgeDist = (cx: number, cy: number, r: { x: number; y: number; width: number; height: number }): number => {
  const nx = Math.max(r.x, Math.min(cx, r.x + r.width));
  const ny = Math.max(r.y, Math.min(cy, r.y + r.height));
  return Math.hypot(cx - nx, cy - ny);
};
const unit = (x: number, y: number): { x: number; y: number } => {
  const l = Math.hypot(x, y);
  return l > 1e-6 ? { x: x / l, y: y / l } : { x: 1, y: 0 };
};

/** 相の登録(research/BRAWLER_PHANTOM.md §4-1): 行動中=技の最中 / 戻り=硬直 / 待機=追いかけ。 */
export const phantomBrawlerBossState = (s: BrawlerState | undefined, t: number): 'chase' | 'gp-brawler' | 'gp-brawler-recover' => {
  if (!s) return 'chase';
  if (s.secret) return 'gp-brawler';
  if (s.phase === 'idle') return 'chase';
  if (s.phase === 'tech' && s.tech === 'guard') return 'gp-brawler';
  const el = BR.brawlerElapsed(s, t);
  return s.resolved && el >= s.windupMs && !BR.brawlerInHitstop(s, t) ? 'gp-brawler-recover' : 'gp-brawler';
};

/** 戻りで固められている間、格闘の時計を止める(固まりの残りぶん止めを伸ばす=明けたら戻りの続きから)。 */
export const phantomBrawlerHoldClock = (s: BrawlerState, t: number, remainMs: number): BrawlerState => {
  if (remainMs <= 0 || s.phase === 'idle') return s;
  return BR.brawlerApplyHitstop(s, t, remainMs);
};

/** 出かかった行動を取り消す(紫・気絶・拘束・カウンター)。秘奥義なら秘奥義ごと(技ポイント0)。 */
export const phantomBrawlerCancelled = (s: BrawlerState): BrawlerState =>
  (s.secret ? BR.brawlerSecretEnd(s) : BR.brawlerCancel(s));

const setMove = (rt: PhantomBrawlerRuntime, dx: number, dy: number, ms: number, t: number, shape: 'accel' | 'decel' | 'accdec', holdMs = 0): void => {
  const dist = Math.hypot(dx, dy);
  rt.move = dist > 0.5 && ms > 0 ? { dx, dy, dist, startAt: t + holdMs, ms, holdUntil: t + holdMs, shape } : null;
};

/** 踏み込みの器を1tick進める(加速して最大速度のまま/初速最大→0)。障害物と行ける帯で止まる。 */
const stepMove = (c: PhantomBrawlerCtx): void => {
  const m = c.rt.move;
  if (!m) return;
  const { t } = c;
  if (t < m.holdUntil) return;
  const p0 = Math.max(0, Math.min(1, (t - c.deltaTime * 1000 - m.startAt) / m.ms));
  const p1 = Math.max(0, Math.min(1, (t - m.startAt) / m.ms));
  const along = (p: number): number => (m.shape === 'accdec' ? kenkiAccDecAlong(p) : m.shape === 'decel' ? 1 - (1 - p) * (1 - p) : p <= BR.BRAWLER_ACCEL_FRAC
    ? (p * p) / (2 * BR.BRAWLER_ACCEL_FRAC) / (1 - BR.BRAWLER_ACCEL_FRAC / 2)
    : (p - BR.BRAWLER_ACCEL_FRAC / 2) / (1 - BR.BRAWLER_ACCEL_FRAC / 2));
  const k = along(p1) - along(p0);
  if (k > 0) {
    const e = c.phantom;
    const x0 = c.patch.x ?? e.x, y0 = c.patch.y ?? e.y;
    const r = BR.sweepResolve(x0, y0, (m.dx / m.dist) * m.dist * k, (m.dy / m.dist) * m.dist * k, e.width, e.height, BR.BRAWLER_SWEEP_STEP_PX,
      rect => c.resolveMove(rect.x, rect.y));
    c.patch.x = r.x; c.patch.y = r.y;
    if (r.stopped) c.rt.move = null;
  }
  if (p1 >= 1) c.rt.move = null;
};

const pointCapOf = (e: Enemy): number => BR.brawlerPointCap(phantomBrawlerLevelOf(e));
const discountOf = (actor: Player) => (kind: BrawlerTechKind): number => brawlerTimeKeeperDiscount(kind, skillLevel(actor, 'time-keeper'));

/**
 * ★孫悟空のコンボの数(プレイヤーの「N HIT」に当たる数=自分の流れの当たり数 BrawlerState.flowHits)。この当たりで何発目になるか(1から)。
 * 流れが切れていれば(flowBrokenAt が立っている)1発目から。切る所は phantomBrawlerFlowBreak。
 */
export const phantomBrawlerComboLink = (s: Pick<BrawlerState, 'flowHits' | 'flowBrokenAt'>): number =>
  ((s.flowBrokenAt ?? 0) > 0 ? 0 : Math.max(0, s.flowHits ?? 0)) + 1;
/**
 * ★孫悟空の格闘のコンボ倍率(社長指示2026-11-28「幻影・孫悟空にもコンボ倍率」)。プレイヤーと同じ関数(brawlerComboDamageMultOnHit=min(2,1.1^n)・
 * n=この当たりの前までにつながっている数)。ダメージだけに掛ける(体勢値・押し・浮きの判定の量には掛けない=プレイヤーと同じ)。
 */
export const phantomBrawlerComboDamageMult = (s: Pick<BrawlerState, 'flowHits' | 'flowBrokenAt'>): number =>
  brawlerComboDamageMultOnHit(phantomBrawlerComboLink(s));
/**
 * ★孫悟空の流れを切る(連撃が途切れた=brawlerComboEnded・プレイヤーのハンティングの「連撃の途切れ」と同じ判定)。
 * 旧: 拳鬼の flowHits は一度も切れず、出てからの通算で数えていた(10ヒット補正が撤去されるまでは通算で補正が掛かっていた)。
 * 切れた後の次の当たりは brawlerFlowOnHit が 1 から数え直す。
 */
export const phantomBrawlerFlowBreak = (s: BrawlerState, t: number): BrawlerState =>
  (s.flowHits ?? 0) > 0 && !((s.flowBrokenAt ?? 0) > 0) && brawlerComboEnded(s, t) ? { ...s, flowBrokenAt: Math.max(1, t) } : s;

/** 段・技の当たりの量(素ダメージ×ストライカー×足の速さ×補正)。会心と対人の×0.2は land の側。コンボ倍率は strikePlayer の側(ダメージだけ)。 */
const strikeMultOf = (c: PhantomBrawlerCtx, s: BrawlerState, moveMult: number, secret = false): number =>
  moveMult * phantomBrawlerStrikerMult(c.actor.characterClass)
  * brawlerSpeedDamageMult(playerMoveStatMult(c.actor, c.t))
  * (secret ? 1 : brawlerProration(phantomBrawlerComboLink(s)));

/**
 * 押しの差し替え(research/BRAWLER_PHANTOM.md §4-8 の表)。small=押さなかった段(1・2・4段目)の小さな押し
 * (社長指示2026-11-10「どの攻撃も押さない攻撃でも多少押そう。少しずつズレた方が楽しい」→「ボスも拳鬼も」・§16-8)。
 * 速さ=プレイヤーの普通の押し×BRAWLER_SMALL_KB_MULT・向き=当てた向き。押しの長さは被弾の段の値のまま(damagePlayer)=
 * 被弾の「動けない」窓(moveLockMs)の内に収まる=動けない時間は増えない。
 */
const kbOf = (kind: 'none' | 'small' | 'builtin' | 'big', mult: number, dir: { x: number; y: number }): 'none' | { speed: number; dirX: number; dirY: number } | undefined =>
  kind === 'none' ? 'none' : kind === 'builtin' ? undefined
    : { speed: PLAYER_KNOCKBACK_SPEED * (kind === 'small' ? BR.BRAWLER_SMALL_KB_MULT : mult), dirX: dir.x, dirY: dir.y };
/**
 * ★段・大踏み潰し・飛び蹴りの押し=プレイヤーの格闘が雑魚に当たった時と同じ距離・同じ長さ(社長裁定2026-11-28「プレイヤーも幻影も格闘には雑魚と同じ扱いにしよう」・
 * utils/brawlerMobEquiv)。旧: プレイヤーの被弾の押し(460px/s・被弾の段の長さ)×段ごとの倍率で、大踏み潰しは雑魚の約2.5倍(183px/72px)飛んでいた。
 * 秘奥義・跳びかかり・構えの反撃は今どおり kbOf。
 */
const kbMob = (h: BrawlerMobHit, dir: { x: number; y: number }): 'none' | { speed: number; dirX: number; dirY: number; ms: number } =>
  brawlerMobKbForPlayer(h, dir, KNOCKBACK_SPEED, KNOCKBACK_DURATION);
// ---- 音(社長指摘2026-11-10「音の問題なのかな?拳鬼の攻撃間隔がやたら速い気がする」の是正) ----
// 旧: 振りが刃物の音('melee'=slash.mp3)で、被弾の音('player-damage')と中身が同じファイル=1発ごとに斬撃音が2回鳴っていた。
// 拳鬼の振り・当たりはプレイヤーの格闘と同じ音・同じ音量の考え方(gameStore の格闘の brawlerSfx の呼び方を写す)。プレイヤーの被弾音は変えない。
const brJit = (): number => 0.94 + Math.random() * 0.12; // 音程の揺らぎ(gameStore.brJitter と同じ幅・頭脳の乱数は使わない)
/** 振りの音。段=段ごとの音程 / 飛び蹴り / その他の技 / 秘奥義の1発。 */
const kenkiSwingSfx = (k: { stage: number } | { kick: number } | 'tech' | 'secret'): void => {
  if (k === 'tech') { enqueueBrawlerSfx('whip-swing', 0.5, 1.25 * brJit(), 140); return; }
  if (k === 'secret') { enqueueBrawlerSfx('whip-swing', 0.45, 1.5 * brJit(), 90); return; }
  if ('kick' in k) { enqueueBrawlerSfx('whip-swing', 0.55, (k.kick >= 3 ? 0.78 : 0.92) * brJit(), 160); return; }
  const st = Math.max(1, Math.min(5, k.stage));
  enqueueBrawlerSfx('whip-swing', st >= 4 ? 0.55 : 0.4, BR.BRAWLER_SWING_PITCH[st] * brJit(), 140);
};
/** 当たりの音(当たった時だけ)。段の音・蹴り(3発目は重い)・大叩き潰し。 */
const kenkiHitSfx = (k: { stage: number } | { kick: number } | 'stomp'): void => {
  if (k === 'stomp') { enqueueBrawlerSfx('brawler-hit', 1.0, 0.62 * brJit(), 260); return; }
  if ('kick' in k) {
    const big = k.kick >= BR.BRAWLER_KICK_MAX;
    const cue = BR.brawlerKickHitSfx(big, brJit()); // プレイヤーの飛び蹴りと同じ音(社長支給2026-11-11)
    enqueueBrawlerSfx(cue.key, cue.gain, cue.rate);
    return;
  }
  const cue = BR.brawlerStageHitSfx(k.stage, brJit()); // プレイヤーの通常攻撃と同じ音(1・2段目=パンチ/3〜5段目=重い打撃)
  enqueueBrawlerSfx(cue.key, cue.gain, cue.rate);
};

/** 段の押し: 普通の押しの段(3段目)=組み込み/それ以外(1・2・4段目=押さなかった段・'small')=小さな押し。 */
const stageKb = (kb: BR.BrawlerKb): 'small' | 'builtin' => (kb === 'normal' ? 'builtin' : 'small');

/**
 * 1発を当てる(形に掛かっていれば)。第三者(守護霊・英雄)にも同じ形で当てる。
 * 戻り: 体に触れたか(段のつながり・技ポイント)/カウンターされたか。
 */
const strikePlayer = (
  c: PhantomBrawlerCtx, s: BrawlerState, hit: boolean, shapeForThird: Parameters<typeof hitThirdParties>[0],
  moveMult: number, moveKey: string, kb: 'none' | { speed: number; dirX: number; dirY: number; ms?: number } | undefined,
  originX: number, originY: number, secret = false, area = false,
): { touched: boolean; countered: boolean; landed?: boolean; guarded?: boolean } => {
  const mult = strikeMultOf(c, s, moveMult, secret) * phantomBrawlerComboDamageMult(s); // コンボ倍率(秘奥義の中も掛ける=プレイヤーと同じ)
  hitThirdParties(shapeForThird, c.baseDamage * mult * PVP_DAMAGE_SCALE, c.phantom.id, 'guardian-phantom');
  if (!hit) return { touched: false, countered: false };
  let countered = false;
  const guardsBefore = leverGuardCount(useGameStore.getState().player);
  const r = c.land(originX, originY, mult, { moveKey, sourceLabel: `${c.label}の格闘`, knockback: kb, onCountered: () => { countered = true; }, area });
  // guarded=プレイヤーが格闘のレバーガードで受けた(research/BRAWLER.md §12-1c=体力は半分減るが浮かない)。
  // landed=本当に体力を削った「当たり」(構え・無敵・神モードで0ダメージだった時は false)。秘奥義の1手目・台本の「当たった」はこれで数える。
  //   ★レバーガードで防がれた攻撃は「当たっていない」扱い(検収監査2026-11-10・構えで受けられた時と同じ): 台本はそこで打ち切り・
  //   秘奥義の順番は進まない(1手目の蹴りをガードされたら秘奥義は出ない)。体力は半分減っているので、当たりの音・技ポイントは今どおり(touched)。
  const guarded = leverGuardCount(useGameStore.getState().player) !== guardsBefore;
  return { touched: r === 'hit' || r === 'nodamage', countered: countered || r === 'countered', landed: r === 'hit' && !guarded, guarded };
};

/**
 * ★浮かせる当たりでプレイヤーを浮かせる(research/BRAWLER.md §36-0・雑魚と同じ規則=brawlerJugglePush・store の launchPlayer)。
 * 体力を削った当たり(landed)だけ・レバーガードで受けたら浮かない(§12-1c)。スーパーアーマーの判定に渡す量=その当たりの量(対人の縮め込み)。
 */
// stopMs=★雑魚が同じ当たりで受ける止め(浮きの時計をその分止める=雑魚と同じ時計・社長裁定2026-11-28)。
const launchPlayerOnHit = (
  c: PhantomBrawlerCtx, s: BrawlerState, r: { landed?: boolean; guarded?: boolean }, move: BrawlerMoveKey, moveMult: number, stopMs = 0,
): void => {
  if (!r.landed || r.guarded) return;
  useGameStore.getState().launchPlayer(move, c.baseDamage * strikeMultOf(c, s, moveMult) * PVP_DAMAGE_SCALE, stopMs);
};
/** 弾への対処(弾ごとに1回だけ決める・人格の割合)。この tick で実行するもの。 */
type BulletAct = { kind: 'counter' } | { kind: 'dodge'; dirX: number; dirY: number } | { kind: 'retreat'; dirX: number; dirY: number; etaMs: number } | null;
const bulletAction = (c: PhantomBrawlerCtx, cx: number, cy: number, s: BrawlerState): BulletAct => {
  const radius = Math.max(c.phantom.width, c.phantom.height) / 2;
  const alive = new Set<string>();
  let act: BulletAct = null;
  const rates = bulletPlanRates(c.profile.moveReactions, BULLET_MOVE_KEYS);
  // 下がり(レバーガード・§16-10)の今の状態。下がっている最中は、その向きで受けられる弾かどうかを弾ごとに見る。
  const m = c.rt.mind;
  const idleNow = s.phase === 'idle' && !s.secret;
  const retreating = kenkiRetreating(m, c.t);
  const retreatDir = retreating
    ? kenkiRetreatDirNow(m, cx, cy, c.player.x + c.player.width / 2, c.player.y + c.player.height / 2) : null;
  for (const p of c.projectiles) {
    if (!isPhantomTargetBullet(p)) continue;
    alive.add(p.id);
    if (c.nowMs - p.createdAt < HUMAN_REACTION_MS) continue;
    let plan = c.rt.bulletPlans.get(p.id);
    if (plan === undefined) {
      if (bulletEtaMs(cx, cy, radius, p) === null) continue;
      plan = pickBulletPlan(rates, c.rand());
      // 3つ目の手(§16-10): 下がってガード。下がってよい時(待機・間隔が明けている)だけ引く=下がれない時に弾の対処を捨てない。
      if (idleNow && kenkiRetreatReady(m, c.t) && kenkiBulletRetreatRoll(c.rand())) plan = 'retreat';
      c.rt.bulletPlans.set(p.id, plan);
    }
    if (act || plan === 'done' || plan === 'take') continue;
    const etaNow = bulletEtaMs(cx, cy, radius, p);
    const bd = unit(p.direction.x, p.direction.y);
    if (retreating) {
      // ★下がっている最中に来た弾(検収監査2026-11-10): 向きが合い、下がりの間(延ばせる上限の内)に着くなら、下がりを続けてガードで受ける。
      //   どの手を引いていた弾でも同じ(構え・ステップを挟まず、歩いたまま受ける)。着弾が近づいたら頭脳へ渡して下がりを延ばす。
      if (leverGuardDirOk(retreatDir, bd) && kenkiRetreatCanCover(m, c.t, etaNow)) {
        if (etaNow !== null && kenkiBulletRetreatDue(etaNow)) {
          act = { kind: 'retreat', dirX: bd.x, dirY: bd.y, etaMs: etaNow }; c.rt.bulletPlans.set(p.id, 'done');
        }
        continue;
      }
      // 受けられない弾(向きが合わない・間に合わない): 「下がってガード」を選んでいたなら他の手を引き直す。頭脳は下がりをやめて返す/避ける。
      if (plan === 'retreat') { plan = kenkiBulletRepick(rates, c.rand()); c.rt.bulletPlans.set(p.id, plan); }
    } else if (plan === 'retreat') {
      // 着弾が近づいたら、弾の飛んできた向き(=撃ち主の側から離れる向き)へ下がり始める。
      if (etaNow === null || !kenkiBulletRetreatDue(etaNow)) continue;
      if (idleNow && kenkiRetreatReady(m, c.t)) {
        act = { kind: 'retreat', dirX: bd.x, dirY: bd.y, etaMs: etaNow }; c.rt.bulletPlans.set(p.id, 'done');
        continue;
      }
      // ★下がれない状態(攻撃中・間隔の中など): 他の手(構えで返す・ステップで避ける)を引き直す=何もせず食らわない。
      plan = kenkiBulletRepick(rates, c.rand()); c.rt.bulletPlans.set(p.id, plan);
    }
    if (plan === 'counter') {
      const eta = bulletEtaMs(cx, cy, radius, p);
      if (eta !== null && eta <= BR.BRAWLER_GUARD_MS) { act = { kind: 'counter' }; c.rt.bulletPlans.set(p.id, 'done'); }
    } else {
      const dir = phantomBulletLungeDir(cx, cy, radius, c.phantom.speed, BR.BRAWLER_STEP_PX, BR.BRAWLER_STEP_MS, p);
      if (dir) { act = { kind: 'dodge', dirX: dir.x, dirY: dir.y }; c.rt.bulletPlans.set(p.id, 'done'); }
    }
  }
  for (const id of [...c.rt.bulletPlans.keys()]) if (!alive.has(id)) c.rt.bulletPlans.delete(id);
  return act;
};

/** 通常の段を始める(詰め=相手の縁の手前へ・向き=相手へ)。 */
const startAttack = (c: PhantomBrawlerCtx, s0: BrawlerState): BrawlerState => {
  const { t, phantom, player } = c;
  const stage = BR.brawlerStageForPress(s0, t);
  const spec = BR.brawlerStageSpec(stage);
  const cx = phantom.x + phantom.width / 2, cy = phantom.y + phantom.height / 2;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const dir = unit(pcx - cx, pcy - cy);
  const s = { ...BR.brawlerStartAttack(s0, stage, t, s0.quickUntil > t), targetId: 'player', dirX: dir.x, dirY: dir.y, pressAt: c.nowMs };
  // 詰め: 相手の縁から BRAWLER_STANDOFF_PX 手前まで(最大 spec.dashPx)。
  const gap = edgeDist(cx, cy, player) - BR.BRAWLER_STANDOFF_PX;
  const go = Math.max(0, Math.min(spec.dashPx, gap));
  if (go > 0.5) setMove(c.rt, dir.x * go, dir.y * go, Math.max(1, spec.windupMs), t, 'accel');
  else c.rt.move = null;
  kenkiSwingSfx({ stage: spec.stage });
  return s;
};

/** 技を始める(値段を払い・秘奥義の順番を数える)。秘奥義が揃ったら秘奥義へ置き換える。 */
const startTech = (
  c: PhantomBrawlerCtx, s0: BrawlerState, kind: BrawlerTechKind,
  /** 予備動作の後に出す時: 決めた時刻(秘奥義の間隔を予備動作の分で切らさない)・決めた時点の取り消しの扱い・蹴りの何発目。 */
  /** counter=構えの反撃の気功(代金なし・技ポイントを動かさない・秘奥義の順番を数えない・下がる動きを止めない)。 */
  o?: { decidedAt: number; cancel: boolean; kickN: number; finisherKiko?: boolean; counter?: boolean },
  /** ★派生(research/BRAWLER.md §36-1): 踵落とし/蹴り上げ=3発目の蹴りをその形で出す・土竜=地割りを出して溜めの途中で派生する。 */
  variant?: PbTechVariant,
): BrawlerState => {
  const { t, phantom, player } = c;
  const cancel = o ? o.cancel : s0.phase === 'tech' && !(kind === 'kick' && s0.tech === 'kick');
  const kickN = o ? o.kickN : kind === 'kick' ? BR.brawlerNextKickN(s0, t) : 0;
  const at = o ? o.decidedAt : t;
  const counter = o?.counter === true;
  let s: BrawlerState;
  if (counter) {
    // ★反撃の気功(プレイヤーの構えと同じ規則): 払わない・返金の抽選もしない・秘奥義の順番(蹴り→潰し→気功→構え)も数えない(入力ではない)。
    //   構えで受けて下がる動き(rt.move)は止めない=下がりながら撃つ(慣性)。
    s = { ...BR.brawlerStartTech(s0, kind, t, kickN, cancel), pressAt: c.nowMs };
  } else {
    const heel = kind === 'kick' && variant === 'heel', up = kind === 'kick' && variant === 'kickup';
    const disc = discountOf(c.actor)(kind);
    const cost = heel ? BR.brawlerHeelCost(false, disc) : up ? BR.brawlerKickUpCost(false, disc) : BR.brawlerTechCost(kind, false, disc);
    const refund = brawlerOverclockRefunds(cost, skillLevel(c.actor, 'overclock'), c.rand);
    s = { ...BR.brawlerStartTech(s0, kind, t, kickN, cancel, heel, up), pressAt: c.nowMs, points: s0.points - (refund ? 0 : cost) };
    c.rt.moguraAt = kind === 'stomp' && variant === 'mogura' ? c.nowMs + BR.BRAWLER_MOGURA_IGNORE_MS : undefined;
    const step = BR.brawlerSecretStep(s0.secretProgress ?? 0, cancel ? at : (s0.secretLastEndAt ?? 0), kind, kickN, at);
    s = { ...s, secretProgress: step.progress };
    c.rt.move = null;
    // ★秘奥義が起動するのは台本6で狙っている時だけ(§16-7「秘奥義の暴発を止める」=台本2の 蹴り→潰し→気功 で順番が満ちても起動しない)。
    if (step.fire && c.rt.mind.secretPlan) return startSecret(c, s);
  }
  const cx = phantom.x + phantom.width / 2, cy = phantom.y + phantom.height / 2;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const dir = unit(pcx - cx, pcy - cy);
  s = { ...s, targetId: 'player', dirX: dir.x, dirY: dir.y };
  if (kind === 'kick') {
    const gap = edgeDist(cx, cy, player) - BR.BRAWLER_STANDOFF_PX;
    const go = Math.max(0, Math.min(BR.BRAWLER_KICK_RANGE, gap));
    const flightMs = BR.brawlerKickFlightMs(go);
    const chargeMs = kickN >= BR.BRAWLER_KICK_MAX ? BR.BRAWLER_KICK3_CHARGE_MS : 0;
    s = { ...s, windupMs: chargeMs + flightMs, kickChargeMs: chargeMs };
    setMove(c.rt, dir.x * go, dir.y * go, flightMs, t, 'accel', chargeMs);
  }
  if (kind === 'guard') c.patch.gpGuardUntil = s.guardUntil;
  // 締めの気功の印は、気功を決めた時点の値を行動へ持たせる(判定を解く時に台本の状態を見ない=途中で台本が打ち切られても近接扱いのまま)。
  if (kind === 'kiko' && o?.finisherKiko) c.rt.finisherKikoStartAt = s.startAt;
  if (kind === 'kiko' && counter) c.rt.counterKikoStartAt = s.startAt;
  kenkiSwingSfx(kind === 'kick' ? { kick: kickN } : 'tech');
  return s;
};

/**
 * 技を出す(頭脳が決めた時)。予備動作が付く技(気功・大叩き潰し・1発目の飛び蹴り)は予備動作を始めるだけ
 * (動かない・判定なし・まだ払わない)。予備動作の終わりに startTech が決めた時点の扱いで出す(§16-5)。
 */
const beginTech = (c: PhantomBrawlerCtx, s: BrawlerState, kind: BrawlerTechKind, variant?: PbTechVariant): BrawlerState => {
  const { t, phantom, player } = c;
  const cancel = s.phase === 'tech' && !(kind === 'kick' && s.tech === 'kick');
  const kickN = kind === 'kick' ? BR.brawlerNextKickN(s, t) : 0;
  const cx = phantom.x + phantom.width / 2;
  const pcx = player.x + player.width / 2;
  const prep = kenkiPrepStart(kind, kickN, t, cancel, pcx >= cx ? 1 : -1);
  if (!prep) return startTech(c, s, kind, undefined, variant);
  c.rt.prep = prep;
  c.rt.prepVariant = variant;
  c.rt.prepUndo = c.rt.mind.undo;
  // 台本(2・3)の締めの気功か(§16-8)は、ここ=決めた時点で決める。
  c.rt.prepFinisherKiko = kind === 'kiko' && pbScriptFinisherKiko(c.rt.mind);
  c.rt.move = null;
  c.patch.gpBrawlerPrep = { tex: prep.tex, dirX: prep.dirX };
  return s;
};

/**
 * ★構えの反撃の気功を始める(構えでプレイヤーの近接を受けた時・プレイヤーの構えと同じ規則・kenkiGuardCounterKikoDue)。
 * 撃ち方は通常の気功と同じ(腕上げの予備動作 → startTech → 判定で gpKiko → stepKiko)。差は「払わない・威力×1.5・技ポイントを動かさない」だけ。
 * 下がる動き(rt.move)は止めない=下がりながら腕を上げて撃つ。構えの窓(guardUntil)は技の間も残る(brawlerStartTech が引き継ぐ)=構えは時間いっぱい続く。
 * 撃った構えの印(guardKikoFor=guardSince)はここで付ける=予備動作が取り消されても、同じ構えでもう1発は出ない(プレイヤーの予約と同じ)。
 */
const beginCounterKiko = (c: PhantomBrawlerCtx, s0: BrawlerState, shots = 1): BrawlerState => {
  const { t, phantom, player } = c;
  c.rt.counterKikoShots = shots;
  c.rt.counterKikoFollow = null;
  const s: BrawlerState = { ...s0, guardKikoFor: s0.guardSince };
  const cancel = s.phase === 'tech';
  const prep = kenkiPrepStart('kiko', 0, t, cancel, player.x + player.width / 2 >= phantom.x + phantom.width / 2 ? 1 : -1);
  if (!prep) return startTech(c, s, 'kiko', { decidedAt: t, cancel, kickN: 0, counter: true });
  c.rt.prep = prep;
  c.rt.prepUndo = null; // 頭脳が決めた技ではない=巻き戻す打刻は無い
  c.rt.prepFinisherKiko = false;
  c.rt.prepCounterKiko = true;
  c.patch.gpBrawlerPrep = { tex: prep.tex, dirX: prep.dirX };
  return s;
};

/** 予備動作の一歩。終わった瞬間に技を出す(値段もその時に払う)。払えなければ出さない。 */
const stepPrep = (c: PhantomBrawlerCtx, s: BrawlerState): BrawlerState => {
  const p = c.rt.prep;
  if (!p) return s;
  const counter = c.rt.prepCounterKiko;
  if (!counter) c.rt.move = null; // 反撃の気功の予備動作は、構えで受けて下がる動きを止めない(下がりながら撃つ)
  if (c.player.health <= 0 || s.secret) { phantomBrawlerCancelPrep(c.rt, c.patch); return s; }
  if (!kenkiPrepDue(p, c.t)) return s;
  // 払えない=技は出ない(取り消しと同じ=打刻も巻き戻す)。反撃の気功は代金なし=払えるかを見ない。
  if (!counter && !BR.brawlerCanPay(s, p.kind, false, discountOf(c.actor)(p.kind))) { phantomBrawlerCancelPrep(c.rt, c.patch); return s; }
  const finisherKiko = c.rt.prepFinisherKiko;
  const variant = c.rt.prepVariant;
  clearPrep(c.rt, c.patch);
  c.rt.prepVariant = undefined;
  return startTech(c, s, p.kind, { decidedAt: p.at, cancel: p.cancel, kickN: p.kickN, finisherKiko, counter }, variant);
};

/** ステップ(100px・加速→減速・無敵なし)。 */
const startStep = (c: PhantomBrawlerCtx, s: BrawlerState, dirX: number, dirY: number): BrawlerState => {
  if (!BR.brawlerStepAllowed(s, c.t)) return s;
  const d = unit(dirX, dirY);
  setMove(c.rt, d.x * BR.BRAWLER_STEP_PX, d.y * BR.BRAWLER_STEP_PX, BR.BRAWLER_STEP_MS, c.t, 'decel');
  return BR.brawlerStepStart(s, c.t, c.nowMs);
};

// ---------------------------------------------------------------------------------------------
// 判定(前隙の終わり)
// ---------------------------------------------------------------------------------------------
const resolveAction = (c: PhantomBrawlerCtx, s: BrawlerState): BrawlerState => {
  const { t, phantom, player } = c;
  const cx = (c.patch.x ?? phantom.x) + phantom.width / 2, cy = (c.patch.y ?? phantom.y) + phantom.height / 2;
  const foot = { x: cx, y: cy + phantom.height / 2 - 6 };
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const pr = Math.max(player.width, player.height) / 2;
  const reach = huntingMeleeRadius(c.actor);
  const dir = unit(pcx - cx, pcy - cy);
  const cap = pointCapOf(phantom);
  const cancelOnCounter = (r: { countered: boolean }): BrawlerState | null => (r.countered ? phantomBrawlerCancelled(s) : null);

  if (s.phase === 'attack') {
    const spec = BR.brawlerStageSpec(s.stage);
    const mob = brawlerMobHitStage(spec.stage); // 雑魚が受ける押し・止め(押し・浮きの時計を揃える)
    let r: { touched: boolean; countered: boolean; landed?: boolean; guarded?: boolean };
    if (spec.shape === 'landing') {
      r = strikePlayer(c, s, edgeDist(foot.x, foot.y, player) <= BR.BRAWLER_LANDING_RADIUS,
        { kind: 'circle', cx: foot.x, cy: foot.y, r: BR.BRAWLER_LANDING_RADIUS }, spec.mult, 'brawler-s4',
        kbMob(mob, unit(pcx - foot.x, pcy - foot.y)), foot.x, foot.y);
    } else if (spec.shape === 'band') {
      const x0 = s.palmFromX ?? cx, y0 = s.palmFromY ?? cy;
      const travel = Math.max(BR.BRAWLER_PALM_MIN_REACH_PX, (cx - x0) * s.dirX + (cy - y0) * s.dirY);
      const x1 = x0 + s.dirX * travel, y1 = y0 + s.dirY * travel;
      const side = (pcx - x0) * -s.dirY + (pcy - y0) * s.dirX >= 0 ? 1 : -1;
      r = strikePlayer(c, s, distToBandRect({ x: pcx, y: pcy }, { x: x0, y: y0 }, { x: x1, y: y1 }, BR.BRAWLER_BAND_HALF_W) <= pr,
        { kind: 'capsule', fx: x0, fy: y0, tx: x1, ty: y1, hw: BR.BRAWLER_BAND_HALF_W }, spec.mult, 'brawler-s5',
        kbMob(mob, { x: -s.dirY * side, y: s.dirX * side }), cx, cy);
    } else {
      r = strikePlayer(c, s, edgeDist(cx, cy, player) <= reach, { kind: 'circle', cx, cy, r: reach }, spec.mult,
        spec.stage === 3 ? 'brawler-s3' : spec.stage === 2 ? 'brawler-s2' : 'brawler-s1',
        kbMob(mob, dir), cx, cy);
    }
    const cancelled = cancelOnCounter(r);
    if (cancelled) { c.rt.move = null; return cancelled; }
    if (r.landed) c.rt.mind.landedStartAt = s.startAt; // 台本の「当たった」(§16-7)
    const hits = r.touched ? 1 : 0;
    if (hits > 0) kenkiHitSfx({ stage: spec.stage });
    // ★§36-0: 浮かせる当たりを食らったプレイヤーは雑魚と同じ規則で浮く(動けない・攻撃できない・スーパーアーマー中は浮かない)。
    //   地上で打ち上げるのは3・4段目(雑魚と同じ)・空中なら他の段でも拾い直される。レバーガードで受けたら浮かない(§12-1c)。
    launchPlayerOnHit(c, s, r, brawlerStageMoveKey(spec.stage), spec.mult, mob.stopMs);
    // ★「当たった」(§19-1・拳鬼も同じ道の表): 取り消し(通常→技・技→技)は体力を削った当たり(landed)の時だけ。
    //   構えで受けられた・レバーガードで防がれた・0ダメージの当たりは、段のつながり(touched)は今どおりでも、技へは取り消せない。
    let next = BR.brawlerAfterResolve(s, t, hits, { pointCap: cap, countPoint: true, hitstopMs: spec.hitstopMs, landed: r.landed ? hits : 0 });
    if (hits > 0) next = BR.brawlerFlowOnHit(next, 1);
    // 当てた=反動で止める / 5段目=抜けた先で止まる。
    if (spec.shape === 'band' || hits > 0) c.rt.move = null;
    return next;
  }
  // 技
  if (s.tech === 'guard') return { ...s, resolved: true };
  if (s.tech === 'stomp') {
    const r = strikePlayer(c, s, edgeDist(foot.x, foot.y, player) <= BR.BRAWLER_STOMP_RADIUS,
      { kind: 'circle', cx: foot.x, cy: foot.y, r: BR.BRAWLER_STOMP_RADIUS }, s.mogura ? BR.BRAWLER_MOGURA_MULT : BR.BRAWLER_STOMP_MULT, 'brawler-stomp', // 土竜は BRAWLER_MOGURA_MULT(社長承認2026-11-28)
      // 土竜(§36-1): 押さずに浮かせる(浮きは launchPlayerOnHit が 'mogura' で掛ける)。
      kbMob(brawlerMobHitStomp(!!s.mogura), unit(pcx - foot.x, pcy - foot.y)), foot.x, foot.y);
    const cancelled = cancelOnCounter(r);
    if (cancelled) return cancelled;
    if (r.landed) c.rt.mind.landedStartAt = s.startAt; // 台本の「当たった」(§16-7)
    launchPlayerOnHit(c, s, r, s.mogura ? 'mogura' : 'stomp', s.mogura ? BR.BRAWLER_MOGURA_MULT : BR.BRAWLER_STOMP_MULT, brawlerMobHitStomp(!!s.mogura).stopMs); // 地割りは地上の相手も浮かせる(雑魚と同じ・§36-0)・土竜は押さずに高く
    if (r.touched) kenkiHitSfx('stomp');
    const g = useGameStore.getState();
    g.spawnRing(foot.x, foot.y, 20, BR.BRAWLER_STOMP_RADIUS * 1.25, BR.BRAWLER_RGBA(0.9), 5, 420, true);
    g.triggerShake(220, 12, 0, 1);
    const hits = r.touched ? 1 : 0;
    const next = BR.brawlerAfterResolve(s, t, hits, { pointCap: cap, countPoint: false, hitstopMs: BR.BRAWLER_STOMP_HITSTOP_MS, landed: r.landed ? hits : 0 });
    return hits > 0 ? BR.brawlerFlowOnHit(next, 1) : next;
  }
  if (s.tech === 'kiko') {
    const counterKiko = c.rt.counterKikoStartAt === s.startAt;
    placePhantomKiko(c, { id: `gpkiko-${c.nowMs}`, x: cx + dir.x * 18, y: cy - 4 + dir.y * 18, dirX: dir.x, dirY: dir.y, traveled: 0, createdAt: c.nowMs,
      // 台本(2・3)の締めの気功は当てる=近接の打撃と同じ扱い(社長裁定2026-11-10 §16-8)。単発の気功は今どおり(遠隔=被弾無敵を守る)。
      // 印は気功を決めた時点で決めてある(finisherKikoStartAt)。判定を解く今の台本の状態は見ない(検収監査2026-11-10)。
      ...(c.rt.finisherKikoStartAt === s.startAt ? { melee: true } : {}),
      // 構えの反撃の気功(代金なし・威力×1.5)。印は気功を始めた時点で決めてある(counterKikoStartAt)。
      ...(counterKiko ? { counter: true } : {}) }, 'gpKiko');
    // ★カウンターマスターの二連発: 1発目を撃ったら、間を置いた2発目の予約を残す(プレイヤーの予約と同じ数え方)。
    if (counterKiko && c.rt.counterKikoShots > 1) {
      c.rt.counterKikoFollow = brawlerCounterKikoAfterShot({ at: c.nowMs, left: c.rt.counterKikoShots }) ?? null;
    }
    if (counterKiko) c.rt.counterKikoShots = 1;
    return { ...s, resolved: true, dirX: dir.x, dirY: dir.y };
  }
  // 飛び蹴り(着いた瞬間に判定)
  const big = s.kickN >= BR.BRAWLER_KICK_MAX;
  const hs = BR.BRAWLER_KICK_HITSTOP_MS[Math.max(1, Math.min(3, s.kickN))];
  // 踵落とし・蹴り上げ(§36-1): 押さない(踵落とし=叩きつける・蹴り上げ=打ち上げる=浮きは launchPlayerOnHit)。威力は踵落とし・蹴り上げの値。
  const kmult = s.kickHeel && big ? BR.BRAWLER_HEEL_MULT : s.kickUp && big ? BR.BRAWLER_KICKUP_MULT : BR.brawlerKickMult(s.kickN);
  const kickMob = brawlerMobHitKick(s.kickN, !!s.kickHeel, !!s.kickUp); // 雑魚が受ける押し・止め(踵落とし・蹴り上げは押さない=今どおり)
  const r = strikePlayer(c, s, edgeDist(cx, cy, player) <= reach, { kind: 'circle', cx, cy, r: reach }, kmult, 'brawler-kick',
    kbMob(kickMob, dir), cx, cy);
  const cancelled = cancelOnCounter(r);
  if (cancelled) { c.rt.move = null; return cancelled; }
  if (r.landed) c.rt.mind.landedStartAt = s.startAt; // 台本の「当たった」(§16-7)
  launchPlayerOnHit(c, s, r, brawlerKickMoveKey(s.kickN, !!s.kickHeel, !!s.kickUp), kmult, kickMob.stopMs); // 空中蹴りは地上の相手も少し浮かせる(§36-0)
  const hits = r.touched ? 1 : 0;
  if (hits > 0) kenkiHitSfx({ kick: s.kickN });
  const after = BR.brawlerAfterResolve(s, t, hits, { pointCap: cap, countPoint: false, hitstopMs: hs, landed: r.landed ? hits : 0 });
  c.rt.move = null;
  return {
    ...(hits > 0 ? BR.brawlerFlowOnHit(after, 1) : after),
    // ★秘奥義の1手目は「飛び蹴りが本当に当たった(体力を削った)時」だけ(社長指示2026-11-10「拳鬼も飛び蹴り当てないと秘奥義は打てない様にしないとおかしい」)。
    // 構えで受けられた・無敵で0ダメージだった蹴りは数えない(プレイヤーの「1発目は敵に当たっていること」と同じ考え)。
    secretProgress: BR.brawlerSecretAfterKick(s.secretProgress ?? 0, r.landed === true),
    kickChainUntil: big ? 0 : t + BR.BRAWLER_KICK_CHAIN_MS, kickCount: big ? 0 : s.kickN,
  };
};

// ---------------------------------------------------------------------------------------------
// 気功(1発・プレイヤーの気功と同じ速さ・届く距離・爆発の半径)。遠隔=被弾無敵は守る。
// ---------------------------------------------------------------------------------------------
type PhantomKiko = NonNullable<Enemy['gpKiko']>;
type PhantomKikoSlot = 'gpKiko' | 'gpKiko2';
/** その枠の今の気功(この tick で書いた分を優先)。 */
const phantomKikoIn = (c: PhantomBrawlerCtx, slot: PhantomKikoSlot): PhantomKiko | undefined =>
  slot in c.patch ? c.patch[slot] : c.phantom[slot];
/**
 * 気功を空いている枠へ置く(既定の枠が埋まっていればもう一方)。両方埋まっていれば撃たない(今までの「1発まで」の取り扱いと同じ=出ない)。
 * 2つ目の枠は、カウンターマスターの二連発で1発目がまだ飛んでいる時のため(プレイヤーの気功は何発でも並んで飛ぶ)。
 */
const placePhantomKiko = (c: PhantomBrawlerCtx, k: PhantomKiko, prefer: PhantomKikoSlot): boolean => {
  const order: PhantomKikoSlot[] = prefer === 'gpKiko' ? ['gpKiko', 'gpKiko2'] : ['gpKiko2', 'gpKiko'];
  for (const slot of order) {
    if (phantomKikoIn(c, slot)) continue;
    c.patch[slot] = k;
    return true;
  }
  return false;
};
/**
 * ★カウンターマスターの気功の2発目(予備動作なし・1発目から BRAWLER_CM_KIKO_GAP_MS 後・反撃の気功の印つき)。狙い=その時のプレイヤー。
 * プレイヤーの2発目(gameStore.fireBrawlerGuardCounterKiko)と同じく、撃てない時(相手が倒れた・秘奥義の最中)は残りごと捨てる。
 */
const stepCounterKikoFollow = (c: PhantomBrawlerCtx, s: BrawlerState): void => {
  const f = c.rt.counterKikoFollow;
  if (!f || c.nowMs < f.at) return;
  c.rt.counterKikoFollow = null;
  if (c.player.health <= 0 || s.secret) return;
  const cx = (c.patch.x ?? c.phantom.x) + c.phantom.width / 2, cy = (c.patch.y ?? c.phantom.y) + c.phantom.height / 2;
  const dir = unit(c.player.x + c.player.width / 2 - cx, c.player.y + c.player.height / 2 - cy);
  placePhantomKiko(c, { id: `gpkiko-cm-${c.nowMs}`, x: cx + dir.x * 18, y: cy - 4 + dir.y * 18, dirX: dir.x, dirY: dir.y, traveled: 0, createdAt: c.nowMs, counter: true }, 'gpKiko2');
  c.rt.counterKikoFollow = brawlerCounterKikoAfterShot(f) ?? null;
};
const stepKiko = (c: PhantomBrawlerCtx, s: BrawlerState): void => {
  stepKikoSlot(c, 'gpKiko', s);
  stepKikoSlot(c, 'gpKiko2', s);
};
const stepKikoSlot = (c: PhantomBrawlerCtx, slot: PhantomKikoSlot, s: BrawlerState): void => {
  const k = phantomKikoIn(c, slot);
  if (!k) return;
  const stepPx = BR.BRAWLER_KIKO_SPEED * c.deltaTime;
  const nx = k.x + k.dirX * stepPx, ny = k.y + k.dirY * stepPx;
  const traveled = k.traveled + stepPx;
  const pl = c.player;
  const touch = edgeDist(nx, ny, pl) <= BR.BRAWLER_KIKO_HIT_PAD;
  if (!touch && traveled < BR.BRAWLER_KIKO_RANGE) { c.patch[slot] = { ...k, x: nx, y: ny, traveled }; return; }
  c.patch[slot] = undefined;
  const g = useGameStore.getState();
  // カウンターの窓の中で触れたら弾ける(赤=カウンター可の技・research/BRAWLER.md §4)。ダメージは無い。
  // 締めの気功(近接扱い)は、爆発の縁で返された時も同じく弾けるだけ(近接の1本へ流すと、遠くの拳鬼が押されて体勢が削れる=結果を1つに揃える)。
  const inBlast = edgeDist(nx, ny, pl) <= BR.BRAWLER_KIKO_RADIUS;
  if ((touch || (k.melee === true && inBlast)) && isCounterActive(g.player, c.nowMs)) {
    g.spawnRing(nx, ny, 10, 80, 'rgba(56,189,248,0.9)', 3, 300);
    g.spawnBurst(nx, ny, '#38bdf8', 10);
    return;
  }
  g.spawnExplosionFx(nx, ny, BR.BRAWLER_KIKO_RADIUS);
  // 構えの反撃の気功は威力×BRAWLER_GUARD_COUNTER_KIKO_MULT(プレイヤーの反撃の気功と同じ・見た目・速さ・届く距離・爆発の半径は通常の気功のまま)。
  const counterMult = k.counter === true ? BRAWLER_GUARD_COUNTER_KIKO_MULT : 1;
  // コンボ倍率(プレイヤーの気功の爆発と同じく、爆発した時点のつながっている数で)。
  const comboMult = phantomBrawlerComboDamageMult(s);
  const dmg = c.baseDamage * BR.BRAWLER_KIKO_MULT * counterMult * phantomBrawlerStrikerMult(c.actor.characterClass)
    * brawlerSpeedDamageMult(playerMoveStatMult(c.actor, c.t)) * comboMult * PVP_DAMAGE_SCALE;
  hitThirdParties({ kind: 'circle', cx: nx, cy: ny, r: BR.BRAWLER_KIKO_RADIUS }, dmg, c.phantom.id, 'guardian-phantom');
  if (inBlast) {
    if (k.melee) {
      // 台本の締めの気功(§16-8): 近接の打撃と同じ1本(landPhantomMeleeOnPlayer)で当てる=プレイヤーの被弾無敵に吸われない。
      // 量は単発の気功と同じ式(×0.2 は land の側)。押しは組み込み(単発の気功の damagePlayer と同じ)。
      c.land(nx, ny, BR.BRAWLER_KIKO_MULT * counterMult * phantomBrawlerStrikerMult(c.actor.characterClass) * brawlerSpeedDamageMult(playerMoveStatMult(c.actor, c.t)) * comboMult,
        { moveKey: 'brawler-kiko', sourceLabel: `${c.label}の気功`, onCountered: () => {} });
    } else {
      // 遠隔の行(research/BRAWLER_PHANTOM.md §4-8 の3行目): 型名を渡さない=通常の被弾無敵を守る。死因は末尾の記録で残す。
      g.damagePlayer(dmg, `${c.label}の気功`, nx, ny, undefined, undefined, 'brawler-kiko', undefined, undefined, { type: 'guardian-phantom', id: c.phantom.id });
    }
  }
};

// ---------------------------------------------------------------------------------------------
// 秘奥義(相手=プレイヤー。プレイヤーを止めない)
// ---------------------------------------------------------------------------------------------
const startSecret = (c: PhantomBrawlerCtx, s: BrawlerState): BrawlerState => {
  const { phantom } = c;
  const cx = phantom.x + phantom.width / 2, cy = phantom.y + phantom.height / 2;
  const g = useGameStore.getState();
  g.spawnFlash('rgba(0,0,0,0.5)', 220);
  g.spawnRing(cx, cy, 16, 260, BR.BRAWLER_RGBA(0.95), 6, 620, true);
  g.spawnRing(cx, cy, 10, 180, 'rgba(56,189,248,0.9)', 4, 520, true);
  g.spawnBurst(cx, cy, BR.BRAWLER_COLOR, 30);
  g.triggerShake(360, 14, 0, 0);
  // 題字は幻影の頭上(寄り=ズームは出さない: 起動の間にプレイヤーの画面を動かさない・research/BRAWLER_PHANTOM.md §8)。
  g.spawnImageMark(cx, cy - phantom.height * 0.6, 'fx/brawler-secret-title', { scale: 0.9, duration: 1050, titlePop: true, fadeFrom: 0.75, moveY: -6 });
  c.rt.move = null;
  return { ...BR.brawlerSecretStart(s, c.t, c.nowMs), flashAt: c.nowMs };
};

const secretStrike = (c: PhantomBrawlerCtx, s: BrawlerState): BrawlerState => {
  const { t, phantom, player } = c;
  const sec = s.secret!;
  const from = { x: (c.patch.x ?? phantom.x) + phantom.width / 2, y: (c.patch.y ?? phantom.y) + phantom.height / 2 };
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  // プレイヤーの脇へ(来た側を基準に ±0.9rad 散らす)。立てる所へ寄せる。
  const base = Math.atan2(from.y - pcy, from.x - pcx) + (c.rand() * 2 - 1) * 0.9;
  const gap = BR.BRAWLER_STANDOFF_PX + phantom.width / 2 + player.width / 2;
  const want = { x: pcx + Math.cos(base) * gap - phantom.width / 2, y: pcy + Math.sin(base) * gap - phantom.height / 2 };
  const spot = c.resolveMove(want.x, want.y);
  c.patch.x = spot.x; c.patch.y = spot.y;
  const to = { x: spot.x + phantom.width / 2, y: spot.y + phantom.height / 2 };
  const dir = unit(pcx - to.x, pcy - to.y);
  const move = BR.brawlerSecretPickMove(c.rand());
  let s1: BrawlerState = {
    ...BR.brawlerSecretMovePose(s, move, t, dir.x, dir.y), targetId: 'player',
    secret: { ...sec, phase: 'strike', phaseAt: t, hits: sec.hits + 1, nextAt: t + BR.BRAWLER_SECRET_STRIKE_MS, move,
      warpFromX: from.x, warpFromY: from.y, warpToX: to.x, warpToY: to.y, warpAt: c.nowMs },
  };
  const g = useGameStore.getState();
  g.spawnGlow(to.x, to.y - 6, 30, 'rgba(255,248,230,', 240, true);
  const reach = huntingMeleeRadius(c.actor);
  const foot = { x: to.x, y: to.y + phantom.height / 2 - 6 };
  let r: { touched: boolean; countered: boolean } = { touched: false, countered: false };
  if (move === 'kiko') {
    // 秘奥義の中の気功はその場(プレイヤーの所)で爆発(プレイヤー版と同じ)。遠隔の行。
    g.spawnExplosionFx(pcx, pcy, BR.BRAWLER_KIKO_RADIUS);
    // 足の速さの能力値も通常の気功と同じく掛ける(2026-11-10 の総点検で抜けを直した)。
    const dmg = c.baseDamage * BR.BRAWLER_KIKO_MULT * phantomBrawlerStrikerMult(c.actor.characterClass)
      * brawlerSpeedDamageMult(playerMoveStatMult(c.actor, c.t)) * phantomBrawlerComboDamageMult(s) * PVP_DAMAGE_SCALE; // コンボ倍率(秘奥義の中の気功も=プレイヤーと同じ)
    hitThirdParties({ kind: 'circle', cx: pcx, cy: pcy, r: BR.BRAWLER_KIKO_RADIUS }, dmg, phantom.id, 'guardian-phantom');
    g.damagePlayer(dmg, `${c.label}の気功`, pcx, pcy, undefined, undefined, 'brawler-secret', undefined, undefined, { type: 'guardian-phantom', id: phantom.id });
  } else if (move === 'stomp') {
    r = strikePlayer(c, s1, edgeDist(foot.x, foot.y, player) <= BR.BRAWLER_STOMP_RADIUS, { kind: 'circle', cx: foot.x, cy: foot.y, r: BR.BRAWLER_STOMP_RADIUS },
      BR.BRAWLER_STOMP_MULT, 'brawler-secret', kbOf('big', BR.BRAWLER_BIG_KB_MULT, unit(pcx - foot.x, pcy - foot.y)), foot.x, foot.y, true);
  } else if (move === 'kick') {
    r = strikePlayer(c, s1, edgeDist(to.x, to.y, player) <= reach, { kind: 'circle', cx: to.x, cy: to.y, r: reach },
      BR.brawlerKickMult(3), 'brawler-secret', kbOf('big', BR.BRAWLER_BIG_KB_MULT, dir), to.x, to.y, true);
  } else {
    const spec = BR.brawlerStageSpec(move);
    if (spec.shape === 'landing') {
      r = strikePlayer(c, s1, edgeDist(foot.x, foot.y, player) <= BR.BRAWLER_LANDING_RADIUS, { kind: 'circle', cx: foot.x, cy: foot.y, r: BR.BRAWLER_LANDING_RADIUS },
        spec.mult, 'brawler-secret', kbOf('small', 1, unit(pcx - foot.x, pcy - foot.y)), foot.x, foot.y, true);
    } else if (spec.shape === 'band') {
      const x1 = to.x + dir.x * BR.BRAWLER_BAND_LEN, y1 = to.y + dir.y * BR.BRAWLER_BAND_LEN;
      r = strikePlayer(c, s1, distToBandRect({ x: pcx, y: pcy }, to, { x: x1, y: y1 }, BR.BRAWLER_BAND_HALF_W) <= Math.max(player.width, player.height) / 2,
        { kind: 'capsule', fx: to.x, fy: to.y, tx: x1, ty: y1, hw: BR.BRAWLER_BAND_HALF_W }, spec.mult, 'brawler-secret',
        kbOf('big', spec.kbMult ?? BR.BRAWLER_BIG_KB_MULT, dir), to.x, to.y, true);
    } else {
      r = strikePlayer(c, s1, edgeDist(to.x, to.y, player) <= reach, { kind: 'circle', cx: to.x, cy: to.y, r: reach },
        spec.mult, 'brawler-secret', kbOf(stageKb(spec.kb), 1, dir), to.x, to.y, true);
    }
  }
  if (r.countered) return BR.brawlerSecretEnd(s1); // 1発でも返されたら秘奥義ごと打ち切り(技ポイント0)
  if (r.touched) s1 = BR.brawlerFlowOnHit(s1, 1);
  kenkiSwingSfx('secret');
  if (r.touched) kenkiHitSfx(typeof move === 'number' ? { stage: move } : move === 'kick' ? { kick: BR.BRAWLER_KICK_MAX } : 'stomp');
  return s1;
};

const secretFall = (c: PhantomBrawlerCtx, s: BrawlerState): BrawlerState => {
  const { phantom, player } = c;
  const from = { x: (c.patch.x ?? phantom.x) + phantom.width / 2, y: (c.patch.y ?? phantom.y) + phantom.height / 2 };
  // 落ちる先=プレイヤーの所(その時の位置を行き先として立てる所へ)。
  const spot = c.resolveMove(player.x + player.width / 2 - phantom.width / 2, player.y + player.height / 2 - phantom.height / 2);
  c.patch.x = spot.x; c.patch.y = spot.y;
  return {
    ...s, phase: 'idle', tech: null, stage: 0,
    secret: { ...s.secret!, phase: 'fall', phaseAt: c.t, nextAt: c.t + BR.BRAWLER_SECRET_FALL_MS,
      warpFromX: from.x, warpFromY: from.y, warpToX: spot.x + phantom.width / 2, warpToY: spot.y + phantom.height / 2, warpAt: c.nowMs },
  };
};

const secretLand = (c: PhantomBrawlerCtx, s: BrawlerState): BrawlerState => {
  const { phantom, player } = c;
  const cx = (c.patch.x ?? phantom.x) + phantom.width / 2, cy = (c.patch.y ?? phantom.y) + phantom.height / 2;
  const foot = { x: cx, y: cy + phantom.height / 2 - 6 };
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const next: BrawlerState = { ...s, secret: { ...s.secret!, phase: 'land', phaseAt: c.t, nextAt: c.t + BR.BRAWLER_SECRET_LAND_MS }, flashAt: c.nowMs };
  const r = strikePlayer(c, next, edgeDist(foot.x, foot.y, player) <= BR.BRAWLER_SECRET_LAND_RADIUS,
    { kind: 'circle', cx: foot.x, cy: foot.y, r: BR.BRAWLER_SECRET_LAND_RADIUS }, BR.BRAWLER_SECRET_LAND_MULT, 'brawler-secret-land',
    kbOf('big', BR.BRAWLER_BIG_KB_MULT, unit(pcx - foot.x, pcy - foot.y)), foot.x, foot.y, true);
  const g = useGameStore.getState();
  g.spawnRing(foot.x, foot.y, 24, BR.BRAWLER_SECRET_LAND_RADIUS * 1.3, BR.BRAWLER_RGBA(0.95), 7, 620, true);
  g.spawnBurst(foot.x, foot.y, BR.BRAWLER_COLOR, 36);
  g.triggerShake(420, 20, 0, 1);
  if (r.countered) return BR.brawlerSecretEnd(next);
  return next;
};

const tickSecret = (c: PhantomBrawlerCtx, s0: BrawlerState): BrawlerState => {
  let s = s0;
  for (let i = 0; i < 3; i++) {
    if (!s.secret) return s;
    if (c.player.health <= 0) return BR.brawlerSecretEnd(s);
    const ev = BR.brawlerSecretDue(s.secret, c.t);
    if (ev === null) return s;
    if (ev === 'strike') s = secretStrike(c, s);
    else if (ev === 'fall') s = secretFall(c, s);
    else if (ev === 'land') s = secretLand(c, s);
    else return BR.brawlerSecretEnd(s);
  }
  return s;
};

// ---------------------------------------------------------------------------------------------
// 本体
// ---------------------------------------------------------------------------------------------
/**
 * 格闘の幻影の1tick。状態は c.patch.phantomBrawler に書く(値が変わった時だけ)。
 * 戻り値: 行動中か(呼び手は歩かせない)。
 */
/**
 * 縮地(research/BRAWLER_PHANTOM.md §14・社長指示2026-11-10「拳鬼はカウンターすると縮地で距離を一気に詰めてくる。
 * (ただし無限にワープはしない)」)。プレイヤーの正面のすぐ手前(来た側・格闘の詰めの立ち位置)へ瞬間移動する。
 * 立てる所が無ければしない。ワープ直後の無敵は付けない。行動(構えなど)を解いて、すぐ次の段・技へ移れるようにする。
 */
const kenkiShukuchi = (c: PhantomBrawlerCtx, s: BrawlerState, cx: number, cy: number): { s: BrawlerState; cx: number; cy: number } | null => {
  const { phantom, player, t } = c;
  const spot = kenkiShukuchiPick(kenkiShukuchiCandidates({ x: cx, y: cy }, player, phantom.width / 2), phantom, (x, y) => c.resolveMove(x, y));
  if (!spot) return null;
  const to = { x: spot.x + phantom.width / 2, y: spot.y + phantom.height / 2 };
  c.patch.x = spot.x; c.patch.y = spot.y; c.patch.vx = 0; c.patch.vy = 0;
  c.patch.gpShukuchi = { at: c.nowMs, fromX: cx, fromY: cy };
  if (phantom.gpGuardUntil !== undefined) c.patch.gpGuardUntil = undefined;
  c.rt.move = null;
  phantomBrawlerCancelPrep(c.rt, c.patch);
  c.rt.guardKbUntil = 0;
  c.rt.shukuchiReadyAt = kenkiShukuchiReadyAt(t);
  // 縮地が入った=台本は打ち切り(§16-7)。すぐ次の行動へ: 息継ぎ・反応の下限・考える拍・様子見を外す(間合いに入った扱い)。
  // ★台本の打ち切りの息継ぎ・「行動中→待機」の息継ぎも入れない(一気に詰めてそのまま次の行動へ)。
  pbOnShukuchi(c.rt.mind, t);
  c.rt.reachSince = t - 10_000;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const d = unit(pcx - to.x, pcy - to.y);
  // 見せ方(秘奥義のワープと同じ残光=fx/dash-wind の線+消える所と現れる所の光)。線は縮みながら消える(慣性)。
  const g = useGameStore.getState();
  const wdx = to.x - cx, wdy = to.y - cy, wl = Math.hypot(wdx, wdy);
  if (wl > 8) {
    g.spawnImageMark((cx + to.x) / 2, (cy + to.y) / 2 - 6, 'fx/dash-wind', {
      additive: true, noPop: true, scale: 0.16, scaleX: wl / (0.16 * 130 * (233 / 64)), rot: Math.atan2(wdy, wdx) + Math.PI, duration: 260, fadeFrom: 0.15, // 素材の先は -x 側=進む向き+PI で先を行き先へ
      tint: 0x9be7ff, moveX: wdx * 0.18, moveY: wdy * 0.18, alpha: 0.95,
    });
    g.spawnGlow(cx, cy - 6, GLOW_R_S, 'rgba(125,211,252,', 220, true);
  }
  g.spawnGlow(to.x, to.y - 6, GLOW_R_M, 'rgba(255,248,230,', 240, true);
  c.shukuchiSfx?.();
  return { s: { ...BR.brawlerCancel(s), dirX: d.x, dirY: d.y }, cx: to.x, cy: to.y };
};

// ---------------------------------------------------------------------------------------------
// 跳びかかり(research/BRAWLER_PHANTOM.md §15・社長「一つだけボス技をつけるのは?ジャンプ攻撃。赤予告あり。」
// →「え、新しい技?ハンターが使ってるよ」=ハンターの跳びを流用)。溜め・跳ぶ弧・着地の円の予告・判定の円・着地後の停止・
// 時間・範囲はハンターの値と共通の一歩(utils/groundJump.groundJumpStep)のまま。拳鬼の側は使う場面と、当たりの解決(対人の規則)だけ。
// ---------------------------------------------------------------------------------------------
/** ハンターの跳びの値(拳鬼専用の値は作らない)。 */
const KENKI_JUMP_STYLE = 'hunter' as const;
const kenkiAtkUntil = (t: number) => (ms: number): number => t + ms / ENEMY_ATTACK_SPEED_MULT;

/** 跳びかかりを始める(ハンターの縮み溜め)。 */
const startKenkiLeap = (c: PhantomBrawlerCtx): void => {
  // ★撃たれ続けている時は溜めを半分に(§15-4・A2)。台本6(秘奥義を狙う跳び)は今どおりの長さ。
  const underFire = !c.rt.mind.leapForSecret && kenkiUnderFire(c.rt.hitTimes, c.t);
  // 溜めの頭で「いま溜めが明けたら着く所」(=プレイヤーの中心・頭打ち無し=下の stepKenkiLeap と同じ)も書く=予告の円は溜めの頭から(赤い予告の掟②)。
  const aim = { x: c.player.x + c.player.width / 2, y: c.player.y + c.player.height / 2 };
  Object.assign(c.patch, groundJumpStartCrouch(kenkiAtkUntil(c.t), kenkiLeapCrouchMs(PUMPKIN_CROUCH_MS, underFire), aim));
  // クールダウンは実際に跳んだ時に使う(溜めで取り消された跳びでは使わない・検収監査2026-11-10)。数え始めは今までどおり溜めの始まり。
  c.rt.leapCrouchAt = c.t;
  c.rt.move = null;
};

/** 跳びかかりの一歩(溜め・跳び・着地・停止)。跳びかかりの最中なら true(他の行動をしない)。 */
const stepKenkiLeap = (c: PhantomBrawlerCtx, s: BrawlerState): boolean => {
  const { phantom, player, t } = c;
  const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
  const gj = groundJumpStep(phantom, {
    gameTime: t, aimX: pcx, aimY: pcy, atkUntil: kenkiAtkUntil(t), attackSpeedMult: ENEMY_ATTACK_SPEED_MULT,
    jumpMsRaw: groundJumpAirMsRaw(KENKI_JUMP_STYLE), recoverMsRaw: pumpkinRecoverMs(KENKI_JUMP_STYLE),
  });
  if (!gj) {
    c.rt.mind.leapForSecret = false; // 跳びかかりが溜めで取り消された(台本6の跳びも捨てる)
    c.rt.leapCrouchAt = null;
    return false;
  }
  Object.assign(c.patch, gj.patch);
  if (phantom.aiPhase === 'crouch' && gj.patch.aiPhase === 'jump') {
    // 実際に跳んだ: 跳びかかりのクールダウン(数え始め=溜めの始まり)と、台本6の秘奥義の間隔をここで使う。
    c.rt.leapReadyAt = kenkiLeapReadyAt(c.rt.leapCrouchAt ?? t, c.rand);
    c.rt.leapCrouchAt = null;
    pbOnLeapJumped(c.rt.mind, t);
  }
  if (gj.landed) {
    // 着地の爆風: ハンターと同じ円(半径・中心=着地した体の中心・プレイヤーの当たり半径を足す式)。
    const { x: bx, y: by } = gj.landed;
    const pr = Math.max(player.width, player.height) / 2;
    const hit = groundBlastCircleHits(pcx, pcy, pr, bx, by, PUMPKIN_EXPLOSION_RADIUS);
    // ダメージ=拳鬼の格闘の大踏み潰しの式(記録の近接×装備・スキル×ストライカー×足の速さ×大踏み潰しの倍率)×対人0.2。
    // 押しは外向き・大踏み潰しと同じ強さ。範囲技=プレイヤーの被弾無敵を守る(ハンターの爆風と同じ扱い)。カウンターで返せる。
    // ★食らっても吹き飛ばさず、浮かせる(社長指示2026-11-10「拳鬼のジャンプ攻撃は食らっても吹き飛ばず、浮かされる」)。
    //   押しは無し=その場で、3・4段目と同じ「絵だけ浮く」(操作は奪わない・§4-9)。浮く長さは4段目の打ち上げと同じ。
    const lr = strikePlayer(c, s, hit, { kind: 'circle', cx: bx, cy: by, r: PUMPKIN_EXPLOSION_RADIUS }, BR.BRAWLER_STOMP_MULT, 'kenki-leap',
      'none', bx, by, false, true);
    launchPlayerOnHit(c, s, lr, 's4', BR.BRAWLER_STOMP_MULT); // 4段目の打ち上げと同じ浮き(§36-0)・レバーガードで受けたら浮かない(§12-1c)
    // 地面を叩く絵と音(格闘の大踏み潰しの流用・ハンターの武器の絵は使わない)。
    const g = useGameStore.getState();
    g.spawnRing(bx, by, 20, PUMPKIN_EXPLOSION_RADIUS * 1.25, BR.BRAWLER_RGBA(0.9), 5, 420, true);
    g.spawnBurst(bx, by, BR.BRAWLER_COLOR, 24);
    g.triggerShake(240, 12, 0, 1);
    enqueueBrawlerSfx('brawler-stomp', 1.0, 0.85);
  }
  if (gj.done) {
    // ★すぐ攻撃に転じる癖(§15-3): 着地後の停止が明けた瞬間、8割で息継ぎ・反応の下限・考える拍を外す(そのまま次の連続へ)。
    //   外れた時は今までどおり息継ぎ。台本6の跳び(秘奥義を狙う)は今までどおり(癖の抽選をしない・下の pbSecretAfterLeap が受け持つ)。
    const follow = !c.rt.mind.leapForSecret && c.rand() < PB_LEAP_FOLLOW_P;
    pbOnLeapDone(c.rt.mind, t, follow, phantomBrawlerBreath(c.rand));
    if (follow) c.rt.reachSince = t - 10_000;
    pbSecretAfterLeap(c.rt.mind); // 台本6: 着地したら(当たり外れに関わらず)秘奥義を狙う(§16-3)
    return false;
  }
  return true;
};

export const stepPhantomBrawler = (c: PhantomBrawlerCtx): boolean => {
  const { phantom, player, t } = c;
  const before = phantom.phantomBrawler;
  // 連撃が途切れていたら流れ(コンボの数)を切る=次の当たりは1発目から(コンボ倍率の数え方)。
  let s: BrawlerState = phantomBrawlerFlowBreak(before ?? BR.initialBrawlerState(), t);
  let cx = phantom.x + phantom.width / 2, cy = phantom.y + phantom.height / 2;
  const m = c.rt.mind;

  // プレイヤーの近接が当たりを解いた(=リズムの記録)。時計は gameTime で記録する(research/BRAWLER_PHANTOM.md §4-2)。
  const commitAt = player.meleeSwingCommitAt ?? 0;
  if (commitAt > 0 && commitAt !== m.lastSeenCommitAt) {
    if (m.lastSeenCommitAt !== 0) notePlayerStrike(m, t);
    m.lastSeenCommitAt = commitAt;
  }
  // 被弾(どの攻撃でも・Enemy.lastHit): 跳びかかりの「撃たれ続けている」(§15)の記録だけ。
  // ★ここで台本・予備動作・段を崩さない(検収監査2026-11-10): lastHit は銃弾・燃焼・犬・タレットでも書かれるので、
  //   ここで崩すと「燃えている間は台本が完走しない/撃つだけで予備動作が潰れる」になる。崩すのは下の「近接で殴られた」だけ。
  if ((phantom.lastHit ?? 0) > c.rt.lastHitSeen) {
    c.rt.lastHitSeen = phantom.lastHit ?? 0;
    kenkiNoteHit(c.rt.hitTimes, t);
  }
  // 近接(打撃・技)で殴られた(gameStore.gatePhantomHit が source='melee' の有効な当たりで打つ・銃弾・爆発・遠隔では打たれない):
  //  - 段は1段目へ・先行入力は捨てる(プレイヤーと同じ brawlerOnHurt。行動そのものは続く)
  //  - 予備動作は取り消し(払わない)・台本は打ち切り(§16-7「拳鬼が殴られた」)
  //  - 技ポイント+1(当てた時と同じ量・上限・§16-8)
  const mh = phantom.gpMeleeHurtAt ?? 0;
  if (mh > c.rt.lastMeleeHurtSeen) {
    c.rt.lastMeleeHurtSeen = mh;
    s = BR.brawlerOnHurt(s);
    phantomBrawlerCancelPrep(c.rt, c.patch);
    pbInterruptScript(m);
    s = BR.brawlerAfterHurtPoints(s, pointCapOf(phantom), true, c.nowMs);
  }
  // ★レバーガードで受けた(research/BRAWLER_PHANTOM.md §16-10・関所 gameStore.gatePhantomHit が打つ): ダメージ半減・浮かない は関所と当たりの側。
  //   ここは受けた後の動きと絵: 攻撃の進む向き(=相手から離れる向き)へ小さく押され(約40px・160ms・加速→減速・壁で止まる)、
  //   腕で受ける影・白金の火花と短い輪・鈍い打撃音を拳鬼の位置に出す(プレイヤーのガードと同じ物)。下がりはここで打ち切る(押しが続き)。
  //   技ポイント+1・台本の打ち切り・予備動作の取り消しは上の「近接で殴られた」の規則のまま(ガードでも近接なら崩れる)。
  const lg = phantom.gpLeverGuardAt ?? 0;
  if (lg > c.rt.lastLeverGuardSeen) {
    c.rt.lastLeverGuardSeen = lg;
    const dl = Math.hypot(phantom.gpLeverGuardDirX ?? 0, phantom.gpLeverGuardDirY ?? 0);
    if (dl > 1e-6 && t - lg <= 200) { // 固まり明けなどで遅れて見た古い受けでは押さない
      const dx = (phantom.gpLeverGuardDirX ?? 0) / dl, dy = (phantom.gpLeverGuardDirY ?? 0) / dl;
      kenkiRetreatStop(m);
      // 受けた瞬間の小さな止め(拳鬼の体だけ・世界は止めない): 押しの出だしを BRAWLER_LEVER_GUARD_STOP_MS 遅らせる(器の holdMs)。
      setMove(c.rt, dx * BRAWLER_LEVER_GUARD_PUSH_PX, dy * BRAWLER_LEVER_GUARD_PUSH_PX, BRAWLER_LEVER_GUARD_PUSH_MS, t, 'accdec', BRAWLER_LEVER_GUARD_STOP_MS);
      // 元の押し(押し道具など)が同じ当たりで付いていたら消す=小さい押しに置き換える。
      if ((phantom.knockbackUntil ?? 0) > c.nowMs) {
        c.patch.knockbackVx = 0; c.patch.knockbackVy = 0; c.patch.knockbackUntil = c.nowMs;
        if ((phantom.knockbackShoveUntil ?? 0) > c.nowMs) c.patch.knockbackShoveUntil = c.nowMs;
      }
      // 止めの間は歩きの残りの速さでも滑らせない(体がその場で止まる=受け止めた手応え。止め明けに小さい押しが加速→減速で出る)。
      c.patch.vx = 0; c.patch.vy = 0;
      s = { ...s, leverGuardAt: t, leverGuardN: (s.leverGuardN ?? 0) + 1, leverGuardDirX: -dx, leverGuardDirY: -dy };
      leverGuardFx(useGameStore.getState, { x: cx, y: cy }, phantom.height, dx, dy, true);
    }
  }
  // 跳びかかりの最中(ハンターの跳びの流用・§15)は他の行動をしない。
  if (stepKenkiLeap(c, s)) {
    // 相の登録(区分どおり): 溜め・跳び=技の最中(固まらない)/着地後の停止=戻り(固まる・確定反撃の隙)。
    const phaseNow = 'aiPhase' in c.patch ? c.patch.aiPhase : phantom.aiPhase;
    const bs = phaseNow === 'recover' ? 'gp-brawler-recover' : 'gp-brawler';
    if (phantom.bossState !== bs) c.patch.bossState = bs;
    // 跳びかかりの最中に食らった分(段は1段目へ・技ポイント+1)も書く(書かずに抜けると捨てられていた)。
    if (s !== before) c.patch.phantomBrawler = s;
    return true;
  }
  // 縮地(§14): カウンターが成立したら、届く距離より遠い時だけ一気に詰める(1回のカウンターで1回・4秒に1回まで)。
  if (kenkiNewCounter(c.counterAt, c.rt.lastCounterSeen)) {
    const fire = kenkiShukuchiShouldFire({
      counterAt: c.counterAt, lastSeenCounterAt: c.rt.lastCounterSeen, t, readyAt: c.rt.shukuchiReadyAt,
      edgeDist: edgeDist(cx, cy, player), reach: huntingMeleeRadius(c.actor), secretActive: !!s.secret,
    });
    c.rt.lastCounterSeen = c.counterAt!;
    const r = fire ? kenkiShukuchi(c, s, cx, cy) : null;
    if (r) { s = r.s; cx = r.cx; cy = r.cy; }
  }
  // 構えでプレイヤーの近接を受けた=今のカウンター効果に加えて、拳鬼が大きく下がる(プレイヤーから離れる向き・加速→減速・壁で止まる・
  // 社長指示2026-11-10 §16-9)。構えは時間いっぱい続く(受けは切れない)。弾の打ち返しでは下がらない。縮地が出た受け(遠い所からの近接)は下がらない。
  // ★下がりながら反撃の気功を1発(社長指示2026-11-14・プレイヤーの構えと同じ規則=代金なし・威力×1.5・構え1回に1度)。
  //   弾の打ち返しでは出ない(meleeCounterAt は近接だけ)。縮地が出た受けでは出ない(下がらない受け=kenkiGuardCounterKikoDue)。
  if (kenkiNewGuardReceive(c.meleeCounterAt, c.rt.lastGuardKbSeen)) {
    const receivedAt = c.meleeCounterAt!;
    c.rt.lastGuardKbSeen = receivedAt;
    const shukuchi = c.patch.gpShukuchi !== undefined;
    if (!shukuchi) {
      const v = kenkiGuardKbVector(cx, cy, player.x + player.width / 2, player.y + player.height / 2);
      // 頭脳が決めた技の予備動作は取り消す。反撃の気功の予備動作は残す(同じ構えでもう一度受けても、撃つと決めた1発は出す)。
      if (!c.rt.prepCounterKiko) phantomBrawlerCancelPrep(c.rt, c.patch);
      setMove(c.rt, v.dx, v.dy, KENKI_GUARD_KB_MS, t, 'accdec');
      c.rt.guardKbUntil = t + KENKI_GUARD_KB_MS;
    }
    if (!s.secret && player.health > 0
      && kenkiGuardCounterKikoDue({ guardSince: s.guardSince, guardUntil: s.guardUntil, firedFor: s.guardKikoFor, receivedAt, shukuchi })) {
      // ★カウンターマスター(格闘・社長裁定2026-11-22): 相手のプレイヤーは「ボス級」とみなす=プレイヤーの格闘の自動の反撃と同じ純関数で
      //   気功の二連発になる(雑魚へ出る土竜の側は相手がプレイヤーなので出ない)。予告は付けない(拳鬼の技と同じ)。
      const cmReply = brawlerCounterMasterReply({
        brawlerMode: true, counterMasterLv: skillLevel(c.actor, 'counter-master'), counter: true, throttled: false, classes: ['boss'],
      });
      s = beginCounterKiko(c, s, cmReply === 'kiko2' ? BRCM_KIKO_SHOTS : 1);
    }
  }
  // 下がり切るまで(280ms)は次の行動(段・技・予備動作・跳びかかり・ステップ)を始めない=下がる動きを途中で止めない(慣性)。
  const kbHold = kenkiGuardKbActive(c.rt.guardKbUntil, t);

  if (s.secret) {
    s = tickSecret(c, s);
  } else {
    // 判定の時刻・終わり(プレイヤーの tickBrawler と同じ並び)。
    if (BR.brawlerPalmDashDue(s, t)) {
      const pcx = player.x + player.width / 2, pcy = player.y + player.height / 2;
      const d = unit(pcx - cx, pcy - cy);
      s = { ...s, palmFromX: cx, palmFromY: cy, dirX: d.x, dirY: d.y };
      setMove(c.rt, d.x * BR.BRAWLER_PALM_PASS_PX, d.y * BR.BRAWLER_PALM_PASS_PX, BR.BRAWLER_PALM_DASH_MS, t, 'accel');
    }
    // ★土竜(§36-1): 台本で選んだ地割りは、出だしの最初の60msの後に派生する(差額を払う・払えなければ地割りのまま)。
    if (c.rt.moguraAt !== undefined) {
      if (s.phase === 'tech' && s.tech === 'stomp' && !s.resolved && !s.mogura) {
        if (c.nowMs >= c.rt.moguraAt) {
          const extra = BR.brawlerMoguraExtraCost(false, discountOf(c.actor)('stomp'));
          if (s.points >= extra) s = { ...s, mogura: true, points: s.points - extra };
          c.rt.moguraAt = undefined;
        }
      } else c.rt.moguraAt = undefined;
    }
    for (let i = 0; i < 3; i++) {
      const ev = BR.brawlerDueEvent(s, t);
      if (ev === null) break;
      if (ev === 'resolve') { s = resolveAction(c, s); continue; }
      const { state: fin, fire } = BR.brawlerFinish(s, t);
      s = fin;
      if (fire && !kbHold) s = startAttack(c, s);
      break;
    }
    // 構えの窓(gameTime): 構えが終わったら閉じる。
    const gu = BR.isBrawlerGuardingAt(s, t) ? s.guardUntil : 0;
    if ((phantom.gpGuardUntil ?? 0) !== gu && c.patch.gpGuardUntil === undefined) c.patch.gpGuardUntil = gu > 0 ? gu : undefined;
    if (gu > 0) m.guardReadyAt = Math.max(m.guardReadyAt, s.guardUntil + 3000);

    // 次の行動。
    const ed = edgeDist(cx, cy, player);
    const reach = huntingMeleeRadius(c.actor);
    if (ed <= reach) c.rt.reachSince = c.rt.reachSince ?? t; else c.rt.reachSince = null;
    const reachReady = c.rt.reachSince !== null && t - c.rt.reachSince >= Math.max(HUMAN_REACTION_MS, c.profile.reactionMs);
    // 予備動作(§16-5): 間は行動中扱い(歩かない・頭脳を呼ばない=先行入力・構え・ステップ・跳びかかりも出さない)。終わった瞬間に技を出す。
    const inPrep = c.rt.prep !== null;
    if (inPrep) s = stepPrep(c, s);
    const wasBusy = m.wasBusy;
    const busyNow = BR.isBrawlerBusy(s) || c.rt.prep !== null;
    if (wasBusy && !busyNow && !(s.nextStage > 1 && t <= s.chainUntil)) m.nextStringAt = t + phantomBrawlerBreath(c.rand);
    m.wasBusy = busyNow;
    if (player.health > 0 && !inPrep && !kbHold) {
      const act = decidePhantomBrawler({
        s, t, edgeDist: ed, reach, reachReady, playerReach: huntingMeleeRadius(player),
        kikoClear: true, discount: discountOf(c.actor), counterChance: c.profile.counterChance, meleeBias: c.profile.meleeBias,
        bullet: bulletAction(c, cx, cy, s), rand: c.rand,
        leap: {
          eligible: kenkiLeapEligible({ edgeDist: ed, t, readyAt: c.rt.leapReadyAt, idle: s.phase === 'idle' && !BR.brawlerStepping(s, t), secret: !!s.secret }),
          underFire: kenkiUnderFire(c.rt.hitTimes, t),
          // 台本6(§16-3): 距離の下限だけ外す(クールダウン・上限・待機・秘奥義の最中でないことは同じ)。
          eligibleNear: kenkiLeapEligible({ edgeDist: ed, t, readyAt: c.rt.leapReadyAt, idle: s.phase === 'idle' && !BR.brawlerStepping(s, t), secret: !!s.secret }, 0),
        },
        hpFrac: phantom.maxHealth > 0 ? phantom.health / phantom.maxHealth : 1,
        pointCap: pointCapOf(phantom),
        kenkiLv: phantom.kenkiLv ?? 1,
      }, m);
      if (act?.kind === 'attack') s = startAttack(c, s);
      else if (act?.kind === 'buffer') s = { ...s, buffered: true };
      else if (act?.kind === 'drop') s = { ...s, buffered: false };
      else if (act?.kind === 'tech') s = beginTech(c, s, act.tech, act.variant);
      else if (act?.kind === 'step') s = startStep(c, s, act.dirX, act.dirY);
      else if (act?.kind === 'leap') startKenkiLeap(c);
      m.wasBusy = BR.isBrawlerBusy(s) || c.rt.prep !== null;
    }
  }

  stepMove(c);
  stepCounterKikoFollow(c, s);
  stepKiko(c, s);
  if (s !== before) c.patch.phantomBrawler = s;
  const leapStarted = c.patch.aiPhase === 'crouch';
  const prepping = c.rt.prep !== null;
  // 予備動作の間は技の出かかり(=技の最中・固まらない・浮かない)と同じ区分。
  const bs = leapStarted || prepping ? 'gp-brawler' : phantomBrawlerBossState(s, t);
  if (phantom.bossState !== bs) c.patch.bossState = bs;
  return leapStarted || prepping || BR.isBrawlerBusy(s) || c.rt.move !== null;
};
