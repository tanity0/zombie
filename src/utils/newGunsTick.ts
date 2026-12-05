// research/NEW_GUNS.md(第4版): 新しい銃3挺(塊弾・衛星弾・スキャンセンサー)の「1フレームの進行」。
// useGameLoop から毎フレーム1回呼ぶ(火炎放射器/アイレーザーの状態機械と同じ置き場所の考え方)。
// 判定の中身は純関数(blobShot.ts / satelliteOrbit.ts / scanSensor.ts)に置き、ここは store を読んで
// 純関数を回し、結果(ダメージ・押しのけ・印・弾)を store へ書くだけ。
//
// ★動いている物(塊・回る弾・扇)の位置は**このモジュールの中**に持つ(毎フレーム store に書くと購読者を
// 毎フレーム起こすため=CLAUDE.md React re-render discipline)。描画(pixi/newGunsFx.ts)は
// `getNewGunsView()` を読むだけ。新しいランは gameTime の巻き戻りで検出して片付ける(刀のオート斬撃と同じ作法)。
//
// ★3挺を持たない時: 塊が場に無く、回る弾も扇も無いので、このモジュールは store へ1度も書かない
// (既存の銃・近接・サブの挙動は1bitも変わらない)。
import { isEnemyBurningForSkill, isEnemySlowedForSkill, weaponSkillOf, wsHitDamageMult, wsWeakHit } from './weaponSkills'; // 武器の熟練度スキル
import { isBossPostureBroken } from './bossPosture';
import { brawlerAirborne } from './brawlerCombo';
import { weakHit, withWeakKind, gunWeakKindOfKey, isWeaknessActive, weakNumberOpts } from './weaknessLab'; // WEAKNESS_LAB 弱点実験室
import type { Enemy, Player, Projectile } from '../types/game';
import type { MasteryKey } from '../data/mastery';
import { masteryMultOf } from './mastery';
import { withMastery } from './masteryRun';
import { gunShotChip, isEnemyInCritState } from './postureChip'; // ★体勢の削りの台帳(research/dps-sim/POSTURE_SPEC.md)
import {
  notifySkillProc, spawnSkillProcFx,
  useGameStore, isMeleeOnlyMode, isKatanaMode, isAttackLocked, isSeekerActive, skillLevel, SKATER_LOCK_ENABLED,
  skillOutgoingDamageMult, skillBloodAwakenDamageMult, resolveShieldWalls, shieldPlayableCtx, PLAYER_MELEE_SWING_MS,
  sniperGunMult, skillComboMasterMult, bossCritStopPatch, takeAirNumberMult,
} from '../store/gameStore';
import { isPvpIncapacitated } from './pvpPosture';
import { isGunTechHoldingFire, gunTechScanBoost, consumeGunTechCurse, gunTechReleaseConsumed, noteGunTechOrbitCount, setGunTechLockedFn, setGunTechBlackHoleFn, setGunTechBlobShotFn, gunTechCurseBurstAt, gunTechCurseBurstSfx } from './gunTechRun'; // ★武器の技(research/WEAPON_TECHNIQUES.md)
import { scanBeatWithBoost, curseFlings, type CurseFling } from './weaponTechniques';
import { playerAutoFireAllowed } from './autoFireToggle';
import { isHurtGunLocked } from './playerHurt';
import { isPlayerGrabbed } from './chaffMoves';
import { dashModeAt } from './dashLocomotion';
import {
  getActiveGun, gunEffectiveRangePx, effectiveFireCooldown, isReloading, weaponAfterGunShot,
  gunShotBaseDamage, gunShotCritChance, gunFireSfxKey,
} from './weaponUtils';
import { pickNearestTarget, isCorpse, resistsChipKnockback, isBossType, isHangedman } from './enemyUtils';
import { projLabAimable } from './projSpawnFade';
import { isAimableEnemy } from './brawler'; // 狙える敵の式(格闘と共有・research/BRAWLER.md §8-5)
import { clampRectToPlayableArea } from '../world/playableArea';
import { circleHitsEgg } from '../world/mines';
import { playSfx, playEnemyDeath } from '../audio/audioManager';
import { recoilSpecForWeapon } from './combatFeel';
import { dropGunKillLoot, type GunKillDropCtx } from './gunKillDrops';
import { hasShotRecoil, stampShotHits, addShotHit, type ShotHitAcc } from './shotRecoil';
import {
  BLOB_WEAPON_KEY, BLOB_MAX_ALIVE, BLOB_RADIUS_PX, BLOB_LIFE_MS, BLOB_FADE_MS, BLOB_TICK_DAMAGE, BLOB_MUZZLE_PX, createBlobShot, stepBlobShot, isBlobExpired, isBlobFading,
  accumulateBlobNumber, pruneBlobNumberLedger, blobHitRadius, type BlobShot, type BlobNumberLedger,
} from './blobShot';
import {
  SATELLITE_WEAPON_KEY, SAT_CONTACT_DAMAGE, SAT_SHOT_DAMAGE, SAT_SHOT_DURATION_MS, SAT_SHOT_SPEED_PX_PER_SEC, SAT_SHOT_TURN_RADIUS_PX,
  SAT_SHOT_RANGE_PX, SAT_ORBIT_RADIUS_PX, emptySatelliteOrbit, stepSatelliteOrbit, satelliteGrowState, satelliteBulletPoses, satelliteReleaseDir,
  satelliteTouchesRect, satelliteContactReady, assignSatelliteTargets, SAT_BULLET_RADIUS_PX, type SatelliteOrbit, type SatelliteBulletPose,
} from './satelliteOrbit';
import {
  SCAN_WEAPON_KEY, SCAN_SWEEP_MS, SCAN_BEAT_MS, pickScanFanHits, pickScanAutoAimDir,
  isScanMarked, scanStacksAt, scanMarkAddStack, scanStackReachedFull, SCAN_STACK_MAX, isScanCrit, SCAN_CRIT_MS, SCAN_DETONATED, drainScanDetonations, type ScanFan,
} from './scanSensor';

