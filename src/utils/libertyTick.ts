// 解放軍群(変異)のコントローラ(research/LIBERTY_HORDE.md)。useGameLoop が毎フレーム1回呼ぶ。
// 流儀は英雄(heroTick)と同じ「store を読んで patch を書く」。旗手と、列に並ぶ/戻るバット男を動かすのはここだけ
// (updateEnemies は旗手と isHordeFollower を素通り)。向かっていく(chase)バット男は通常AIへ任せる。
//
// 掟:
//  - 移動は必ず ①障害物(resolveBountyMove)→ ②行ける帯(clampRectToPlayableArea)の順で通す。
//  - 旗手の攻撃は旗振りだけ(プレイヤーが体の縁から120px以内・§4b)。叫ぶのは画面に入っている時だけ(見つける条件に「画面内」を含む)。
import { bossLowHpCdMult } from './bossLowHpCd';
import { projSeen, projViewCam, projGameBandPick, projFadeHidden } from './projGameView'; // ★#38=A: ?proj=1 の「見えているか」はゲームの画面(§3-9d)
import { brawlerHeldNow } from './brawlerCombo'; // 格闘の食らいの固まり(ボス級も・research/BRAWLER.md §11-1)
import type { Enemy } from '../types/game';
import { useGameStore, resolveBountyMove, SCREAMER_WINDUP_MS, SCREAMER_BUFF_MS, screamerWindupFx, screamerCryFx, cancelScreamerWindupFx, type PumpkinBlast } from '../store/gameStore';
import { clampRectToPlayableArea, type PlayableAreaCtx } from '../world/playableArea';
import { isCorpse, spawnEnemyAtWithTier } from './enemyUtils';
import { isPointInZoomedViewport, zoomedViewportBounds } from './cameraZoom';
import { playSfx } from '../audio/audioManager';
import { npcSfxDistGain } from './npcSfx';
import { HERO_PATROL_SPEED, HERO_STRIKE_MS, HERO_FLINCH_MS, heroPatrolNext, heroRestMs } from './heroScript';
import { HERO_PATROL_DETOUR_PX, HERO_PATROL_DETOUR_MS } from './heroTick';
import { bossFaceWant, bossFaceDeadzonePx } from './bossFacing';
/** 旗手が相手の方を向く。相手が体の真上・真下(体の幅の35%以内)なら今の向きのまま(社長報告2026-10-06「右向いたり左向いたりを高速で繰り返す」)。 */
const libFaceToward = (bearer: Enemy, bx: number, targetX: number): 1 | -1 =>
  bossFaceWant(((bearer.heroFaceX ?? -1) >= 0 ? 1 : -1), bx, targetX, bossFaceDeadzonePx(bearer.width));
import {
  LIB_ESCORTS, LIB_SLOT_GAP_PX, LIB_TRAIL_STEP_PX, LIB_TRAIL_MAX, LIB_LOSE_RANGE_MULT, LIB_LOSE_MS,
  LIB_RETURN_SPEED, LIB_RETURN_ARRIVE_PX, LIB_REFILL_BEHIND_PX, LIB_RETURN_EASE_PER_S, LIB_BEARER_ACCEL,
  LIB_HEAD_PX, LIB_SCREAM_FX_SCALE, LIB_HIT_ALERT_MS, LIB_RETREAT_RANGE_PX, LIB_RETREAT_SPEED, LIB_TURN_PER_S, libRetreatDir,
  LIB_VOLLEY_CAST_MS, LIB_VOLLEY_COOLDOWN_MS, LIB_VOLLEY_FIRST_DELAY_MS, LIB_ARROW_RADIUS, LIB_ARROW_DAMAGE, LIB_ARROW_STUCK_MS,
  libVolleyArrows, type LibArrow,
  LIB_FLAG_TRIGGER_PX, LIB_FLAG_WINDUP_MS, LIB_FLAG_RECOVER_MS, LIB_FLAG_COOLDOWN_MS, LIB_FLAG_DAMAGE, edgeDistToRectPt, libFlagFan,
  trailPointAt, maleBatId, hordeJitter, libSees, LIB_SIGHT_FRONT_PX,
} from './libertyScript';

export interface LibertyTickState {
  activeId: string | null;
  trail: { x: number; y: number }[];
  lostSince: number | null;
  stallRefAt: number; stallRefAng: number; stallRefX: number; stallRefY: number;
  detourR: number; detourUntil: number;
  /** 歩きの速さ(加減速つき)と、最後に進んだ向き(止まる間はこの向きのまま減速する)。 */
  speed: number; dirX: number; dirY: number;
  /** いま出ている溜めの予兆のID(崩されたら消す)。 */
  windupFx: string[];
  /** 今の交戦で叫んだ回数(2回目以降は画面の明滅・揺れを弱める)。 */
  cries: number;
  /** 矢の雨: まだ予告が出ていない矢(予告の出る時刻順)・見つけた時刻(最初の号令の起点)。 */
  volleyQueue: LibArrow[];
  alertSince: number | null;
  /** 旗手が生きている間の矢の写し(倒れた瞬間に引き継ぐため・亡骸は0.5秒で場から消える)。 */
  liveHits: { x: number; y: number; radius: number; bornAt: number; fireAt: number }[];
  liveStuck: { x: number; y: number; at: number; tilt: number }[];
  ownerX: number;
}
export const createLibertyTickState = (): LibertyTickState => ({
  activeId: null, trail: [], lostSince: null,
  stallRefAt: -1e9, stallRefAng: 0, stallRefX: 0, stallRefY: 0, detourR: 0, detourUntil: 0,
  speed: 0, dirX: 0, dirY: 0, windupFx: [], cries: 0, volleyQueue: [], alertSince: null,
  liveHits: [], liveStuck: [], ownerX: 0,
});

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
/** 中心座標を、その体が立てる左上座標へ(①障害物 → ②行ける帯)。 */
const placeAt = (e: Enemy, cx: number, cy: number): { x: number; y: number } => {
  const c = resolveBountyMove(cx - e.width / 2, cy - e.height / 2, { width: e.width, height: e.height });
  return clampRectToPlayableArea(c.x, c.y, e.width, e.height, playCtx());
};

const isFrozen = (e: Enemy, gt: number, nowMs: number): boolean =>
  (e.bossFullStunUntil !== undefined && gt < e.bossFullStunUntil)
  || (e.stunUntil !== undefined && gt < e.stunUntil)
  || (e.rootUntil !== undefined && gt < e.rootUntil)
  || (e.liftUntil !== undefined && nowMs < e.liftUntil)
  || (e.knockbackUntil !== undefined && nowMs < e.knockbackUntil);

/** 旗手のいちばん近い見つける相手(プレイヤー/守護霊)までの距離と、その相手のx。画面内の者だけ。 */
/**
 * 相手(プレイヤー・守護霊)のうち一番近い者の距離と x、そして向き付きの視界(`libSees`)で見つけたか。
 * 画面の内外は問わない(LIBERTY_HORDE §11 #1 の裁定=案A)。
 */
const sightDist = (bx: number, by: number, faceX: number, faceY: number): { d: number; x: number; seen: boolean } => {
  const st = useGameStore.getState();
  let best = Infinity, bestX = bx, seen = false;
  const look = (x: number, y: number) => {
    const d = Math.hypot(x - bx, y - by);
    if (d < best) { best = d; bestX = x; }
    if (libSees(bx, by, faceX, faceY, x, y)) seen = true;
  };
  const p = st.player;
  if (p.health > 0) look(p.x + p.width / 2, p.y + p.height / 2);
  const g = st.summons.find(s => s.kind === 'ghost-ally');
  if (g) look(g.x + g.width / 2, g.y + g.height / 2);
  return { d: best, x: bestX, seen };
};

/** 取り巻きのバット男を1体作る(赤レア・男の見た目・旗手のIDを持つ)。 */
export const makeHordeBat = (leader: Enemy, slot: number, x: number, y: number, gt: number, refill: boolean, chase: boolean): Enemy => {
  // 強さ・宝のランクは置く場所の区域で決まる(原点で作ると深層域に区域0の弱いコウモリが並ぶ・品質監査 A-2)。
  const b = spawnEnemyAtWithTier('bat', x, y, gt, 'red');
  const id = maleBatId(b.id);
  return {
    ...b, id,
    x: x - b.width / 2, y: y - b.height / 2,
    dormant: false,
    fixed: true, // 上限の間引き・距離の回収・イベントの一掃で消さない(別カウント・LIBERTY_HORDE §6)
    hordeLeaderId: leader.id, hordeSlot: slot, hordeRefill: refill,
    hordeState: chase ? 'chase' : 'follow',
  };
};

/**
 * 旗手1体ぶんの1フレーム。
 */