/** 描画が読む今の姿(読むだけ。書き換えない)。 */
export interface NewGunsView {
  blobs: readonly BlobShot[];
  /** 回っている衛星弾(持ち替えても回り続ける=社長決定2026-10-18。全部放つか、死亡・出撃の終わり・ランのリセットで消える)。 */
  orbit: SatelliteOrbit | null;
  /** 死亡・出撃の終わり・衛星弾を失った時に消えていく衛星弾(その瞬間の軌道の写し・消え始めの gameTime)。描画が減速しながら回して縮める。 */
  orbitFade: { orbit: SatelliteOrbit; at: number } | null;
  scanFan: ScanFan | null;
  /** 印を付けた瞬間(gameTime)。描画の輪の立ち上がりに使う(敵id→時刻)。 */
  scanMarkedAt: ReadonlyMap<string, number>;
  /** 直近の掃きで印が付いた(付け直した)敵と、その gameTime(白い点滅0.1秒)。 */
  scanSweptIds: ReadonlySet<string>;
  scanSweptAt: number;
  /** 出来事(描画の形を変えるための記録・上限つきの環)。判定には使わない。 */
  events: readonly NewGunsEvent[];
  /** 塊と触れている敵の接点(このフレーム・上限つき)。火の粉/湯気を出す場所。 */
  blobContacts: readonly { x: number; y: number }[];
  /** 塊に押された敵の足元と押された向き(このフレーム・上限つき)。引きずりの土埃。 */
  blobPushed: readonly { x: number; y: number; dx: number; dy: number }[];
  /** ★武器の技「呪い殺す」: 外向きへ弾き出されている弾(当たりなし・止まった時刻に全弾が爆ぜる)。描画は位置を curseFlingPos で引く。 */
  curseFlights: readonly CurseFling[];
}

/** 描画用の出来事。at=gameTime。dirs は衛星弾を放った時の各弾の位置と向き。 */
export interface NewGunsEvent {
  kind: 'blob-fire' | 'blob-stop' | 'sat-release';
  at: number;
  x: number; y: number;
  dirX: number; dirY: number;
  dirs?: { x: number; y: number; dx: number; dy: number }[];
}
const EVENT_MAX = 16;
const CONTACT_MAX = 12;

// ── モジュールの状態(ラン単位) ──
let lastGameTime = -1;
let blobs: BlobShot[] = [];
let blobSeq = 0;
const blobNumbers: BlobNumberLedger = new Map();
let orbit: SatelliteOrbit | null = null;
let orbitFade: { orbit: SatelliteOrbit; at: number } | null = null;
/** 持ち替えている間に立った旗。衛星弾を持ち直して一度動くまで、指を離しても(クリックしても)放たない。増えるのは止めない(構えていれば勝手に増える)。 */
let satNeedsMove = false;
/** 衛星弾: 前の step で画面に指が触れていた(スマホ)。離した瞬間の検出用。 */
let satPrevTouch = false;
/** 衛星弾: 前の step で主ボタン(マウス左/キー/コントローラー)を押していた(PC)。押した瞬間の検出用。 */
let satPrevClick = false;
/** 衛星弾: 放つきっかけが来たが、まだ放っていない(押されている/振っている/撃てない間の分を、明けた step で放つ)。画面に指を置き直したら取り消し。 */
let satReleasePending = false;
const satContactAt = new Map<string, number>();
let satShotSeq = 0;
let scanLastBeat = -1;
let scanFan: ScanFan | null = null;
const scanMarkedAt = new Map<string, number>();
let scanSweptIds: Set<string> = new Set();
let scanSweptAt = -1e9;
let events: NewGunsEvent[] = [];
let blobContacts: { x: number; y: number }[] = [];
let blobPushed: { x: number; y: number; dx: number; dy: number }[] = [];
let curseFlights: CurseFling[] = [];

const view: NewGunsView = { blobs, orbit, orbitFade, scanFan, scanMarkedAt, scanSweptIds, scanSweptAt, events, blobContacts, blobPushed, curseFlights };
const refreshView = (): void => {
  view.blobs = blobs; view.orbit = orbit; view.orbitFade = orbitFade; view.scanFan = scanFan;
  view.scanSweptIds = scanSweptIds; view.scanSweptAt = scanSweptAt; view.events = events;
  view.blobContacts = blobContacts; view.blobPushed = blobPushed; view.curseFlights = curseFlights;
};
const pushEvent = (ev: NewGunsEvent): void => {
  events = events.length >= EVENT_MAX ? [...events.slice(1), ev] : [...events, ev];
};

/** 描画用の読み口。 */
export const getNewGunsView = (): NewGunsView => view;

/** ラン境界(テスト・新しいランの検出から呼ぶ)。 */
export const resetNewGunsTick = (): void => {
  lastGameTime = -1;
  blobs = []; blobSeq = 0; blobNumbers.clear();
  orbit = null; orbitFade = null; satNeedsMove = false; satPrevTouch = false; satPrevClick = false; satReleasePending = false; satContactAt.clear(); satShotSeq = 0;
  scanLastBeat = -1; scanFan = null; scanMarkedAt.clear();
  scanSweptIds = new Set(); scanSweptAt = -1e9; events = []; blobContacts = []; blobPushed = []; curseFlights = [];
  refreshView();
};

/** 銃を撃てない状態(火炎放射器の封印と同じ並び。弾倉・リロードは各銃で別に見る)。 */
// meleeOk=格闘中でも撃てる銃(スキャンセンサーだけ・社長指示2026-11-09「銃、スキャンセンサーだけは動く様にしたい」)。刀の間は今どおり止める。
export const gunLocked = (p: Player, gameTime: number, gameWon: boolean, meleeOk = false): boolean =>
  p.health <= 0 || gameWon || (isMeleeOnlyMode(p) && !(meleeOk && !isKatanaMode(p))) || isAttackLocked() // 刀・格闘(research/BRAWLER.md §1)
  || (isSeekerActive(p, gameTime) && skillLevel(p, 'seeker') < 3)
  || isPvpIncapacitated(p.pvpPosture, gameTime)
  || isPlayerGrabbed(p, gameTime)
  || isHurtGunLocked(p, Date.now())
  || (SKATER_LOCK_ENABLED && p.skaterRiding);
setGunTechLockedFn((p, gameTime, gameWon) => gunLocked(p, gameTime, gameWon)); // 武器の技の「撃てない間」も同じ並び(循環 import を作らない差し込み)

/** 狙える敵(死神の徘徊体・死体を除く)。 */
const aimableEnemies = (enemies: readonly Enemy[]): Enemy[] =>
  enemies.filter(isAimableEnemy); // 式は utils/brawler.ts へ移して格闘と共有(research/BRAWLER.md §8-5)

/** 塊・回る弾が触れる敵(空中の跳び中は当たらない)。 */
const touchableEnemies = (enemies: readonly Enemy[]): Enemy[] =>
  aimableEnemies(enemies).filter(e => e.aiPhase !== 'jump');