export const runLibertyTick = (bearer: Enemy, s: LibertyTickState, gt: number, dt: number, nowMs: number): void => {
  if (s.activeId !== bearer.id) Object.assign(s, createLibertyTickState(), { activeId: bearer.id });
  const st = useGameStore.getState();
  const bx = bearer.x + bearer.width / 2, by = bearer.y + bearer.height / 2;
  const patch: Partial<Enemy> = {};
  // 格闘の食らいの固まり(research/BRAWLER.md §11-1・社長指示2026-11-08「ボスも、雑魚と共通の止まりにしよう」)も同じ止め方(動かない・溜めは消さない)。
  const frozen = isFrozen(bearer, gt, nowMs) || brawlerHeldNow(bearer, gt, nowMs);

  // ---- 足跡(バット男が並ぶ道) ----
  const lastT = s.trail[s.trail.length - 1];
  if (!lastT || Math.hypot(bx - lastT.x, by - lastT.y) >= LIB_TRAIL_STEP_PX) {
    s.trail.push({ x: bx, y: by });
    if (s.trail.length > LIB_TRAIL_MAX) s.trail.shift();
  }

  // ---- 見つける / 見失う ----
  const onScreen = !projFadeHidden(bearer, gt) && projSeen(bx, by, 0, isPointInZoomedViewport(bx, by, st.camera, st.gameBounds, st.viewZoom)); // フェードイン中 0.5 未満は見えていない
  // 向き=進む向き(周回・後ずさりの s.dir)。止まっていて向きが無ければ顔の左右。
  const faceLen = Math.hypot(s.dirX, s.dirY);
  const sight = faceLen > 0.5
    ? sightDist(bx, by, s.dirX, s.dirY)
    : sightDist(bx, by, (bearer.heroFaceX ?? -1) as number, 0);
  const d = sight.d;
  const wasAlerted = bearer.libAlerted === true;
  let alerted = wasAlerted;
  // 殴られた(旗手か、列のコウモリが)ら、それも「見つけた」(索敵の外から一方的に削れる的にしない・品質監査 A-3)。
  const hitRecently = (e: Enemy) => nowMs - (e.lastHit ?? 0) <= LIB_HIT_ALERT_MS;
  const struck = hitRecently(bearer)
    || st.enemies.some(e => e.hordeLeaderId === bearer.id && !isCorpse(e) && e.health > 0 && hitRecently(e));
  if (sight.seen || struck) { alerted = true; s.lostSince = null; }
  else if (wasAlerted) {
    if (d > LIB_SIGHT_FRONT_PX * LIB_LOSE_RANGE_MULT) {
      if (s.lostSince === null) s.lostSince = gt;
      if (gt - s.lostSince >= LIB_LOSE_MS) { alerted = false; s.lostSince = null; }
    } else s.lostSince = null;
  }
  if (alerted !== wasAlerted) patch.libAlerted = alerted;
  if (alerted && !wasAlerted) {
    s.cries = 0;
    // 見つかった瞬間、カラスの群れが鳴き立つ(社長提供2026-10-05)。距離で減衰=画面の外で見つかれば遠くから聞こえる。
    const pl0 = st.player;
    const pcx0 = pl0.x + pl0.width / 2, pcy0 = pl0.y + pl0.height / 2;
    const crowGain = npcSfxDistGain(bx, by, pcx0, pcy0, st.camera, st.gameBounds);
    if (crowGain > 0.01) playSfx('liberty-crow', crowGain);
  }
  // 叫喚の発生点=口のあたり(足元から上)。寸法は旗手の背丈に合わせて広げる。
  const fxX = bx, fxY = bearer.y + bearer.height - LIB_HEAD_PX;
  const cancelWindup = () => {
    if (bearer.libScreamUntil !== undefined) patch.libScreamUntil = undefined;
    cancelScreamerWindupFx(s.windupFx); s.windupFx = [];
  };
  // 社長指示2026-10-04: プレイヤーが体の縁から100px以内に来たら、ゆっくり距離を取る(見つけている時も周回中も)。
  // 向きはプレイヤーの反対側へ少しずつ寄せる(急に向きが跳ばない)。叫びの溜めは続く(下がりながら叫ぶ)。
  const pl = st.player;
  // 社長裁定2026-10-05「気付くまで出さない」: 気づいていない間は詰められても下がらない(背後から張り付ける)。
  const away = pl.health > 0 && alerted
    ? libRetreatDir(bearer, pl.x + pl.width / 2, pl.y + pl.height / 2, LIB_RETREAT_RANGE_PX)
    : null;
  const retreatStep = (): void => {
    if (!away) return;
    const k = Math.min(1, LIB_TURN_PER_S * dt);
    const hx = s.speed > 1 ? s.dirX + (away.x - s.dirX) * k : away.x;
    const hy = s.speed > 1 ? s.dirY + (away.y - s.dirY) * k : away.y;
    const hl = Math.hypot(hx, hy) || 1;
    s.dirX = hx / hl; s.dirY = hy / hl;
    s.speed = Math.min(LIB_RETREAT_SPEED, s.speed + LIB_BEARER_ACCEL * dt);
  };
  // ---- 旗振り(社長指示2026-10-04・LIBERTY_HORDE §4b) ----
  // プレイヤーが体の縁から120px以内に来たら、溜め(赤い扇の予告=溜めの開始で出て、当たる瞬間に消え切る)→
  // 振り抜き(扇の爆風=カウンターできる赤)→残心→間隔。州と形は英雄の器(hero-windup/strike/recover・heroShape)を使う
  // =予告と旗の振りの絵は英雄と同じ描画が出す。崩し(紫)・気絶で溜めは消える。振っている間は動かない。
  const atk = bearer.bossState;
  const stunned = (bearer.bossFullStunUntil !== undefined && gt < bearer.bossFullStunUntil)
    || (bearer.stunUntil !== undefined && gt < bearer.stunUntil);
  let attacking = false;
  if (bearer.bossMoveCutPending) {
    // カウンターで弾かれた(社長裁定2026-10-04「英雄と同じく」): 怯んで少し後ずさる(700ms・40px)→ 長めの休み。
    const back = -((bearer.heroFaceX ?? -1) as number) * 40;
    Object.assign(patch, {
      bossMoveCutPending: false, bossState: 'hero-flinch', bossStateUntil: gt + HERO_FLINCH_MS, heroStateAt: gt,
      heroShape: undefined, heroHitAt: undefined, libFlagReadyAt: gt + HERO_FLINCH_MS + heroRestMs('countered'),
      heroFromX: bx, heroFromY: by, heroToX: bx + back, heroToY: by,
    });
    attacking = true;
  } else if (atk === 'hero-flinch') {
    // 怯み: 弾かれた勢いで後ずさる(速く出てゆっくり止まる=慣性)。終わったら元の動きへ。
    if (gt >= (bearer.bossStateUntil ?? 0)) patch.bossState = undefined;
    else {
      attacking = true;
      const u = Math.min(1, (gt - (bearer.heroStateAt ?? gt)) / HERO_FLINCH_MS);
      const e2 = 1 - Math.pow(1 - u, 3);
      const fx = bearer.heroFromX ?? bx, fy = bearer.heroFromY ?? by, tx = bearer.heroToX ?? bx, ty = bearer.heroToY ?? by;
      Object.assign(patch, placeAt(bearer, fx + (tx - fx) * e2, fy + (ty - fy) * e2));
    }
  } else if (atk === 'hero-windup' || atk === 'hero-strike' || atk === 'hero-recover') {
    if (stunned) {
      Object.assign(patch, { bossState: undefined, heroShape: undefined, heroHitAt: undefined, libFlagReadyAt: gt + LIB_FLAG_COOLDOWN_MS * bossLowHpCdMult(bearer) });
    } else {
      attacking = true;
      if (atk === 'hero-windup' && bearer.heroHitAt !== undefined && gt >= bearer.heroHitAt) {
        if (bearer.heroShape) pushFlagBlast(bearer, bearer.heroShape);
        Object.assign(patch, { bossState: 'hero-strike', heroStateAt: gt, bossStateUntil: gt + HERO_STRIKE_MS, heroShape: undefined, heroHitAt: undefined });
      } else if (atk === 'hero-strike' && gt >= (bearer.bossStateUntil ?? 0)) {
        Object.assign(patch, { bossState: 'hero-recover', heroStateAt: gt, bossStateUntil: gt + LIB_FLAG_RECOVER_MS });
      } else if (atk === 'hero-recover' && gt >= (bearer.bossStateUntil ?? 0)) {
        Object.assign(patch, { bossState: undefined, libFlagReadyAt: gt + LIB_FLAG_COOLDOWN_MS * bossLowHpCdMult(bearer) });
        attacking = false;
      }
    }
  } else if (!stunned && !(bearer.liftUntil !== undefined && nowMs < bearer.liftUntil)
    && !(bearer.libVolleyCastUntil !== undefined && gt < bearer.libVolleyCastUntil) // 号令の最中は振らない(1つの体は1つの動作・品質監査 A-3)
    && pl.health > 0 && onScreen && alerted && gt >= (bearer.libFlagReadyAt ?? 0)) { // 気づくまで旗は振らない(社長裁定2026-10-05)
    // 社長裁定2026-10-04「7は殴られながらでも振る」: 殴られた時の短いノックバック中でも振り始める(崩し・気絶・打ち上げ中は振らない)。
    const pcx2 = pl.x + pl.width / 2, pcy2 = pl.y + pl.height / 2;
    if (edgeDistToRectPt(bearer, pcx2, pcy2) <= LIB_FLAG_TRIGGER_PX) {
      Object.assign(patch, {
        bossState: 'hero-windup', heroMove: 'sweep', heroStep: 0, heroShape: libFlagFan(bearer, pcx2, pcy2),
        bossWindupStartAt: gt, heroStateAt: gt, heroHitAt: gt + LIB_FLAG_WINDUP_MS, bossStateUntil: gt + LIB_FLAG_WINDUP_MS,
        heroFaceX: libFaceToward(bearer, bx, pcx2),
      });
      attacking = true;
    }
  }

  // ---- 矢の雨(社長指示2026-10-04「全射程で、上から矢がランダムに沢山振って来る広範囲攻撃」・LIBERTY_HORDE §4c) ----
  // 見つけている間、間隔ごとに旗手が立ち止まって号令(0.7秒)→ 見えている画面いっぱい+相手の近くへ矢が降る。
  // 1本ごとに赤い円(流星)が出て、消え切った瞬間に刺さる(予告が出る時刻=その矢の溜めの開始・刺さる時刻は矢ごと)。
  // 予告の出た矢は `giantDelayedHits`(守護霊の回避が読む既存の器)に載せ、刺さったら扇ではなく小円の爆風を積む。
  if (alerted && s.alertSince === null) s.alertSince = gt;
  if (!alerted) s.alertSince = null;
  const casting = bearer.libVolleyCastUntil !== undefined && gt < bearer.libVolleyCastUntil;
  if (casting) attacking = true;
  else if (alerted && !attacking && !stunned && onScreen && s.alertSince !== null
    && gt >= Math.max(bearer.libVolleyReadyAt ?? 0, s.alertSince + LIB_VOLLEY_FIRST_DELAY_MS)) { // 見つけ直した時も2.5秒置く(品質監査 C-2)
    const vb = zoomedViewportBounds(st.camera, st.gameBounds, st.viewZoom);
    const pgvL = projViewCam(); // ?proj=1 段階6(★#38=A・V43): 矢が見える地面に降る(北の奥の左右にも・南の見えない帯には降らない)
    const arrows = libVolleyArrows(vb, { x: pl.x + pl.width / 2, y: pl.y + pl.height / 2 }, gt, Math.random,
      ...(pgvL ? [(u: number, v: number) => projGameBandPick(pgvL, 0, u, v)] as const : []));
    s.volleyQueue.push(...arrows);
    s.volleyQueue.sort((a, b) => a.bornAt - b.bornAt);
    // 技の間=号令から最後の矢が刺さるまで(社長支給の号令の絵は「最後まで再生してまだ技中なら最後の3コマを繰り返す」)。
    const lastHit = arrows.reduce((m, a) => Math.max(m, a.fireAt), gt + LIB_VOLLEY_CAST_MS);
    Object.assign(patch, { libVolleyCastAt: gt, libVolleyCastUntil: lastHit, libVolleyReadyAt: gt + LIB_VOLLEY_COOLDOWN_MS * bossLowHpCdMult(bearer), vx: 0, vy: 0 });
    attacking = true;
    // 号令の合図(派手さの絵): 旗の高さから骨色の輪が二重に広がる。声は叫喚の低い遠鳴り(号令の叫び)。
    playSfx('screamer-cry', 0.45, undefined, 0.78);
    const g0 = useGameStore.getState();
    g0.spawnRing(bx, bearer.y + bearer.height - LIB_HEAD_PX, 12, 300, 'rgba(216,200,176,0.8)', 4, 560);
    g0.spawnRing(bx, bearer.y + bearer.height - LIB_HEAD_PX, 8, 190, 'rgba(127,29,29,0.75)', 3, 420);
  }
  // 体勢崩し(紫)・気絶=号令ごと取り消す(まだ予告の出ていない矢も捨てる。予告の出た矢は崩しの共通処理が消す=全技キャンセルの裁定と同じ・品質監査 A-2)。
  if (stunned) {
    s.volleyQueue = [];
    if (bearer.libVolleyCastUntil !== undefined && gt < bearer.libVolleyCastUntil) patch.libVolleyCastUntil = gt; // 号令の絵も終わる
  }
  {
    const ap = stepLibertyArrows(bearer, s, gt);
    if (ap) Object.assign(patch, ap);
  }

  /** 今の向き(dirX/dirY)へ speed で1フレーム進む(障害物→行ける帯)。 */
  const stepAlong = () => {
    const step = s.speed * dt;
    if (step <= 0) { Object.assign(patch, { vx: 0, vy: 0 }); return; }
    Object.assign(patch, placeAt(bearer, bx + s.dirX * step, by + s.dirY * step), { vx: s.dirX * s.speed, vy: s.dirY * s.speed });
  };

  // ---- 旗手の動き ----
  if (frozen) {
    // ノックバック・持ち上げ・気絶の間は動かない。**溜めを消すのは体勢崩し(紫)だけ**(品質監査 A-1:
    // 銃も刀も当たるたびに短いノックバックを書くので、これで消すと殴り続けるだけで永久に叫ばない)。
    // 消す時は予兆も消す(輪が完成して叫ばない=予告の嘘を作らない)。
    Object.assign(patch, { vx: 0, vy: 0 });
    s.speed = 0;
    if ((bearer.bossFullStunUntil !== undefined && gt < bearer.bossFullStunUntil) || attacking) cancelWindup();
    else if (alerted && bearer.libScreamUntil !== undefined && gt >= bearer.libScreamUntil) {
      patch.libScreamUntil = undefined;
      s.windupFx = [];
      useGameStore.setState({ screamerBuffUntil: gt + SCREAMER_BUFF_MS, screamerBuffFromX: fxX, screamerBuffFromY: fxY });
      screamerCryFx(fxX, fxY, { scale: LIB_SCREAM_FX_SCALE, repeat: s.cries > 0 });
      s.cries++;
    }
  } else if (alerted) {
    // その場に止まり(歩きの勢いを0.3秒ほどで殺す)、見つけた相手の方を向いて叫ぶ。
    // 見つけた瞬間の1回目は無条件で溜めへ(全体で1本のバフに握られない)。
    if (attacking && casting && s.speed > 0) {
      // 号令は予備動作=歩きの勢いを0.2秒ほどで殺してから立ち止まる(急停止しない・慣性)。
      s.speed = Math.max(0, s.speed - LIB_BEARER_ACCEL * 2.5 * dt);
      stepAlong();
    } else if (attacking) {
      s.speed = 0; Object.assign(patch, { vx: 0, vy: 0 }); // 振っている間は動かない(向きは振り始めに決めたまま)
    } else {
      if (away) retreatStep();
      else s.speed = Math.max(0, s.speed - LIB_BEARER_ACCEL * dt);
      stepAlong();
      patch.heroFaceX = libFaceToward(bearer, bx, sight.x); // 下がる間も相手を向いたまま(後ずさり)
    }
    const screamUntil = bearer.libScreamUntil;
    if (attacking) {
      // 社長裁定2026-10-04「3は推薦」: 旗を振っている(怯んでいる)間は叫ばない=1つの体は1つの動作。
      // 叫びの溜めの途中で振り始めたら溜めは消す(予兆も消す)。振り終われば次のフレームから溜め直す。
      cancelWindup();
    } else if (screamUntil !== undefined) {
      if (gt >= screamUntil) {
        patch.libScreamUntil = undefined;
        s.windupFx = [];
        useGameStore.setState({ screamerBuffUntil: gt + SCREAMER_BUFF_MS, screamerBuffFromX: fxX, screamerBuffFromY: fxY });
        screamerCryFx(fxX, fxY, { scale: LIB_SCREAM_FX_SCALE, repeat: s.cries > 0 });
        s.cries++;
      }
    } else if (!wasAlerted || gt >= st.screamerBuffUntil) {
      patch.libScreamUntil = gt + SCREAMER_WINDUP_MS;
      s.windupFx = screamerWindupFx(fxX, fxY, LIB_SCREAM_FX_SCALE);
    }
  } else {
    cancelWindup();
    if (attacking && casting && s.speed > 0) {
      s.speed = Math.max(0, s.speed - LIB_BEARER_ACCEL * 2.5 * dt);
      stepAlong();
    } else if (attacking) {
      s.speed = 0; Object.assign(patch, { vx: 0, vy: 0 });
    } else if (away) {
      // 周回中でも詰められたら距離を取る(相手の方を向いたまま後ずさる)。
      retreatStep();
      stepAlong();
      patch.heroFaceX = libFaceToward(bearer, bx, pl.x + pl.width / 2);
    } else if (bearer.libPatrolR !== undefined) {
      // 周回: 英雄と同じ速さ・同じ回り込み(輪の外/内へずらして障害物を抜ける)。
      const R = bearer.libPatrolR;
      // 輪の中心(本編=原点 / ボスモード=置いた場所のそば)。計算は中心から見た座標で行う。
      const pcx0 = bearer.libPatrolCx ?? 0, pcy0 = bearer.libPatrolCy ?? 0;
      const ang = Math.atan2(by - pcy0, bx - pcx0);
      const resetRef = () => { s.stallRefAt = gt; s.stallRefAng = ang; s.stallRefX = bx; s.stallRefY = by; };
      if (gt - s.stallRefAt > 2000) resetRef();
      else if (gt - s.stallRefAt >= 800) {
        let adv = s.stallRefAng - ang; adv = Math.atan2(Math.sin(adv), Math.cos(adv));
        const moved = Math.hypot(bx - s.stallRefX, by - s.stallRefY);
        const detouring = gt < s.detourUntil;
        if (detouring ? moved < 10 : adv * R < 15) {
          s.detourR = detouring && s.detourR > 0 ? -HERO_PATROL_DETOUR_PX : HERO_PATROL_DETOUR_PX;
          s.detourUntil = gt + HERO_PATROL_DETOUR_MS;
        }
        resetRef();
      }
      if (gt >= s.detourUntil) s.detourR = 0;
      const nxl = heroPatrolNext(bx - pcx0, by - pcy0, R + s.detourR, Math.min(240, R * 0.6));
      const nx = { x: nxl.x + pcx0, y: nxl.y + pcy0 };
      const dx = nx.x - bx, dy = nx.y - by, l = Math.hypot(dx, dy) || 1;
      // 歩き出しは加速(見失って周回へ戻る時も、止まった所から0.3秒ほどで周回の速さへ)。
      s.speed = Math.min(HERO_PATROL_SPEED, s.speed + LIB_BEARER_ACCEL * dt);
      s.dirX = dx / l; s.dirY = dy / l;
      const step = s.speed * dt;
      let p = placeAt(bearer, bx + (dx / l) * step, by + (dy / l) * step);
      // まっすぐ進めない時は斜めへ逸れる(英雄の walkToward と同じ考え方)。
      const gain = (q: { x: number; y: number }) => ((q.x + bearer.width / 2 - bx) * dx + (q.y + bearer.height / 2 - by) * dy) / l;
      if (step > 0 && gain(p) < step * 0.35) {
        for (const deg of [40, -40, 75, -75]) {
          const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
          const rx = (dx / l) * ca - (dy / l) * sa, ry = (dx / l) * sa + (dy / l) * ca;
          const c = placeAt(bearer, bx + rx * step, by + ry * step);
          if (Math.hypot(c.x + bearer.width / 2 - bx, c.y + bearer.height / 2 - by) > step * 0.6) { p = c; break; }
        }
      }
      Object.assign(patch, p, { vx: s.dirX * s.speed, vy: s.dirY * s.speed });
      // 周回は進む向き。ほぼ縦に進む間(横成分が3割未満)は今の向きのまま(輪の上下でパタパタしない・社長報告2026-10-06)。
      patch.heroFaceX = Math.abs(dx) / l < 0.3 ? ((bearer.heroFaceX ?? -1) as 1 | -1) : (dx >= 0 ? 1 : -1) as 1 | -1;
    } else {
      s.speed = Math.max(0, s.speed - LIB_BEARER_ACCEL * dt);
      stepAlong();
    }
  }

  // ---- 取り巻き(バット男) ----
  const leaderId = bearer.id;
  const faceX = (patch.heroFaceX ?? bearer.heroFaceX ?? -1) as number;
  const headX = (patch.x ?? bearer.x) + bearer.width / 2, headY = (patch.y ?? bearer.y) + bearer.height / 2;
  const mine = st.enemies.filter(e => e.hordeLeaderId === leaderId && !isCorpse(e) && e.health > 0);
  const bySlot = new Map<number, Enemy>();
  for (const e of mine) if (e.hordeSlot !== undefined && !bySlot.has(e.hordeSlot)) bySlot.set(e.hordeSlot, e);
  const updates = new Map<string, Partial<Enemy>>();
  const added: Enemy[] = [];
  // 補充: 欠けた位置へ、旗手の真後ろ(向きの反対側)から出す。見つけている最中なら出た瞬間から向かう。
  for (let slot = 0; slot < LIB_ESCORTS; slot++) {
    if (bySlot.has(slot)) continue;
    const rx = headX - faceX * LIB_REFILL_BEHIND_PX;
    added.push(makeHordeBat(bearer, slot, rx, headY, gt, true, alerted));
    // 足元の死体の山から這い出る土くれ(派手さの絵・判定ゼロ)。本体は描画側で下から持ち上がる。
    st.spawnBurst(rx, bearer.y + bearer.height, '#5b1d1d', 10, 0, -1);
  }
  for (const e of mine) {
    const slot = e.hordeSlot ?? 0;
    if (alerted) {
      if (e.hordeState !== 'chase') updates.set(e.id, { hordeState: 'chase' });
      continue;
    }
    // 足跡の上の自分の位置(+個体ごとの遅れ・横ズレ=定規で引いた列にしない)。
    const jit = hordeJitter(e.id);
    const dist = Math.max(LIB_SLOT_GAP_PX * 0.6, (slot + 1) * LIB_SLOT_GAP_PX + jit.gap);
    const on = trailPointAt(s.trail, { x: headX, y: headY }, dist);
    const ahead = trailPointAt(s.trail, { x: headX, y: headY }, Math.max(0, dist - 8));
    const tdx = ahead.x - on.x, tdy = ahead.y - on.y, tl = Math.hypot(tdx, tdy) || 1;
    const target = { x: on.x - (tdy / tl) * jit.lat, y: on.y + (tdx / tl) * jit.lat };
    const ex = e.x + e.width / 2, ey = e.y + e.height / 2;
    if (e.hordeState === 'chase') { updates.set(e.id, { hordeState: 'return' }); continue; }
    if (e.hordeState === 'return') {
      const ddx = target.x - ex, ddy = target.y - ey, dl = Math.hypot(ddx, ddy);
      if (dl <= LIB_RETURN_ARRIVE_PX) { updates.set(e.id, { hordeState: 'follow' }); continue; }
      // 手前でゆるめて列へ寄せる(等速で来て急停止しない)。
      const sp = Math.min(LIB_RETURN_SPEED, dl * LIB_RETURN_EASE_PER_S);
      const step = Math.min(dl, sp * dt);
      const p = placeAt(e, ex + (ddx / dl) * step, ey + (ddy / dl) * step);
      updates.set(e.id, { ...p, vx: (ddx / dl) * sp, vy: (ddy / dl) * sp });
      continue;
    }
    // follow: 足跡の上の自分の位置に立つ(動いた分を速度として持たせ、歩きの絵を送る)。
    const nx = target.x - e.width / 2, ny = target.y - e.height / 2;
    const vx = dt > 0 ? (nx - e.x) / dt : 0, vy = dt > 0 ? (ny - e.y) / dt : 0;
    updates.set(e.id, { x: nx, y: ny, vx, vy });
  }

  useGameStore.setState(stt => ({
    enemies: [
      ...stt.enemies.map(e => (e.id === leaderId ? { ...e, ...patch } : updates.has(e.id) ? { ...e, ...updates.get(e.id)! } : e)),
      ...added,
    ],
  }));
};