/**
 * 銃の出す側の倍率(銃のスキル倍率=gunShotBaseDamage は撃つ時に掛け済み)。弾の当たり処理(useGameLoop)と同じ並び:
 * skillOutgoingDamageMult × 血の覚醒(銃) × sniperGunMult(相手ごと) × skillComboMasterMult(品質監査#11)。
 */
const outgoingGunMult = (p: Player, e: Enemy, gameTime: number): number => {
  const st = useGameStore.getState();
  return skillOutgoingDamageMult(p) * skillBloodAwakenDamageMult(p) * sniperGunMult(p, e)
    * skillComboMasterMult(p, gameTime, st.meleeFinishComboCount, st.meleeFinishComboUntil);
};

/** 弾で倒した時のドロップの設定(URL のツマミは useGameLoop のモジュール定数なので受け取る)。 */
export type NewGunsKillCtx = Pick<GunKillDropCtx, 'indoor' | 'ammoSmart' | 'ammoDirector' | 'noAmmoRun'>;
let killCtx: NewGunsKillCtx | null = null;

/**
 * 1回のダメージを当てる。倒したら、弾で倒した時と同じ撃破演出とドロップ(dropGunKillLoot=品質監査#4)。
 * killChainSlowOk=false で連続撃破10体スローを出さない(塊弾の一定間隔の当たり=品質監査#12)。戻り値=数字に出す量。
 */
// mk = 熟練度のキー(呼び口が持つ=塊弾=glauncher・衛星の接触=shotgun。倍率は呼び口の式で掛け済み=ここでは包むだけ)。
const hitEnemy = (e: Enemy, dmgIn: number, killChainSlowOk: boolean | undefined, mk: MasteryKey, dirX?: number, dirY?: number, stream = false): { killed: boolean; shown: number; weak: boolean; inLab: boolean } => {
  const st = useGameStore.getState();
  // WEAKNESS_LAB(research/GUN_WEAKNESS.md §4-4): 塊銃=グレネードガン・呪銃の衛星=ショットガン(銃のキーの頭)。部屋の外は倍率1・包みは null=今のまま。
  const wKind = isWeaknessActive() ? gunWeakKindOfKey(mk) : null;
  // 武器の熟練度スキル(research/WEAPON_SKILLS.md §3): 弱点特化(グラヴィティガン)は弱点の当たりの返りを上書き、
  // 当たった時の倍率(崩れ狙い・火に油・凍砕・撃ち落とし)はその銃(mk)のスキルだけ。
  const w = wsWeakHit(weakHit(e, wKind), weaponSkillOf(st.player, mk, 'weak-spot'));
  const wsMult = wsHitDamageMult(st.player, mk, {
    broken: isBossPostureBroken(e, st.gameTime), burning: isEnemyBurningForSkill(e, st.gameTime),
    slowed: isEnemySlowedForSkill(e, st.gameTime), airborne: brawlerAirborne(e, Date.now()),
  });
  const dmg = dmgIn * w.dmgMult * wsMult;
  const shotSince = Date.now(); // この当たりで書かれる lastHit はこれ以降
  // ★体勢(POSTURE_SPEC §3/§4・§6 A2): プレイヤー本人の銃弾=ほかの銃と同じ判定。この口は会心を振らない(crit=false)ので会心の削りは無く、
  // 当たる前の敵がクリティカル中なら最低1%(gunShotChip)。
  const before = st.enemies.find(x => x.id === e.id) ?? e;
  const postureChip = gunShotChip(null, isEnemyInCritState(before, st.gameTime));
  const killed = withWeakKind(w.inLab ? wKind : null, () => withMastery(mk, () => st.damageEnemy(e.id, dmg, false, false, false, 'gun', 'player', null, 1, null, killChainSlowOk, undefined, { chip: postureChip })));
  // 撃たれた時の押し戻し(utils/shotRecoil.ts・アイドルと変異塊の代理だけ)。向きが渡されない当たりはプレイヤー→敵の向き。
  // stream=継続して当たるもの(塊弾の200msごとの脈)=押し続ける力として渡す(1発ごとのしゃっくりにしない)。回る弾の接触は1発の弾扱い。
  if (hasShotRecoil(e.type)) {
    const pl = st.player;
    const dx = dirX ?? (e.x + e.width / 2 - (pl.x + pl.width / 2));
    const dy = dirY ?? (e.y + e.height / 2 - (pl.y + pl.height / 2));
    useGameStore.setState(s => {
      const cur = s.enemies.find(x => x.id === e.id);
      if (!cur || !(cur.lastHit >= shotSince)) return {};
      const acc = new Map<string, ShotHitAcc>();
      addShotHit(acc, e.id, dx, dy, cur.lastHitDmg, stream);
      const next = stampShotHits(s.enemies, acc, shotSince);
      return next === s.enemies ? {} : { enemies: next as Enemy[] };
    });
  }
  if (killed) {
    playEnemyDeath();
    const k = killCtx ?? { indoor: st.indoorMode, ammoSmart: true, ammoDirector: true, noAmmoRun: false };
    dropGunKillLoot(e, { ...k, player: useGameStore.getState().player, gameTime: st.gameTime, dirX, dirY });
  }
  return { killed, shown: dmg, weak: w.weak, inLab: w.inLab };
};

export interface NewGunsTickInput {
  gameTime: number;
  /** この step の秒(スローモーション込みのシム時間)。 */
  dtSec: number;
  /** 移動の入力がある(キーボード or スティック)。 */
  moveInput: boolean;
  /**
   * 呪銃(衛星弾)の放つきっかけ(社長指示2026-12-04「指を離すと発射」「PCはクリックで発射 コントローラーも」)。
   * touchHeld=スマホの画面に指が触れている(true→false の瞬間に放つ)。省略時は moveInput。
   * clickHeld=PC の主ボタン(マウス左/キー/コントローラー=utils/pcPress)を押している(false→true の瞬間に放つ)。省略時は false。
   */
  touchHeld?: boolean;
  clickHeld?: boolean;
  /** 弾で倒した時のドロップの設定(省略時は既定=通常のラン)。 */
  killCtx?: NewGunsKillCtx;
}

export const tickNewGuns = (input: NewGunsTickInput): void => {
  const { gameTime, dtSec } = input;
  killCtx = input.killCtx ?? null;
  if (gameTime < lastGameTime) resetNewGunsTick(); // 新しいラン
  lastGameTime = gameTime;
  const st0 = useGameStore.getState();
  const p0 = st0.player;
  const active = getActiveGun(p0);
  // 何も持たず、場にも何も残っていない=何もしない(store へ1度も書かない)。
  const owns = p0.weapons.some(w => w.key === BLOB_WEAPON_KEY || w.key === SATELLITE_WEAPON_KEY || w.key === SCAN_WEAPON_KEY);
  if (!owns && blobs.length === 0 && orbit === null && orbitFade === null && scanFan === null && curseFlights.length === 0) return;
  // 銃の装備を外している間(装備中の銃の枠タップ・utils/autoFireToggle)は、刀・格闘と同じく撃てない扱い。
  const unequipped = !playerAutoFireAllowed(st0);
  const locked = unequipped || gunLocked(p0, gameTime, st0.gameWon);
  const techHold = isGunTechHoldingFire(); // ★武器の技の溜め中はオート射撃を止める(§1)
  tickBlob(gameTime, dtSec, active?.key === BLOB_WEAPON_KEY && !locked && !techHold);
  tickSatellite(gameTime, dtSec, active?.key === SATELLITE_WEAPON_KEY, locked, input.moveInput, input.touchHeld ?? input.moveInput, input.clickHeld ?? false);
  tickScan(gameTime, active?.key === SCAN_WEAPON_KEY, unequipped || gunLocked(p0, gameTime, st0.gameWon, true), techHold);
  if (curseFlights.length > 0) stepCurseFlights(gameTime);
  refreshView();
};

// ─────────────────────────────────────────────────────────────────────────
// 塊弾
const tickBlob = (gameTime: number, dtSec: number, canFire: boolean): void => {
  if (canFire) tryFireBlob(gameTime);
  if (blobs.length === 0) { blobContacts = []; blobPushed = []; return; }
  const st = useGameStore.getState();
  const touch = touchableEnemies(st.enemies);
  // 押しのけられる敵(区分のノックバック耐性に従う=ボス・強個体は押さない。固定の敵も押さない)。
  const pushableIds = new Set(touch.filter(en => !resistsChipKnockback(en.type) && !en.fixed).map(en => en.id));
  const isPushable = (e: { id: string }): boolean => pushableIds.has(e.id);
  const isBlocked = (r: { x: number; y: number; width: number; height: number }): boolean => {
    const res = resolveShieldWalls(r);
    return Math.abs(res.x - r.x) > 0.5 || Math.abs(res.y - r.y) > 0.5;
  };
  const next: BlobShot[] = [];
  const pushSum = new Map<string, { dx: number; dy: number }>();
  const holdPulled = new Set<string>(); // 技のブラックホールに引かれている敵(紫の引きずりの土埃は出さない)
  const hits: { blob: BlobShot; ids: string[] }[] = [];
  for (const b of blobs) {
    if (isBlobExpired(b, gameTime)) continue;
    const r = stepBlobShot(b, dtSec, gameTime, touch, isBlocked, isPushable);
    next.push(r.blob);
    for (const pu of r.pushes) {
      if (b.hold) holdPulled.add(pu.id);
      const cur = pushSum.get(pu.id);
      if (cur) { cur.dx += pu.dx; cur.dy += pu.dy; } else pushSum.set(pu.id, { dx: pu.dx, dy: pu.dy });
    }
    if (r.hitIds.length > 0) hits.push({ blob: r.blob, ids: r.hitIds });
    if (r.stoppedNow) {
      // 止まった形: 進む向きへの扇形の土埃+地面のひび(描画=pixi/newGunsFx.ts)。広がる円は出さない。
      pushEvent({ kind: 'blob-stop', at: gameTime, x: r.blob.x + r.blob.dirX * BLOB_RADIUS_PX, y: r.blob.y + r.blob.dirY * BLOB_RADIUS_PX, dirX: r.blob.dirX, dirY: r.blob.dirY });
      playSfx('heavy-impact', 0.35);
    }
  }
  blobs = next;
  // 塊に触れた卵は割れる(塊は止まらない)。 // ★卵も割る(社長実機報告2026-11-09「銃の弾や爆発、一部格闘の技などで緑の卵が割れない。」)
  if (blobs.length > 0 && st.breakableProps.length > 0) {
    useGameStore.getState().breakEggsWhere(egg => blobs.some(b => !isBlobFading(b, gameTime) && circleHitsEgg(egg, b.x, b.y, blobHitRadius(b, gameTime))));
  }
  // 描画用: 触れている敵との接点(火の粉/湯気)と、押された敵の足元(引きずりの土埃)。判定には使わない。
  const contacts: { x: number; y: number }[] = [];
  for (const b of blobs) {
    if (b.hold || gameTime - b.bornAt >= BLOB_LIFE_MS - BLOB_FADE_MS) continue; // 技のブラックホールの接点の絵は pixi/gunTechFx.ts が描く
    for (const e of touch) {
      if (contacts.length >= CONTACT_MAX) break;
      const qx = Math.max(e.x, Math.min(b.x, e.x + e.width)), qy = Math.max(e.y, Math.min(b.y, e.y + e.height));
      if ((qx - b.x) ** 2 + (qy - b.y) ** 2 <= (blobHitRadius(b, gameTime) + 3) ** 2) contacts.push({ x: qx, y: qy });
    }
  }
  blobContacts = contacts;
  const pushedFx: { x: number; y: number; dx: number; dy: number }[] = [];
  for (const [id, pu] of pushSum) {
    if (pushedFx.length >= CONTACT_MAX) break;
    if (holdPulled.has(id)) continue;
    const e = touch.find(x => x.id === id);
    if (e) pushedFx.push({ x: e.x + e.width / 2, y: e.y + e.height, dx: pu.dx, dy: pu.dy });
  }
  blobPushed = pushedFx;
  // 押しのけ: 行ける帯(clampRectToPlayableArea)と壁(resolveShieldWalls)の内側へ収める。
  if (pushSum.size > 0) {
    const ctx = shieldPlayableCtx();
    useGameStore.setState(s => ({
      enemies: s.enemies.map(e => {
        const pu = pushSum.get(e.id);
        if (!pu) return e;
        const walled = resolveShieldWalls({ x: e.x + pu.dx, y: e.y + pu.dy, width: e.width, height: e.height });
        const c = clampRectToPlayableArea(walled.x, walled.y, e.width, e.height, ctx, e.x);
        return { ...e, x: c.x, y: c.y };
      }),
    }));
  }
  if (hits.length > 0) {
    const p = useGameStore.getState().player;
    for (const h of hits) {
      for (const id of h.ids) {
        const e = useGameStore.getState().enemies.find(x => x.id === id);
        if (!e || isCorpse(e)) continue;
        const dmg = Math.max(1, h.blob.tickDamage * outgoingGunMult(p, e, gameTime) * masteryMultOf(p, BLOB_WEAPON_KEY)); // 小数のまま(9.5)。数字はまとめで丸める。熟練度: 塊銃(武器ごと)
        const blobHit = hitEnemy(e, dmg, false, BLOB_WEAPON_KEY, h.blob.dirX, h.blob.dirY, true);
        // 空中の敵への倍率(§16): この数字は敵を名指ししないので、damageEnemy が掛けた倍率をここで読んでまとめに足す(案A)。
        const v = accumulateBlobNumber(blobNumbers, id, blobHit.shown * takeAirNumberMult(id), gameTime);
        if (v !== null) {
          const marked = isScanMarked(e, gameTime);
          useGameStore.getState().spawnDamageNumber(e.x + e.width / 2, e.y, v, false, { scanMarked: marked, ...weakNumberOpts(blobHit) }); // WEAKNESS_LAB: 弱点の数字=跳ねる
        }
      }
    }
  }
  const alive = new Set(useGameStore.getState().enemies.map(e => e.id));
  pruneBlobNumberLedger(blobNumbers, alive, gameTime);
};