/**
 * 旗手が居なくなった(倒れた・消えた)取り巻きを普通の雑魚へ戻す(LIBERTY_HORDE §5)。死体も含めて印を外し、回収・間引きの対象へ戻す。
 * 旗手が生きている間は何もしない(毎フレーム呼んで軽い=取り巻きが居なければ早期に抜ける)。
 */
export const releaseOrphanHorde = (): void => {
  const st = useGameStore.getState();
  let orphan = false;
  const alive = new Set(st.enemies.filter(e => e.type === 'mutant-liberty' && !isCorpse(e) && e.health > 0).map(e => e.id));
  for (const e of st.enemies) if (e.hordeLeaderId !== undefined && !alive.has(e.hordeLeaderId)) { orphan = true; break; }
  if (!orphan) return;
  useGameStore.setState(stt => ({
    enemies: stt.enemies.map(e => (e.hordeLeaderId !== undefined && !alive.has(e.hordeLeaderId)
      ? { ...e, hordeLeaderId: undefined, hordeState: undefined, hordeSlot: undefined, fixed: false }
      : e)),
  }));
};

/** いま場にいる旗手(死体・倒れた個体は除く)。 */
export const pickActiveLiberty = (enemies: readonly Enemy[]): Enemy | undefined =>
  enemies.find(e => e.type === 'mutant-liberty' && !isCorpse(e) && e.health > 0);