const tryFireBlob = (gameTime: number): void => {
  const st = useGameStore.getState();
  const p = st.player;
  const gun = p.weapons.find(w => w.key === BLOB_WEAPON_KEY);
  if (!gun || p.activeWeaponId !== gun.id) return;
  if (isReloading(p, gun.id) || (gun.magazine ?? 0) <= 0) return;
  const now = Date.now();
  if (now - gun.lastFired < effectiveFireCooldown(gun, p)) return;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  const range = gunEffectiveRangePx(gun, p);
  const target = pickNearestTarget(pcx, pcy, projLabAimable(aimableEnemies(st.enemies)), gameTime, range * range); // ?proj=1 研究所の門
  if (!target) return;
  const dx = target.x + target.width / 2 - pcx, dy = target.y + target.height / 2 - pcy;
  const dl = Math.max(0.001, Math.hypot(dx, dy));
  const dirX = dx / dl, dirY = dy / dl;
  // 銃のスキル倍率(撃った時点の弾倉で)。CATALOG の damage はカウンターの元値なので、塊の1回の値は定数から(品質監査#13)。
  const tickDamage = gunShotBaseDamage({ damage: BLOB_TICK_DAMAGE, magazine: gun.magazine, key: gun.key }, p, gameTime);
  // プールの上限(古い順)。技のブラックホール(hold)は数えず、押し出しもしない。
  if (blobs.filter(b => !b.hold).length >= BLOB_MAX_ALIVE) { const oldest = blobs.findIndex(b => !b.hold); blobs = blobs.filter((_, i) => i !== oldest); }
  const sx = pcx + dirX * BLOB_MUZZLE_PX, sy = pcy + dirY * BLOB_MUZZLE_PX;
  blobs = [...blobs, createBlobShot(`blob-${gameTime}-${blobSeq++}`, sx, sy, dirX, dirY, gameTime, tickDamage)];
  useGameStore.setState(s => ({
    player: { ...s.player, weapons: s.player.weapons.map(w => (w.id === gun.id ? weaponAfterGunShot(w, s.player, now) : w)) },
  }));
  // スキル発動の表示: ゴーストシューターで弾倉が減らなかった(fireWeapon と同じ判定)。
  const magAfter = useGameStore.getState().player.weapons.find(w => w.id === gun.id)?.magazine ?? 0;
  if (magAfter >= (gun.magazine ?? 0) && skillLevel(p, 'ghost-shooter')) {
    notifySkillProc('ghost-shooter');
    spawnSkillProcFx('ghost-shooter', sx, sy); // 銃口を白く小さく光らせる(社長指示2026-11-05)
  }
  playSfx(gunFireSfxKey(gun.category, gun.key));
  const rs = recoilSpecForWeapon(gun);
  st.triggerKick(rs.kickPx, rs.kickMs, -dirX, -dirY, rs.overshoot);
  pushEvent({ kind: 'blob-fire', at: gameTime, x: sx, y: sy, dirX, dirY }); // 銃口から前へ吹く煙1本(描画)
};

/**
 * ★武器の技「ブラックホール」(research/WEAPON_TECHNIQUES.md §2): 塊弾の塊を、前方へ出て留まる形で1つ置く(引き寄せは塊弾の式×倍率・触れている敵は塊弾と同じ200msごとの当たり)。
 * 1回の当たりの量は塊弾と同じ(撃った時点の銃のスキル倍率込み)。弾倉は呼び手(gunTechRun)が使う。置けたら true。
 */
export const spawnGunTechBlackHole = (
  gameTime: number, sx: number, sy: number, dirX: number, dirY: number,
  hold: { travelPx: number; travelMs: number; lifeMs: number; pullRadius: number; pullMult: number },
): boolean => {
  const st = useGameStore.getState();
  const p = st.player;
  const gun = p.weapons.find(w => w.key === BLOB_WEAPON_KEY);
  if (!gun) return false;
  const l = Math.hypot(dirX, dirY) || 1;
  const tickDamage = gunShotBaseDamage({ damage: BLOB_TICK_DAMAGE, magazine: gun.magazine, key: gun.key }, p, gameTime);
  const b = createBlobShot(`blob-hole-${gameTime}-${blobSeq++}`, sx, sy, dirX / l, dirY / l, gameTime, tickDamage);
  blobs = [...blobs.filter(x => !x.hold), { ...b, hold: { ox: sx, oy: sy, ...hold } }]; // 留まる塊は1つまで(次の技で置き換える)
  refreshView();
  return true;
};

setGunTechBlackHoleFn(spawnGunTechBlackHole); // 武器の技の「ブラックホール」の置き口(循環 import を作らない差し込み)

/**
 * ★武器の技「全弾発射」が塊弾を1発撃つ(塊弾の通常の撃ち方=tryFireBlob と同じ塊・同じ上限・同じ煙と音と反動。向きは技が決める)。
 * 弾倉は呼び手(gunTechRun)が使う。撃てたら true。
 */
export const spawnGunTechBurstBlob = (gameTime: number, dirX: number, dirY: number): boolean => {
  const st = useGameStore.getState();
  const p = st.player;
  const gun = p.weapons.find(w => w.key === BLOB_WEAPON_KEY);
  if (!gun) return false;
  const l = Math.hypot(dirX, dirY) || 1;
  const dx = dirX / l, dy = dirY / l;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  const tickDamage = gunShotBaseDamage({ damage: BLOB_TICK_DAMAGE, magazine: gun.magazine, key: gun.key }, p, gameTime);
  if (blobs.filter(b => !b.hold).length >= BLOB_MAX_ALIVE) { const oldest = blobs.findIndex(b => !b.hold); blobs = blobs.filter((_, i) => i !== oldest); }
  const sx = pcx + dx * BLOB_MUZZLE_PX, sy = pcy + dy * BLOB_MUZZLE_PX;
  blobs = [...blobs, createBlobShot(`blob-${gameTime}-${blobSeq++}`, sx, sy, dx, dy, gameTime, tickDamage)];
  playSfx(gunFireSfxKey(gun.category, gun.key));
  const rs = recoilSpecForWeapon(gun);
  st.triggerKick(rs.kickPx, rs.kickMs, -dx, -dy, rs.overshoot);
  pushEvent({ kind: 'blob-fire', at: gameTime, x: sx, y: sy, dirX: dx, dirY: dy });
  refreshView();
  return true;
};
setGunTechBlobShotFn(spawnGunTechBurstBlob); // 全弾発射の塊弾の口(循環 import を作らない差し込み)

// ─────────────────────────────────────────────────────────────────────────
// 衛星弾
/** 呪い殺すの弾き出し: 止まる時刻(全弾同じ)に、止まった所で爆ぜる。死亡・決着では爆ぜずに消える。 */
const stepCurseFlights = (gameTime: number): void => {
  const st = useGameStore.getState();
  if (st.player.health <= 0 || st.gameWon) { curseFlights = []; return; }
  const due = curseFlights.filter(f => gameTime >= f.until);
  if (due.length === 0) return;
  curseFlights = curseFlights.filter(f => gameTime < f.until);
  due.forEach(f => gunTechCurseBurstAt(f.x1, f.y1, f.dmg, SATELLITE_WEAPON_KEY, f.i));
  gunTechCurseBurstSfx(due.length); // 音は2〜3発を同時に重ねる(一気に)
};

const tickSatellite = (
  gameTime: number, dtSec: number, holding: boolean, locked: boolean, moveInput: boolean, touchHeld: boolean, clickHeld: boolean,
): void => {
  // 放つきっかけ: スマホ=画面から指を離した瞬間 / PC・コントローラー=主ボタンを押した瞬間(押下の他の用途はそのまま=ここは読むだけ)。
  // 画面に指を置き直したら(離した分の持ち越しを)取り消す。
  // ★武器の技(research/WEAPON_TECHNIQUES.md §5 #6): PC・パッドも「短く押して離した瞬間に放つ」(押した瞬間から変えた=0.5秒押す呪い殺すを出せるように)。
  // 技(呪い殺す)に使われた離しでは放たない。
  const released = (satPrevTouch && !touchHeld) || (satPrevClick && !clickHeld);
  if (released && !gunTechReleaseConsumed()) satReleasePending = true;
  else if ((touchHeld && !satPrevTouch) || (clickHeld && !satPrevClick)) satReleasePending = false;
  satPrevTouch = touchHeld;
  satPrevClick = clickHeld;
  const st = useGameStore.getState();
  const p = st.player;
  // 軌道の根元=足元(扇と同じ)。楕円の位置は satelliteOrbitPoint(絵と同じ関数)。
  const pcx = p.x + p.width / 2, pcy = p.y + p.height;
  if (orbitFade && gameTime - orbitFade.at > 400) orbitFade = null;
  // 消えるのは死亡・出撃の終わり・衛星弾を手放した時だけ(持ち替えでは消えない=社長決定2026-10-18)。寿命は無い。
  const ownsSat = p.weapons.some(w => w.key === SATELLITE_WEAPON_KEY);
  if (p.health <= 0 || st.gameWon || !ownsSat) {
    if (orbit && orbit.slots.length > 0) orbitFade = { orbit, at: gameTime };
    orbit = null; satNeedsMove = false; satReleasePending = false;
    return;
  }
  if (!holding && !orbit) { noteGunTechOrbitCount(0); consumeGunTechCurse(); return; }
  if (!orbit) orbit = emptySatelliteOrbit();
  // ★武器の技「呪い殺す」: 回っている弾を全部、主人公から外向きへ少し弾き出し(当たりなし・加減速)、止まった所で同時に爆ぜる
  // (1発ごとに範囲の当たり・社長指示2026-12-05「少しプレイヤーから弾いてから爆発」)。弾は軌道から無くなる。
  if (consumeGunTechCurse() && orbit.slots.length > 0) {
    const cursePoses = satelliteBulletPoses(orbit, pcx, pcy, gameTime);
    const cdmg = Math.max(1, Math.round(gunShotBaseDamage({ damage: SAT_SHOT_DAMAGE, magazine: undefined, key: SATELLITE_WEAPON_KEY }, p, gameTime)
      * skillOutgoingDamageMult(p) * skillBloodAwakenDamageMult(p) * masteryMultOf(p, SATELLITE_WEAPON_KEY)));
    orbit = emptySatelliteOrbit();
    satReleasePending = false;
    curseFlights = [...curseFlights, ...curseFlings(cursePoses, pcx, pcy, gameTime, cdmg, `curse-${gameTime}-${satShotSeq++}`)];
  }
  noteGunTechOrbitCount(orbit.slots.length);
  // 持ち替えている間は増えない・放たない(指を離しても/クリックしても放たない)。持ち直すと動かなくても増え始め、
  // 放つのは持ち直してから一度動き、指を離した(クリックした)瞬間(放つ挙動は旧のまま)。
  if (!holding) satNeedsMove = true;
  else if (moveInput) satNeedsMove = false;
  if (!holding || satNeedsMove || orbit.slots.length === 0) satReleasePending = false;
  const nowMs = Date.now();
  // 押されて動いている間・近接を振っている間は増えない(放出の時計も進めない=保留)。
  const forced = (p.knockbackUntil !== undefined && nowMs < p.knockbackUntil)
    || dashModeAt(p, nowMs) !== null
    || nowMs < (p.lungeUntil ?? 0) || nowMs < p.shijinSlideUntil;
  const swinging = (p.meleeSwingAt || 0) > 0 && nowMs - p.meleeSwingAt >= 0 && nowMs - p.meleeSwingAt < PLAYER_MELEE_SWING_MS;
  // 構えている間は動かなくても勝手に増える(社長指示2026-12-05「勝手に貯まるようにして」。技=呪い殺すの溜め中も増える)。
  const gs = satelliteGrowState(holding, forced || swinging);
  const step = stepSatelliteOrbit(orbit, dtSec * 1000, { growing: gs.growing, held: gs.held, locked: holding && locked, released: satReleasePending }, gameTime, pcx, pcy);
  const prevAngVel = orbit.angVel;
  orbit = step.orbit;
  if (step.release) { satReleasePending = false; releaseSatellites(step.release, prevAngVel, gameTime); }
  // 回っている弾も当たる(敵ごとに400msに1回・弾は消えない)。持ち替えていても当たる。
  // 銃を撃てない間(gunLocked=シーカー・掴まれ・紫/daze・被弾の復帰・刀モード・スケボー等)は、構えているかに
  // 関係なく当たりを止める(回り続けるのは構わない=品質監査2巡目#1)。
  if (locked || orbit.slots.length === 0) return;
  const poses = satelliteBulletPoses(orbit, pcx, pcy, gameTime);
  // 回っている弾に触れた卵は割れる(弾は消えない)。 // ★卵も割る(社長実機報告2026-11-09「銃の弾や爆発、一部格闘の技などで緑の卵が割れない。」)
  if (st.breakableProps.length > 0) useGameStore.getState().breakEggsWhere(egg => poses.some(ps => circleHitsEgg(egg, ps.x, ps.y, SAT_BULLET_RADIUS_PX)));
  const touch = touchableEnemies(st.enemies);
  const contactBase = gunShotBaseDamage({ damage: SAT_CONTACT_DAMAGE, magazine: undefined, key: SATELLITE_WEAPON_KEY }, p, gameTime);
  for (const e of touch) {
    if (!satelliteContactReady(satContactAt.get(e.id), gameTime)) continue;
    // 軌道の外側の敵は早めに捨てる(半径+敵の大きさより遠い)。
    const ecx = e.x + e.width / 2, ecy = e.y + e.height / 2;
    if (Math.hypot(ecx - pcx, ecy - pcy) > SAT_ORBIT_RADIUS_PX + Math.max(e.width, e.height) + 12) continue; // 足元からの粗い足切り(余裕あり)
    const touching = poses.find(ps => satelliteTouchesRect(ps.x, ps.y, e));
    if (!touching) continue;
    satContactAt.set(e.id, gameTime);
    const live = useGameStore.getState().enemies.find(x => x.id === e.id);
    if (!live || isCorpse(live)) continue;
    const dmg = Math.max(1, Math.round(contactBase * outgoingGunMult(p, live, gameTime) * masteryMultOf(p, SATELLITE_WEAPON_KEY))); // 熟練度: 衛星の接触=呪銃(武器ごと)
    const satHit = hitEnemy(live, dmg, undefined, SATELLITE_WEAPON_KEY, touching.tx, touching.ty);
    useGameStore.getState().spawnDamageNumber(ecx, live.y, satHit.shown, false, { enemyId: live.id, ...weakNumberOpts(satHit) }); // WEAKNESS_LAB: 数字は弱点の倍率の後(訓練は dmg そのまま)・弱点でない=グレー寄り
    useGameStore.getState().spawnBurst(touching.x, touching.y, '#e8b25a', 4, touching.tx, touching.ty);
  }
  if (satContactAt.size > 64) {
    for (const [id, at] of satContactAt) if (gameTime - at > 2000) satContactAt.delete(id);
  }
};