/** 旗振りの当たり(扇の爆風)。解決は combatTick.applyPumpkinBlastDamage(カウンターできる赤・プレイヤーへ)。 */
const pushFlagBlast = (bearer: Enemy, shape: NonNullable<Enemy['heroShape']>): void => {
  if (shape.kind !== 'fan') return;
  const b: PumpkinBlast = {
    x: shape.cx, y: shape.cy, radius: shape.radius, damage: LIB_FLAG_DAMAGE, enemyId: bearer.id, moveKey: 'liberty-flag', retaliate: true, // 被弾反撃の対象(旗の一振り。矢の雨は飛び道具なので立てない)
    fan: { cx: shape.cx, cy: shape.cy, angle: shape.angle, halfArc: shape.halfArc, radius: shape.radius },
  };
  useGameStore.setState(st => ({ pumpkinBlasts: [...st.pumpkinBlasts, b] }));
};

/** 矢1本の当たり(小円の爆風)。カウンターで弾ける赤。弾いた効果はプレイヤー側だけ(遠くの旗手は吹き飛ばない・怯まない)=矢を弾くだけ。 */
const pushArrowBlast = (bearer: Enemy, x: number, y: number, r: number): void => {
  const b: PumpkinBlast = { x, y, radius: r, damage: LIB_ARROW_DAMAGE, enemyId: bearer.id, moveKey: 'liberty-arrow', parryNoDamage: true, parryLocal: true };
  useGameStore.setState(st => ({ pumpkinBlasts: [...st.pumpkinBlasts, b] }));
};