const releaseSatellites = (poses: SatelliteBulletPose[], angVel: number, gameTime: number): void => {
  const st = useGameStore.getState();
  const p = st.player;
  const gun = p.weapons.find(w => w.key === SATELLITE_WEAPON_KEY);
  if (!gun) return;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height; // 軌道の根元(足元)。散る先の方位もここから測る
  const reach = SAT_SHOT_RANGE_PX + SAT_ORBIT_RADIUS_PX;
  const near = projLabAimable(aimableEnemies(st.enemies)) // ?proj=1 研究所の門
    .map(e => ({ e, d: Math.hypot(e.x + e.width / 2 - pcx, e.y + e.height - pcy) })) // 足元どうし
    .filter(x => x.d <= reach)
    .sort((a, b) => a.d - b.d)
    .slice(0, poses.length)
    .map(x => ({ id: x.e.id, azimuthRad: Math.atan2(x.e.y + x.e.height - pcy, x.e.x + x.e.width / 2 - pcx) }));
  const targets = assignSatelliteTargets(poses.map(ps => Math.atan2(ps.ry, ps.rx)), near);
  const damage = gunShotBaseDamage({ damage: SAT_SHOT_DAMAGE, magazine: undefined, key: SATELLITE_WEAPON_KEY }, p, gameTime); // CATALOG の damage はカウンターの元値(品質監査#13)
  const critChance = gunShotCritChance(gun, p, gameTime);
  const now = Date.now();
  const size = 8;
  poses.forEach((ps, i) => {
    const dir = satelliteReleaseDir(ps, angVel);
    const proj: Projectile = {
      id: `sat-${now}-${satShotSeq++}`,
      x: ps.x - size / 2, y: ps.y - size / 2, width: size, height: size,
      speed: SAT_SHOT_SPEED_PX_PER_SEC, damage, direction: dir,
      weaponType: 'shotgun', weaponKey: SATELLITE_WEAPON_KEY,
      masteryKey: SATELLITE_WEAPON_KEY, // 熟練度: 呪銃の放たれた弾=呪銃(武器ごと。倍率は当たる所で掛ける)
      duration: SAT_SHOT_DURATION_MS, createdAt: now,
      passthrough: false, hitEnemies: [], hostile: false, reflected: false,
      critChance,
      ...(targets[i] !== undefined ? { targetEnemyId: targets[i], homingPellet: true as const, homingTurnRadiusPx: SAT_SHOT_TURN_RADIUS_PX } : {}),
    };
    st.addProjectile(proj);
  });
  useGameStore.setState(s => ({
    player: { ...s.player, weapons: s.player.weapons.map(w => (w.id === gun.id ? { ...w, lastFired: now } : w)) },
  }));
  playSfx('satellite-release'); // 放つ瞬間の専用の音(金属の澄んだ鳴り)
  // 放った形: 各弾の進む向きへ伸びる線(描画)。広がる円は出さない。
  pushEvent({
    kind: 'sat-release', at: gameTime, x: pcx, y: pcy, dirX: 0, dirY: 0,
    dirs: poses.map(ps => { const d = satelliteReleaseDir(ps, angVel); return { x: ps.x, y: ps.y, dx: d.x, dy: d.y }; }),
  });
};

// ─────────────────────────────────────────────────────────────────────────
// スキャンセンサー
const SCAN_FAN_FADE_MS = 260;