/**
 * 矢の雨の矢を1フレーム進める(予告の出る時刻が来た矢を `giantDelayedHits` へ載せ、刺さる時刻の来た矢を当てる)。
 * 書き戻しは**最新の**配列から(このフレームの途中で崩しの処理が予告を消していたら、消えたまま=復活させない)。
 * 変化が無ければ null。旗手が生きている間は runLibertyTick が、倒れた後は runOrphanLibertyArrows が呼ぶ。
 */
const stepLibertyArrows = (bearer: Enemy, s: LibertyTickState, gt: number): Partial<Enemy> | null => {
  const cur = useGameStore.getState().enemies.find(e => e.id === bearer.id) ?? bearer;
  const hits = cur.giantDelayedHits ?? [];
  let changed = false;
  const keep: NonNullable<Enemy['giantDelayedHits']> = [];
  let stuck = (cur.libArrowStuck ?? []).filter(a => gt - a.at < LIB_ARROW_STUCK_MS);
  if (stuck.length !== (cur.libArrowStuck ?? []).length) changed = true;
  for (const h of hits) {
    if (h.moveKey === 'liberty-arrow' && gt >= h.fireAt) {
      pushArrowBlast(cur, h.x, h.y, h.radius);
      stuck = [...stuck, { x: h.x, y: h.y, at: gt, tilt: (Math.random() - 0.5) * 0.5 }];
      changed = true;
    } else keep.push(h);
  }
  while (s.volleyQueue.length > 0 && s.volleyQueue[0].bornAt <= gt) {
    const a = s.volleyQueue.shift()!;
    keep.push({ x: a.x, y: a.y, radius: LIB_ARROW_RADIUS, bornAt: a.bornAt, fireAt: a.fireAt, moveKey: 'liberty-arrow', damage: LIB_ARROW_DAMAGE });
    changed = true;
  }
  s.liveHits = keep.filter(h => h.moveKey === 'liberty-arrow').map(h => ({ x: h.x, y: h.y, radius: h.radius, bornAt: h.bornAt, fireAt: h.fireAt }));
  s.liveStuck = stuck;
  s.ownerX = cur.x + cur.width / 2;
  return changed ? { giantDelayedHits: keep, libArrowStuck: stuck } : null;
};

/** 倒れた旗手から引き継いだ、まだ予告の出ていない矢(新しい旗手が来て状態が作り直されても失わない)。 */
let orphanQueue: LibArrow[] = [];

/**
 * 社長指示2026-10-04「矢は倒しても落とす」: 旗手が倒れた後も、号令で放たれた矢(予告の出た矢も、まだ出ていない矢も)は
 * 最後まで落ちて刺さる。倒れた瞬間に旗手の矢を店の `libertyOrphanArrows` へ引き継ぎ(亡骸は0.5秒で場から消えるため)、
 * 以後は毎フレームここで進める(予告の出る時刻が来た矢を載せ、刺さる時刻の来た矢を当てる)。
 */
export const runOrphanLibertyArrows = (s: LibertyTickState, gt: number): void => {
  // ① 引き継ぎ: 今の旗手が倒れた(死体/体力0)か、場から消えた。
  if (s.activeId !== null) {
    const e = useGameStore.getState().enemies.find(en => en.id === s.activeId);
    if (!e || isCorpse(e) || e.health <= 0) {
      const prev = useGameStore.getState().libertyOrphanArrows;
      const fromBody = e ? (e.giantDelayedHits ?? []).filter(h => h.moveKey === 'liberty-arrow')
        .map(h => ({ x: h.x, y: h.y, radius: h.radius, bornAt: h.bornAt, fireAt: h.fireAt })) : s.liveHits;
      const stuck = e ? (e.libArrowStuck ?? []) : s.liveStuck;
      if (fromBody.length > 0 || s.volleyQueue.length > 0 || stuck.length > 0) {
        useGameStore.setState(st => ({
          libertyOrphanArrows: {
            ownerId: s.activeId as string, ownerX: e ? e.x + e.width / 2 : s.ownerX,
            hits: [...(prev?.hits ?? []), ...fromBody], stuck: [...(prev?.stuck ?? []), ...stuck],
          },
          // 亡骸の側からは外す(二重に描かない・二重に当てない)。
          enemies: e ? st.enemies.map(en => (en.id === e.id
            ? { ...en, giantDelayedHits: (en.giantDelayedHits ?? []).filter(h => h.moveKey !== 'liberty-arrow'), libArrowStuck: [] }
            : en)) : st.enemies,
        }));
        orphanQueue = [...orphanQueue, ...s.volleyQueue].sort((a, b) => a.bornAt - b.bornAt);
      }
      Object.assign(s, createLibertyTickState()); // この旗手の引き継ぎは1回だけ
    }
  }
  // ② 進める。
  const cur = useGameStore.getState().libertyOrphanArrows;
  if (!cur && orphanQueue.length === 0) return;
  const hits = [...(cur?.hits ?? [])];
  let stuck = (cur?.stuck ?? []).filter(a => gt - a.at < LIB_ARROW_STUCK_MS);
  const keep: typeof hits = [];
  for (const h of hits) {
    if (gt >= h.fireAt) {
      const b: PumpkinBlast = { x: h.x, y: h.y, radius: h.radius, damage: LIB_ARROW_DAMAGE, enemyId: cur?.ownerId ?? '', moveKey: 'liberty-arrow', parryNoDamage: true, parryLocal: true };
      useGameStore.setState(st => ({ pumpkinBlasts: [...st.pumpkinBlasts, b] }));
      stuck = [...stuck, { x: h.x, y: h.y, at: gt, tilt: (Math.random() - 0.5) * 0.5 }];
    } else keep.push(h);
  }
  while (orphanQueue.length > 0 && orphanQueue[0].bornAt <= gt) {
    const a = orphanQueue.shift()!;
    keep.push({ x: a.x, y: a.y, radius: LIB_ARROW_RADIUS, bornAt: a.bornAt, fireAt: a.fireAt });
  }
  const done = keep.length === 0 && stuck.length === 0 && orphanQueue.length === 0;
  useGameStore.setState({ libertyOrphanArrows: done ? null : { ownerId: cur?.ownerId ?? '', ownerX: cur?.ownerX ?? 0, hits: keep, stuck } });
};

/** ラン境界で引き継ぎの待ち行列を空にする(店の libertyOrphanArrows は resetGame が空にする)。 */
export const resetOrphanLibertyArrows = (): void => { orphanQueue = []; };