const tickScan = (gameTime: number, holding: boolean, locked: boolean, techHold = false): void => {
  // 手動の近接で起爆した敵の重ねを消す(前のフレームの近接の各経路が予約した分・§4-2)。弾ける輪と音。
  const det = drainScanDetonations();
  if (det) {
    useGameStore.setState(s => ({ enemies: s.enemies.map(e => (det.has(e.id) ? { ...e, ...SCAN_DETONATED } : e)) }));
    const st0 = useGameStore.getState();
    for (const [, c] of det) {
      st0.spawnRing(c.x, c.y, 8, 70, 'rgba(159,216,208,0.95)', 4, 380);
      st0.spawnRing(c.x, c.y, 4, 44, 'rgba(255,255,255,0.9)', 2, 240);
      st0.spawnBurst(c.x, c.y, '#9fd8d0', 14);
    }
    playSfx('homing-fire', 0.45, undefined, 1.25);
  }
  const beat = scanBeatWithBoost(gameTime, SCAN_BEAT_MS, gunTechScanBoost()); // ★武器の技「高速スキャン」を溜めている間は拍が速い(溜めの間も撃ち続ける=techHold は高速スキャンでは立たない)
  if (scanLastBeat < 0) scanLastBeat = beat; // ランの頭(または初めて見た拍)は拍としない
  const st = useGameStore.getState();
  const p = st.player;
  if (beat !== scanLastBeat) {
    scanLastBeat = beat;
    if (holding && !locked && !techHold) {
      // ★届く範囲で一番近い敵へ自動で向ける(社長指示2026-11-07)。居なければ向いている方(照準の慣性ベクトル→無ければ最後の向き)。
      // 候補は掃き終わりの判定と同じ(狙える敵・クリティカル状態は除く=印が入らない敵へ向けない)。
      const auto = pickScanAutoAimDir(p.x + p.width / 2, p.y + p.height, projLabAimable(aimableEnemies(st.enemies)).filter(e => !isScanCrit(e, gameTime))); // ?proj=1 研究所の門
      let dx = auto?.dirX ?? p.aimX, dy = auto?.dirY ?? p.aimY;
      if (Math.hypot(dx, dy) < 0.001) { dx = p.lastDirection?.x ?? 1; dy = p.lastDirection?.y ?? 0; }
      const dl = Math.hypot(dx, dy) || 1;
      scanFan = { beat, startAt: gameTime, dirX: dx / dl, dirY: dy / dl, resolved: false, marked: false };
    }
  }
  if (!scanFan) return;
  if (!scanFan.resolved) {
    if (!holding || locked) {
      // 掃き終わる前に持ち替えた=印は付かない(扇は途中から消える)。
      scanFan = { ...scanFan, resolved: true, marked: false, abortedAt: gameTime };
    } else if (gameTime - scanFan.startAt >= SCAN_SWEEP_MS) {
      // 地面に倒した扇(根元=プレイヤーの足元・敵は足元で見る)。描画と同じ関数で形を作る(scanSensor.ts)。
      // クリティカル状態(5重ね)の敵にはスキャンが入らない(社長指示)。
      const hits = pickScanFanHits(p.x + p.width / 2, p.y + p.height, scanFan.dirX, scanFan.dirY, aimableEnemies(st.enemies).filter(e => !isScanCrit(e, gameTime)));
      if (hits.length > 0) {
        const ids = new Set(hits.map(e => e.id));
        // §4-2: 1重ね増やす(減った後の重ね+1・最大5)。4→5重ねに上がった瞬間だけクリティカル状態(近接の会心と同じ止め方・ダメージ無し)。
        const pl = useGameStore.getState().player;
        const patches = new Map<string, Partial<Enemy>>();
        const critAt: { x: number; y: number }[] = [];
        let topStack = 0;
        for (const e of hits) {
          // 新しく付いた(切れていた)敵だけ「付いた瞬間」を打ち直す=輪の立ち上がり。延長は輪が満ちに戻るだけ。
          if (!isScanMarked(e, gameTime)) scanMarkedAt.set(e.id, gameTime);
          const before = scanStacksAt(e, gameTime);
          const add = scanMarkAddStack(e, gameTime);
          topStack = Math.max(topStack, add.scanStacks);
          let patch: Partial<Enemy> = add;
          if (scanStackReachedFull(before, add.scanStacks) && !isHangedman(e.type)) {
            // ヘッドショット状態(黄色の輪)=クリティカル状態。3秒で独自に解ける(社長指示)。雑魚・強個体は3秒の気絶、ボス級は会心の足止め。
            patch = { ...patch, scanCritUntil: gameTime + SCAN_CRIT_MS, scanMarkUntil: gameTime + SCAN_CRIT_MS };
            const bossStop = bossCritStopPatch(e, gameTime, pl.stunDurationMult ?? 1);
            if (bossStop) patch = { ...patch, ...bossStop };
            else if (!isBossType(e.type)) patch = { ...patch, stunUntil: Math.max(e.stunUntil ?? 0, gameTime + SCAN_CRIT_MS) };
            critAt.push({ x: e.x + e.width / 2, y: e.y + e.height / 2 });
          }
          patches.set(e.id, patch);
        }
        scanSweptIds = ids; scanSweptAt = gameTime; // 掃いて印が付いた敵の白い点滅(描画)
        useGameStore.setState(s => ({ enemies: s.enemies.map(e => { const pt = patches.get(e.id); return pt ? { ...e, ...pt } : e; }) }));
        // 重ねるほど音階で高く(根音→長2度→長3度→5度→長7度=4で解決前の緊張)。5重ねに上がった敵があれば会心の音と止まりの輪・揺れと光。
        const SCAN_STACK_PITCH = [1, 1, 1.122, 1.26, 1.498, 1.888];
        playSfx('homing-lock', 0.3, undefined, SCAN_STACK_PITCH[Math.min(SCAN_STACK_MAX, topStack)]);
        if (critAt.length > 0) {
          const st2 = useGameStore.getState();
          playSfx('headshot', 0.8); // 銃の会心と同じ音
          for (const c of critAt) { st2.spawnRing(c.x, c.y, 6, 30, 'rgba(250, 204, 21, 0.9)', 2, 260); st2.spawnCritImpact(c.x, c.y); }
        }
      }
      scanFan = { ...scanFan, resolved: true, marked: true };
    }
  }
  const endAt = scanFan.abortedAt ?? (scanFan.startAt + SCAN_SWEEP_MS);
  if (scanFan.resolved && gameTime - endAt > SCAN_FAN_FADE_MS) scanFan = null;
  if (scanMarkedAt.size > 64) {
    for (const [id, at] of scanMarkedAt) if (gameTime - at > 4000) scanMarkedAt.delete(id);
  }
};
