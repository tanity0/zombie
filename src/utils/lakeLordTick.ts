// 湖の主(research/LAKE_LORD.md)の1フレーム。useGameLoop が毎フレーム呼ぶ(★この1体を動かすのはここだけ=gameStore.updateEnemies は素通り)。
// 水の見せ方(派手さの絵=判定なし): 浮上・潜行の水しぶき、立っている間の波紋、突進の航跡、散弾の水しぶき、メイルシュトロームの泡・湯気もここが出す。
// 値と純関数は utils/lakeLordScript、湖の楕円は world/lakeArea。描画(pixiScene)は Enemy.lakeLord を読むだけ。
//
// 赤い予告の4つの掟(全技):
//  ①流星 ②出る=溜めの始まり ③消え切る=当たる(多段は段ごと) ④通る技(突進)は当たり得る間ずっと赤。
//  突進=段ごとの溜め(segAt)に流星の線が出て、走り出し(segRunAt)で描き切り、走りの間は走る道の細い線(体の位置で食われる)。
//  突き上げ=潜って赤い円が出る瞬間(at)が溜めの始まり、hitAt で消え切って当たる。
//  散弾=1回ごとに溜め(windupAt)に流星の線、発射(fireAt)で消え切る(5回それぞれ別の時刻)。
//  メイルシュトローム(紫)=溜めの始まり(at)に湖全体の紫が外から内へ、maelAt で消え切って渦が始まる。渦の5秒は縁に紫。
//  水鉄砲(紫・カラオケ塗りの例外)=溜めの始まり(at)に線が出て、fireAt で塗り切って撃つ。
import type { Enemy } from '../types/game';
import { useGameStore, currentFriendlyShield, noteShieldBeam, takeBrawlerBeamCut, notifyTechProc, type PumpkinBlast } from '../store/gameStore';
import { withMastery } from './masteryRun';
import {
  takeLakeLordFishHook, lakeFishCanStart, lakeFishStageAt, lakeFishSurf, lakeFishTilt, lakeFishThrash, lakeFishSlamDamage, lakeHurricaneCatches,
  lakeFishLiftPx, lakeFishTension, lakeFishSlamSurf, LAKE_FISH_BOUNCE_MS, LAKE_FISH_NEAR_ZOOM, lakeFishNearZoomMag, LAKE_FISH_DRIP_W, LAKE_FISH_SLAM_FX_DELAY_MS, LAKE_FISH_CAM_RELEASE_MS, LAKE_FISH_HOOK_HITSTOP_MS, LAKE_FISH_DIVE_MS, LAKE_FISH_TUG_MS,
  LAKE_FISH_TOTAL_MS, LAKE_FISH_TUG_FX_MS, LAKE_FISH_LIFT_PX, LAKE_FISH_SLAM_ZOOM, LAKE_FISH_SLAM_HITSTOP_MS, LAKE_FISH_SLAM_SHAKE, type LakeFishStage,
} from './lakeLordFish'; // 鞭の釣り上げ・ハリケーンの引き出し(research/LAKE_LORD.md §9)
import { splitBeamAtShield, beamStripsHit } from '../world/shieldBlock';
import { playSfx, playSfxLayers } from '../audio/audioManager';
import { bossLowHpCdMult } from './bossLowHpCd';
import { isCorpse, createEnemyProjectile } from './enemyUtils';
import { renderedViewRect } from './spawnRefill';
import { clampRectToPlayableArea } from '../world/playableArea';
import { clampIntoLake, lakeContains, type LakeEllipse } from '../world/lakeArea';
import { stepLaserAim, mimirLaserTrackCaps, MIMIR_LASER_LOCK_MS } from './mimirLaserTrack';
import type { LakeState } from './lakeRare';
import {
  LAKE_LORD_TYPE, type LakeLordFields, type LakeLordSkill, type LakeLordPt, lakeTween, lakeTweenAt, createLakeLordFields,
  lakeLordEngaged, lakeLordBodyExposed, lakeLordHidden, stepMover,
  pickLakeLordSubSkill, pickLakeLordSurfaceSkill, lakeLordNextSurfaceAt, lakeLordDashEnd, lakeLordDashWanderEnd, lakeLordDashRunMs, lakeLordDashPos,
  lakeLordVolleyTimes, lakeLordShotDirs, stepLakeLordRing, setLakeLordTentacleHitId,
  LAKE_LORD_SURFACE_GAP_MS, LAKE_LORD_SUB_GAP_MS, LAKE_LORD_STAND_MS,
  LAKE_LORD_RISE_MS, LAKE_LORD_SINK_MS, LAKE_LORD_FORCE_RISE_MS, LAKE_LORD_AFTER_SKILL_STAND_MS, LAKE_LORD_UPPER_STAND_MS, LAKE_LORD_SURF_SKILLS_PER_RISE, LAKE_LORD_BETWEEN_SKILL_STAND_MS,
  LAKE_LORD_DASH_SEGMENTS, LAKE_LORD_DASH_WINDUP_FIRST_MS, LAKE_LORD_DASH_WINDUP_MS, LAKE_LORD_DASH_HALF_W, LAKE_LORD_DASH_DAMAGE,
  LAKE_LORD_DASH_COUNTER_STUN_MS, LAKE_LORD_MAEL_WINDUP_MS, LAKE_LORD_MAEL_ACTIVE_MS, LAKE_LORD_MAEL_DAMAGE, LAKE_LORD_MAEL_CD_MS,
  LAKE_LORD_JET_WINDUP_MS, LAKE_LORD_JET_FIRE_MS, LAKE_LORD_JET_HALF_W, LAKE_LORD_JET_RANGE, LAKE_LORD_JET_DAMAGE,
  LAKE_LORD_UPPER_FOLLOW_MS, LAKE_LORD_UPPER_LOCK_MS, LAKE_LORD_UPPER_RADIUS, LAKE_LORD_UPPER_DAMAGE, LAKE_LORD_UPPER_FALL_DAMAGE,
  LAKE_LORD_UPPER_TILT_RAD, LAKE_LORD_UPPER_TILT_OUT_MS, LAKE_LORD_UPPER_HOLD_MS, LAKE_LORD_UPPER_COUNTER_STUN_MS,
  LAKE_LAUNCH_MS, LAKE_LAUNCH_FALL_MOVE, LAKE_LORD_SHOT_SPEED, LAKE_LORD_SHOT_DAMAGE, LAKE_LORD_SHOT_SIZE, LAKE_LORD_SHOT_WINDUP_MS,
  LAKE_LORD_POSE_OUT_MS, LAKE_LORD_UPPER_RISE_MS, lakeLordTentWanted, LAKE_LORD_TENT_OUT_MS, LAKE_LORD_TENT_IN_MS, LAKE_MAEL_SHAKE_EVERY_MS, LAKE_MAEL_SHAKE_MS, LAKE_MAEL_SHAKE_PX, LAKE_LORD_TENT_HIT_W, LAKE_LORD_TENT_HIT_H,
  LAKE_LORD_HIT_W, LAKE_LORD_HIT_H, LAKE_LORD_MOUTH_DX, LAKE_LORD_MOUTH_DY,
  LAKE_LORD_SWIM_ALPHA, LAKE_LORD_SWIM_OMEN_MS, lakeLordSwimLook, LAKE_LORD_SWIM_ACCEL, LAKE_LORD_SWIM_SPEED_UPPER, LAKE_LORD_SWIM_ACCEL_UPPER,
  LAKE_LORD_SWIM_CRUISE, LAKE_LORD_SWIM_RETARGET_PX, lakeLordSwimWanderPoint, lakeLordSwimKeep, LAKE_LORD_SWIM_FRAME_MS, lakeLordSwimFrameRate, lakeLordSwimHead,
  lakeLordTentHitFromRoot, LAKE_LORD_TENT_FOLLOW_TAU_S, LAKE_LORD_UPPER_COLUMN_H, LAKE_LORD_UPPER_COLUMN_W,
  LAKE_LORD_UPPER_COLUMN_MS, LAKE_LORD_UPPER_HITSTOP_MS,
  lakeLordSurfaceFits, lakeLordUpperApproach, LAKE_LORD_SURFACE_SEEK_SPEED, LAKE_LORD_SURFACE_SEEK_ACCEL,
  lakeLordSurfaceSpot, LAKE_LORD_SURFACE_REPICK_PX, LAKE_LORD_STAND_ART_H,
  type LakeTentMelee, createLakeTentMelee, stepLakeTentMelee, resetLakeTentMeleeCount, takeLakeLordTentacleMeleeHits, LAKE_LORD_TENT_MELEE_SURFACE_MS,
  lakeLordHoldSurface, lakeLordRiseSfxOnPhase,
} from './lakeLordScript';

/** 制御の持ち物(store に置かない・ランを跨がない)。 */
export interface LakeLordTickState {
  activeId: string | null;
  nextSurfaceAt: number; nextSkillAt: number;
  /** 浮上した(崩されて浮いた)後か=潜行へ戻った時に浮上の間を取り直す(lakeLordNextSurfaceAt)。 */
  surfaceRearm: boolean;
  lastSub: LakeLordSkill | null; lastSurf: LakeLordSkill | null;
  maelReadyAt: number;
  /** 浮上の後に使う技(rise の間に決めておく)。 */
  pendingSurf: LakeLordSkill | null;
  /** 泳ぐ姿の行き先と、その行き先までの巡航の速さ(px/s)。 */
  swimTarget: LakeLordPt | null; swimCruise: number;
  /** 突進: 今の段の走り出し(実時間)・この段で当たったか・前の段の向き・前の体の位置。 */
  segRunReal: number; segDone: boolean; prevDir: LakeLordPt | null; prevBody: LakeLordPt | null;
  /** 突き上げ: 積んだ爆風(当たったか・弾かれたかを、消えた後に見る)・積んだ実時間。 */
  upperBlast: PumpkinBlast | null; upperReal: number;
  /** 本体が初めて見えたか(出会いの記録)・カットインを待っているか(待ちの場面の間は出さない・品質監査 A7)。 */
  surfacedOnce: boolean; cutinPending: boolean;
  /** カットインを出したか(浮上し切った最初の1回だけ)。 */
  cutinShown: boolean;
  /** 水の演出の時計(gameTime): 次の波紋・突進の粒/航跡・突き上げの泡・メイルシュトロームの泡/湯気/揺れ。 */
  nextRippleAt: number; tentRippleAt: number; dashFxAt: number; dashWakeAt: number; upperFxAt: number; maelFxAcc: number; maelShakeAt: number; maelBubbleAt: number;
  /** 水の柱(splash の縦の粒の列・ms で立ち上げる・段の高さ step・幅 w・1段の粒 n)。 */
  columns: { x: number; y: number; at: number; k: number; step: number; w: number; ms: number; n: number }[];
  /** 水鉄砲の口の粒の時計。 */
  jetFxAt: number;
  /** 前のフレームの gameTime(交戦の外で待っている間は時計を止める=戻ったら続きから)。 */
  lastGt: number | null;
  /** 浮上の前に、泳ぐ姿を浮上に向いた所へ泳がせている最中か(着いてから予兆→浮上)。 */
  surfSeek: boolean;
  /** 浮上する所(プレイヤーの奥を優先・lakeLordSurfaceSpot)と、それを決めた時のプレイヤーの足元(動いたら決め直す)。 */
  surfSpot: LakeLordPt | null; surfSpotFrom: LakeLordPt | null;
  /** 触手を近接で叩いた回数と、叩いて浮上させた後の耐性の終わり(社長指示2026-12-02「5回で浮上・30秒は上がってこない」)。 */
  tentMelee: LakeTentMelee;
  /** この浮上で出した水上の技の数(浮上のたびに0・潜ったら数えない=Infinity)。LAKE_LORD_SURF_SKILLS_PER_RISE まで続けて出す。 */
  surfDone: number;
  /**
   * 鞭の釣り上げ(§9-1): 最後に釣った気絶の印(1回の気絶につき1回)・止めている気絶の残り(stunUntil/bossFullStunUntil・叩きつけの後に戻す)・
   * 引っ張り合いの飛沫の時計・前のフレームの段(段の変わり目の演出)。
   */
  fishKey: number | null; fishStunLeft: number; fishFullLeft: number | null; fishFxAt: number; fishStage: LakeFishStage | null;
  /** 前のフレームの鞭の張り(張った瞬間の音)・叩きつけの弾みの始まり・叩きつけの遅れて出る輪。 */
  fishTenPrev: number; fishBounceAt: number | null; fishLateRings: { at: number; x: number; y: number; r: number; w: number; ms: number; a: number }[];
  /** 叩きつけの大きい白(しぶき・水柱)を遅らせて出す。 */
  fishLateSplash: { at: number; x: number; y: number; toP: number } | null;
  /** 釣り上げのカメラの枠を外し始めた時刻(null=外していない)。 */
  fishCamOutAt: number | null;
  /** ハリケーンで引き出して水上に留めている間か(§9-2・ハリケーンが終わるまで)。 */
  hurricaneHold: boolean;
}
export const createLakeLordTickState = (): LakeLordTickState => ({
  activeId: null, nextSurfaceAt: 0, nextSkillAt: 0, surfaceRearm: false, lastSub: null, lastSurf: null, maelReadyAt: 0, pendingSurf: null,
  swimTarget: null, swimCruise: LAKE_LORD_SWIM_CRUISE[0], segRunReal: 0, segDone: false, prevDir: null, prevBody: null,
  upperBlast: null, upperReal: 0, surfacedOnce: false, cutinPending: false, cutinShown: false, lastGt: null, surfSeek: false, surfSpot: null, surfSpotFrom: null,
  nextRippleAt: 0, tentRippleAt: 0, dashFxAt: 0, dashWakeAt: 0, upperFxAt: 0, maelFxAcc: 0, maelShakeAt: 0, maelBubbleAt: 0, columns: [], jetFxAt: 0,
  tentMelee: createLakeTentMelee(), surfDone: Infinity,
  fishKey: null, fishStunLeft: 0, fishFullLeft: null, fishFxAt: 0, fishStage: null, hurricaneHold: false,
  fishTenPrev: 0, fishBounceAt: null, fishLateRings: [], fishLateSplash: null, fishCamOutAt: null,
});

/** カットインを出す浮上の量(1=浮上し切った)。 */
const LAKE_LORD_CUTIN_SURF = 0.97;
/** 潜る時、浮上の音から泡の音までのずらし(ms)。 */
const LAKE_DIVE_BUBBLES_DELAY_MS = 250;
/** メイルシュトロームの溜めの音の長さ(ms・lake-mael-charge.mp3 = 4.008秒)。発動のこれだけ前に鳴らし始める。 */
const LAKE_MAEL_CHARGE_SFX_MS = 4008;
const rand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);
/** 体の足元を置いてよい範囲: 地平線から下へ(絵の背丈ぶん=地平線の薄れにかからない・本体を2倍にした時に 280 → 540、8割にした時に 540 → 432)・画面の下端から上へ(画面 px・手前の薄れ110px+余白)。 */
const LAKE_LORD_VIEW_TOP_PX = 432;
const LAKE_LORD_VIEW_BOTTOM_PX = 150;
/** 確認用: `?lakeskill=dash|jet|stand|mael|shot|upper` で、その技だけを決め打ちする(潜行の技なら浮上はしない・浮上の技なら潜行の技は出さない)。 */
const FORCE_SKILL: LakeLordSkill | null = (() => {
  const v = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('lakeskill');
  return v === 'dash' || v === 'jet' || v === 'stand' || v === 'mael' || v === 'shot' || v === 'upper' ? v : null;
})();
const FORCE_SURF = FORCE_SKILL === 'dash' || FORCE_SKILL === 'jet' || FORCE_SKILL === 'stand';

export const pickActiveLakeLord = (enemies: readonly Enemy[]): Enemy | undefined =>
  enemies.find(e => e.type === LAKE_LORD_TYPE && !isCorpse(e) && e.health > 0);

/** 1フレームの結果(useGameLoop が使う)。firstSeen=本体が初めて見えた(出会いの記録)・cutin=カットインを出してよい(待ちの場面の外)。 */
export interface LakeLordTickResult { firstSeen: boolean; cutin: boolean }

/**
 * 浮上する所だけの足元の上限(画面 px・地平線から下へ)。社長指示2026-12-02「できるだけプレイヤーの裏の位置」で足した。
 * 突進の端点などの LAKE_LORD_VIEW_TOP_PX(432=絵の背丈ぶん)では、足元の上限がプレイヤーの足元(地平線の約295px下)より
 * 手前になり、浮上は必ずプレイヤーより手前になっていた(実測: 奥の浮上 0%)。浮上する所は Y方向の副作用そのもので守る:
 *  ・地平線のフェード: ステージ4の実測(縦持ち 430×932・画面の高さ878)で、薄れ始め=地平線の約110px下(森の足元)+薄れの帯120px
 *    =地平線の約230px下で濃さ1。余白6pxを足して 236px。
 *  ・可視域: 絵の上端(足元−立ち絵の背丈)が画面の上端より下(下の footMin の2つ目)。
 *  ・移動可能帯: 下の clampRectToPlayableArea(今までどおり)。
 */
const LAKE_LORD_SURF_TOP_SCREEN_PX = 236;
/** 体を置く所: 湖の中(縁から内側)・画面の中・行ける帯の中(§8-15)。surfacing=浮上する所を選ぶ時(足元の上限を上の値にする)。 */
/**
 * 突進の終点の横の幅(社長指示2026-12-02「端から端まで縦横無尽」): 今映っている画面の端ではなく、**プレイヤーを中心に、カメラが
 * これだけ引いた時の画面の幅**まで走ってよい(ボス戦のカメラは主を画面に収めるよう引く=bossFramingFor)。余白は絵の半分強(world px)。
 */
const LAKE_LORD_DASH_VIEW_ZOOM = 0.5;
const LAKE_LORD_DASH_SIDE_MARGIN = 144;
const placeBody = (lake: LakeEllipse, p: LakeLordPt, w: number, h: number, surfacing = false, dashAroundX?: number): LakeLordPt => {
  const st = useGameStore.getState();
  let q = clampIntoLake(lake, p.x, p.y, 70);
  // 実際に映っている矩形(引きは地平線が支点)。足元が手前の薄れ(画面の下 LAKE_LORD_VIEW_BOTTOM_PX)と地平線の薄れにかからない所(§8-15・CLAUDE.md「Y方向」)。
  const z = Math.min(1, st.viewZoom > 0 ? st.viewZoom : 1);
  const rv = renderedViewRect(st.camera.x, st.camera.y, st.gameBounds.width, st.gameBounds.height, st.viewZoom);
  const mx = 144 / z; // 横の余白(画面 px)=絵の半分の幅(約215px)の2/3=体の大半が画面に入る(本体を2倍にした時に 90 → 180、8割にした時に 180 → 144)
  const footMin = surfacing
    ? Math.max(rv.horizonY + LAKE_LORD_SURF_TOP_SCREEN_PX / z, rv.top + LAKE_LORD_STAND_ART_H + 16)
    : rv.horizonY + LAKE_LORD_VIEW_TOP_PX;
  const footMax = rv.bottom - LAKE_LORD_VIEW_BOTTOM_PX / z;
  const foot = Math.max(footMin, Math.min(footMax, q.y + h / 2));
  if (dashAroundX !== undefined) {
    const half = st.gameBounds.width / (2 * LAKE_LORD_DASH_VIEW_ZOOM) - LAKE_LORD_DASH_SIDE_MARGIN;
    q = { x: Math.max(dashAroundX - half, Math.min(dashAroundX + half, q.x)), y: foot - h / 2 };
  } else q = { x: Math.max(rv.left + mx, Math.min(rv.right - mx, q.x)), y: foot - h / 2 };
  const c = clampRectToPlayableArea(q.x - w / 2, q.y - h / 2, w, h, {
    farBackdrop: st.farBackdrop, labTheme: false, corridorMode: st.corridorMode,
    m0AdvanceLimitX: st.m0AdvanceLimitX, m0LeftLimitX: st.m0LeftLimitX, corridorRunInActive: st.corridorRunInActive,
  });
  return clampIntoLake(lake, c.x + w / 2, c.y + h / 2, 40);
};

/**
 * 湖の主の1フレーム。gt=ゲーム時間(ms)・dt=秒・nowMs=実時間(lastHit/lastHurtAt/lastCounteredAt と同じ時計)。
 * blocked=待ちへ戻す場面(ステージボス戦・帰還サークル・カットイン・大きなイベント=§8-7)。
 */
export const runLakeLordTick = (e: Enemy, lake: LakeState, s: LakeLordTickState, gt: number, dt: number, nowMs: number, blocked: boolean): LakeLordTickResult => {
  const res: LakeLordTickResult = { firstSeen: false, cutin: false };
  if (s.activeId !== e.id) Object.assign(s, createLakeLordTickState(), { activeId: e.id, nextSurfaceAt: gt + rand(...LAKE_LORD_SURFACE_GAP_MS), nextSkillAt: gt + rand(...LAKE_LORD_SUB_GAP_MS) });
  const st = useGameStore.getState();
  const pl = st.player;
  const pcx = pl.x + pl.width / 2, pcy = pl.y + pl.height / 2;
  const cdMult = bossLowHpCdMult(e); // HP50%以下の CD×0.7(§8-5: 自分で呼ぶ)
  const gapMs = (r: readonly [number, number]): number => (FORCE_SKILL ? 1500 : rand(r[0], r[1]) * cdMult);
  let ll: LakeLordFields = e.lakeLord ?? createLakeLordFields(lake, gt, Math.random);
  const phase0 = ll.phase; // 浮上の音(段の変わり目・下の lakeLordRiseSfxOnPhase)
  const patch: Partial<Enemy> = {};
  const set = (p: Partial<LakeLordFields>): void => { ll = { ...ll, ...p }; };
  const engaged = !blocked && pl.health > 0 && lakeLordEngaged(lake, pcx, pcy);
  const playerInLake = lakeContains(lake, pcx, pcy);
  if (engaged !== (e.libAlerted === true)) patch.libAlerted = engaged;
  // 交戦の外で待っている間は、次の浮上・次の技の時計を止める(戻ったら続きから・§8-7)。
  const dtMs = s.lastGt === null ? 0 : Math.max(0, gt - s.lastGt);
  s.lastGt = gt;
  if (!engaged && ll.phase === 'sub') { s.nextSkillAt += dtMs; s.nextSurfaceAt += dtMs; s.maelReadyAt += dtMs; }
  const collapse = (e.bossFullStunUntil !== undefined && gt < e.bossFullStunUntil) || (e.stunUntil !== undefined && gt < e.stunUntil);
  const stunEnd = Math.max(e.bossFullStunUntil ?? 0, e.stunUntil ?? 0);

  // ---- 潜っている間の主=泳ぐ姿(社長指示2026-12-01「シルエットが泳いでないような?触手の下にくっついてないと」) ----
  // 姿は止まらず湖の中をうろつく(行き先ごとに巡航の速さ・小さな加速度=大きな弧で向きを変える・行き先の手前で次へ=減速し切らない)。
  // 突き上げの間は赤い円(プレイヤーの足元)へ速く寄る。コマ送りは泳ぐ速さに合わせる。向きは進む向き。
  // 浮上の前(向いた所へ泳ぐ・予兆・触手の引っ込め待ち)は、行き先=浮上に向いた所(着いたら減速して留まる・速さの上限と慣性はうろつきと同じ型)。
  const seekSurf = ll.phase === 'sub' && (s.surfSeek || ll.swimDarkAt !== undefined || ll.riseAt !== undefined);
  if (!lakeLordBodyExposed(ll.phase) && ll.phase !== 'fish') { // 釣り上げの間の位置は下の 'fish' の段が決める(刺さった一点+暴れ)
    const cur = ll.body ?? { x: e.x + e.width / 2, y: e.y + e.height / 2 };
    const up = ll.phase === 'upper' && ll.ring;
    let tgt: LakeLordPt;
    if (up && ll.ring) tgt = { x: ll.ring.x, y: ll.ring.y - LAKE_LORD_HIT_H / 2 };
    // メイルシュトロームの間は湖の真ん中へ泳いで留まる(社長指示2026-12-02)。速さ・慣性は浮上の場所へ向かう時と同じ(着いたら減速して留まる)。
    else if (ll.phase === 'mael') tgt = { x: lake.cx, y: lake.cy };
    else if (seekSurf) tgt = s.surfSpot ?? placeBody(lake, cur, LAKE_LORD_HIT_W, LAKE_LORD_HIT_H);
    else {
      if (!s.swimTarget || Math.hypot(s.swimTarget.x - cur.x, s.swimTarget.y - cur.y) < LAKE_LORD_SWIM_RETARGET_PX) {
        s.swimTarget = lakeLordSwimWanderPoint(lake, Math.random);
        s.swimCruise = rand(LAKE_LORD_SWIM_CRUISE[0], LAKE_LORD_SWIM_CRUISE[1]);
      }
      tgt = s.swimTarget;
    }
    let m = stepMover({ x: cur.x, y: cur.y, vx: ll.swimV?.vx ?? 0, vy: ll.swimV?.vy ?? 0 }, tgt.x, tgt.y, dt,
      up ? LAKE_LORD_SWIM_SPEED_UPPER : seekSurf || ll.phase === 'mael' ? LAKE_LORD_SURFACE_SEEK_SPEED : s.swimCruise,
      up ? LAKE_LORD_SWIM_ACCEL_UPPER : seekSurf || ll.phase === 'mael' ? LAKE_LORD_SURFACE_SEEK_ACCEL : LAKE_LORD_SWIM_ACCEL);
    // 突き上げの円が止まった後は、当たる時刻ちょうどに円の真下へ着く(突き上げの浮上で位置が飛ばない)。
    const upLock = !!up && gt >= ll.at + LAKE_LORD_UPPER_FOLLOW_MS && ll.hitAt !== undefined;
    if (upLock) {
      const a = lakeLordUpperApproach(cur, tgt, dt * 1000, (ll.hitAt as number) - (gt - dt * 1000));
      m = { x: a.x, y: a.y, vx: m.vx, vy: m.vy };
    }
    // 奥の縁へ寄せない(絵が水の縁で切れて見えなくなる)。突き上げ・浮上に向いた所へ泳ぐ間は湖の中だけ(行き先が奥寄りでも着ける)。
    // 円が止まった後は寄せない(円の真下=突き上げで出る所そのものへ着く)。
    const c = upLock ? { x: m.x, y: m.y } : up || seekSurf ? clampIntoLake(lake, m.x, m.y, 40) : lakeLordSwimKeep(lake, m);
    const sp = Math.hypot(m.vx, m.vy);
    set({ body: c, swimV: { vx: m.vx, vy: m.vy }, swimFace: m.vx > 12 ? 1 : m.vx < -12 ? -1 : (ll.swimFace ?? 1),
      swimFrame: (ll.swimFrame ?? 0) + ((dt * 1000) / LAKE_LORD_SWIM_FRAME_MS) * lakeLordSwimFrameRate(sp) });
  } else if (ll.swimV) set({ swimV: undefined });
  // ---- 触手(1本・当たりの部品): 根元を泳ぐ姿の頭の上へ、ばねのように少し遅れて付ける。向きは泳ぐ向き(散弾の間はプレイヤーの方) ----
  const tentacles = (() => {
    const b0 = ll.body ?? { x: e.x + e.width / 2, y: e.y + e.height / 2 };
    const sface = ll.swimFace ?? 1;
    const head = lakeLordSwimHead(b0, sface);
    const r0 = ll.tentRoot ?? head;
    const kf = 1 - Math.exp(-Math.max(0, dt) / LAKE_LORD_TENT_FOLLOW_TAU_S);
    const root = { x: r0.x + (head.x - r0.x) * kf, y: r0.y + (head.y - r0.y) * kf };
    const tface: 1 | -1 = ll.phase === 'shot' ? (pcx >= root.x ? 1 : -1) : sface;
    const hit = lakeLordTentHitFromRoot(root, tface);
    set({ tentRoot: root, tentFace: tface });
    return [{ x: hit.x, y: hit.y, vx: 0, vy: 0 }];
  })();
  set({ tentacles, hitTentacle: 0 });

  const body = (): LakeLordPt => ll.body ?? { x: e.x + e.width / 2, y: e.y + e.height / 2 };
  const toSub = (): void => {
    // 今の濃さから普段の濃さ(LAKE_LORD_SWIM_ALPHA)へ薄れる(潜り切った直後=0.7・突き上げの取りやめ=その時の濃さ・品質監査 A-5)。
    const a0 = lakeLordSwimLook(ll, gt).alpha;
    set({ swimDarkAt: undefined, swimFadeFrom: Math.abs(a0 - LAKE_LORD_SWIM_ALPHA) > 0.01 ? a0 : undefined, swimFadeAt: undefined });
    set({ phase: 'sub', at: gt, until: undefined, surf: lakeTween(0, 0, gt, 0), tilt: lakeTween(0, 0, gt, 0), poseOutAt: undefined,
      seg: undefined, segAt: undefined, segRunAt: undefined, segFrom: undefined, segTo: undefined, aim: undefined, fireAt: undefined,
      maelAt: undefined, ring: undefined, hitAt: undefined, volleys: undefined, riseAt: undefined });
    s.nextSkillAt = gt + gapMs(LAKE_LORD_SUB_GAP_MS);
    // 浮上の後だけ間を取り直す。潜行の技の途中で時刻が来ていたら、戻ってから少し後に浮上する(取り直すと浮上が先送りされ続けた)。
    s.nextSurfaceAt = lakeLordNextSurfaceAt(s.nextSurfaceAt, gt, s.surfaceRearm, gapMs(LAKE_LORD_SURFACE_GAP_MS));
    s.surfaceRearm = false;
    s.surfSpot = null; s.surfSpotFrom = null;
  };
  // ★クリティカル中は潜らない(社長指示2026-12-02「クリティカル中は潜らないようにして。攻撃は可」): 窓(lakeLordHoldSurface)が開いている間は
  //   潜る遷移を全部待たせる。技の途中からの潜水(交戦の外での取りやめ)は、その場の立ち尽くしへ置き換える(窓が閉じたら潜る)。
  const holdSurface = lakeLordHoldSurface(e, gt);
  const toSink = (): void => {
    if (holdSurface) {
      if (ll.phase !== 'stand' && ll.phase !== 'stun' && ll.phase !== 'rise') set({ phase: 'stand', at: gt, until: gt, poseOutAt: undefined, seg: undefined, segAt: undefined, segRunAt: undefined, segFrom: undefined, segTo: undefined, aim: undefined, fireAt: undefined });
      return;
    }
    s.surfDone = Infinity; // 潜ったら続きの技は出さない(次の浮上で0から)
    const b = body();
    // 潜行は ease-in-quad(沈み始めはゆっくり・水面の下へ吸い込まれる)。技の欄は同じフレームで消す(赤・紫が残らない)。
    set({ phase: 'sink', at: gt, until: gt + LAKE_LORD_SINK_MS, surf: lakeTween(Math.min(1, lakeTweenAt(ll.surf, gt)), 0, gt, LAKE_LORD_SINK_MS, 'inQuad'),
      seg: undefined, segAt: undefined, segRunAt: undefined, segFrom: undefined, segTo: undefined, aim: undefined, fireAt: undefined,
      tilt: lakeTween(lakeTweenAt(ll.tilt, gt), 0, gt, LAKE_LORD_UPPER_TILT_OUT_MS) });
    st.spawnRing(b.x, b.y + e.height / 2, 30, 150, 'rgba(170,210,230,0.55)', 5, 700);
  };
  // 水上の技の後の立ち尽くし: まだ続けて技を出すなら短く(LAKE_LORD_BETWEEN_SKILL_STAND_MS)、最後の技の後は従来の長さ。
  const surfChainLeft = (): boolean => s.surfDone < LAKE_LORD_SURF_SKILLS_PER_RISE;
  const afterSurfStandMs = (): number => (surfChainLeft() ? LAKE_LORD_BETWEEN_SKILL_STAND_MS : LAKE_LORD_AFTER_SKILL_STAND_MS);
  const toStand = (ms: number, poseOut: boolean): void => {
    set({ phase: 'stand', at: gt, until: gt + ms, poseOutAt: poseOut ? gt : undefined });
  };
  const splash = (x: number, y: number, big: boolean, mult = 1): void => {
    // 本体を2倍にした時(2026-12-01)に大きい輪・柱を体に合わせて大きく(230→340・柱 30px×6段 → 45px×6段)、8割にした時に 340→272・220→176・柱 36px(幅 32)。
    st.spawnRing(x, y, 20, big ? 272 : 160, 'rgba(190,225,240,0.7)', big ? 8 : 5, big ? 900 : 640);
    st.spawnRing(x, y, 10, big ? 176 : 110, 'rgba(240,250,255,0.6)', 3, big ? 620 : 460);
    // 粒は水の2色。大きい時は縦の柱(220msで立ち上げる)と、上へ跳ねて落ちる滴。mult=しぶきの量の倍率。
    st.spawnBurst(x, y - 10, '#9fcfe0', Math.round((big ? 16 : 9) * mult), 0, -1);
    st.spawnBurst(x, y - 10, '#eaf7ff', Math.round((big ? 12 : 7) * mult), 0, -1);
    if (big) {
      s.columns.push({ x, y, at: gt, k: 0, step: 36, w: 32, ms: 220, n: 3 });
      st.spawnBurst(x, y - 20, '#eaf7ff', Math.round(12 * mult), 0, -1);
    }
  };
  // 突進の i 本目の終点: 最後の1本はプレイヤーの方(縁まで)、それ以外は湖を端から端へ縦横無尽に(lakeLordDashWanderEnd)。横はプレイヤーの周りの広い幅まで。
  const dashEndFor = (i: number, from: LakeLordPt, prev: LakeLordPt | null): LakeLordPt => {
    const place = (q: LakeLordPt): LakeLordPt => placeBody(lake, q, e.width, e.height, false, pcx);
    return i >= LAKE_LORD_DASH_SEGMENTS - 1
      ? place(lakeLordDashEnd(lake, from, { x: pcx, y: pcy }, prev ?? undefined))
      : lakeLordDashWanderEnd(lake, from, prev, Math.random, place);
  };
  const startSurfSkill = (sk: LakeLordSkill): void => {
    s.lastSurf = sk;
    s.surfDone += 1;
    const b = body();
    if (sk === 'dash') {
      set({ phase: 'dash', at: gt, seg: 0, segAt: gt, segWindupMs: LAKE_LORD_DASH_WINDUP_FIRST_MS, segFrom: b, segTo: dashEndFor(0, b, s.prevDir), segRunAt: undefined });
      s.segDone = false;
    } else if (sk === 'jet') {
      set({ phase: 'jet', at: gt, fireAt: gt + LAKE_LORD_JET_WINDUP_MS, aim: { x: pcx, y: pcy, vx: 0, vy: 0 } });
    } else {
      toStand(LAKE_LORD_STAND_MS, false);
    }
  };

  // ---- 待ちの場面・交戦の外(§8-7・品質監査 A10): 技の途中でも取りやめ(崩しと同じ扱い)。赤・紫は同じフレームで消える ----
  const inSkill = ll.phase === 'dash' || ll.phase === 'jet' || ll.phase === 'mael' || ll.phase === 'shot' || ll.phase === 'upper';
  if (!collapse && inSkill && !engaged) {
    if (lakeLordBodyExposed(ll.phase)) toSink(); else toSub();
  }

  // ---- 崩し・カウンターの気絶(§8-3・§8-13): 技は取りやめ、強制で浮上。紫(気絶)の間は本体に当たる ----
  // 触手を近接で5回叩いた時の強制の浮上(社長指示2026-12-02)も同じ道(forceRise・水上に居る長さ=浮上の立ち尽くしと同じ)。
  const forceRise = (until: number): void => {
    const b = body(); // 泳いでいた所(水上ならその場)で強制の浮上=位置を寄せない(画面の外ならカメラが被写体として追う)
    const surfNow = lakeTweenAt(ll.surf, gt);
    if (surfNow < 0.5) splash(b.x, b.y + e.height / 2, true);
    set({ phase: 'stun', at: gt, until, body: b, poseOutAt: undefined, segRunAt: undefined, volleys: undefined, riseAt: undefined,
      surf: lakeTween(Math.min(1, surfNow), 1, gt, LAKE_LORD_FORCE_RISE_MS * Math.max(0, 1 - surfNow), 'outCubic'),
      seg: undefined, segAt: undefined, segFrom: undefined, segTo: undefined, aim: undefined, fireAt: undefined, maelAt: undefined, ring: undefined, hitAt: undefined,
      tilt: lakeTween(lakeTweenAt(ll.tilt, gt), 0, gt, LAKE_LORD_UPPER_TILT_OUT_MS) });
    s.upperBlast = null;
    s.surfaceRearm = true;
    s.surfSeek = false;
    s.surfSpot = null; s.surfSpotFrom = null;
  };
  if (collapse && ll.phase !== 'stun' && ll.phase !== 'fish') forceRise(stunEnd);
  // ---- 鞭の釣り上げの始まり(§9-1): 紫の本体へプレイヤーの鞭が入った(store の performWhipStrike が積んだ) ----
  // 鞭の当たりそのもの(致命の一撃)は今の経路で入っている。気絶の残り(致命の後の停止を含む)はこの間止め、叩きつけの後に戻す。
  {
    const hook = takeLakeLordFishHook();
    if (hook && hook.id === e.id && lakeFishCanStart(lakeLordBodyExposed(ll.phase), ll.phase === 'fish', s.fishKey, hook.key) && pl.health > 0) {
      s.fishKey = hook.key;
      // 鞭の当たりで更新された気絶(致命の一撃の停止)を読むため、今の store の値から取る。
      const cur = useGameStore.getState().enemies.find(q => q.id === e.id) ?? e;
      s.fishStunLeft = Math.max(0, (cur.stunUntil ?? gt) - gt);
      s.fishFullLeft = cur.bossFullStunUntil !== undefined && gt < cur.bossFullStunUntil ? cur.bossFullStunUntil - gt : null;
      s.fishFxAt = gt; s.fishStage = 'dive';
      s.upperBlast = null; s.surfSeek = false; s.surfSpot = null; s.surfSpotFrom = null; s.hurricaneHold = false;
      const b = body();
      s.fishTenPrev = 0; s.fishBounceAt = null;
      set({ phase: 'fish', at: gt, until: gt + LAKE_FISH_TOTAL_MS, fishAt: gt, fishFrom: b, fishStage: 'dive',
        fishSurf0: Math.min(1, Math.max(0, lakeTweenAt(ll.surf, gt))), fishTilt0: lakeTweenAt(ll.tilt, gt),
        poseOutAt: undefined, seg: undefined, segAt: undefined, segRunAt: undefined, segFrom: undefined, segTo: undefined, aim: undefined, fireAt: undefined,
        maelAt: undefined, ring: undefined, hitAt: undefined, volleys: undefined, riseAt: undefined });
      // プレイヤー: 無敵・移動と攻撃を止める(終わりで戻す)。
      useGameStore.setState(s2 => ({ player: { ...s2.player,
        lakeFish: { at: gt, until: gt + LAKE_FISH_TOTAL_MS, enemyId: e.id },
        lastDirection: (() => { const dx = b.x - pcx, dy = b.y - pcy, m = Math.hypot(dx, dy) || 1; return { x: dx / m, y: dy / m }; })(), // 主の方を向く
        grabbedUntil: Math.max(s2.player.grabbedUntil ?? 0, gt + LAKE_FISH_TOTAL_MS) } }));
      // 掛かった瞬間: 短い止め・鞭の先の水面に白い跳ね(浮き)・水中へ引き込まれるしぶき・水の音の頭。
      const hookY = b.y + e.height / 2;
      st.triggerHitstop(LAKE_FISH_HOOK_HITSTOP_MS);
      st.spawnRing(b.x, hookY, 6, 60, 'rgba(255,255,255,0.9)', 3, 360);
      st.spawnBurst(b.x, hookY - 6, '#ffffff', 10, 0, -1);
      splash(b.x, hookY, true, 1.5); // 水中へ引き込まれる(派手さの絵)
      st.triggerShake(200, 6);
      // 掛かった瞬間: 鞭の当たりと重い衝撃を低い音程で重ねる(主の大技の音は使わない)+水音。
      playSfx('whip-hit', 0.55, 260, 0.6); playSfx('heavy-impact', 0.35, 300, 0.78);
      playSfx('lake-fish-splash', 0.9, undefined, 0.85);
      // 潜る〜引っ張り合いの間はリールの糸が出続ける(社長支給の素材・振り上げで止める)。
      playSfx('lake-fish-reel', 0.85, LAKE_FISH_DIVE_MS + LAKE_FISH_TUG_MS);
      // 潜る/引っ張り合いは水面とプレイヤーへ寄せる(既存の寄り・振り上げの瞬間に戻る=一気に引く)。
      const nearMs = LAKE_FISH_DIVE_MS + LAKE_FISH_TUG_MS;
      // 寄る量は二人の距離から(二人とも画面の内側に収まる所まで)・寄る先は線の中点。
      const rv = renderedViewRect(st.camera.x, st.camera.y, st.gameBounds.width, st.gameBounds.height, st.viewZoom);
      const toSx = (wx: number): number => ((wx - rv.left) / Math.max(1, rv.right - rv.left)) * st.gameBounds.width;
      const nearMag = lakeFishNearZoomMag(st.gameBounds.width, toSx(pcx), toSx(b.x));
      if (nearMag > 0) st.triggerZoom(nearMag, nearMs + LAKE_FISH_NEAR_ZOOM.rampMs, nearMs, (pcx + b.x) / 2, (pl.y + pl.height + hookY) / 2);
    }
  }
  // ---- ハリケーンの引き出し(§9-2): 潜っている本体(泳ぐ影)が吸引の範囲に入ったら強制で浮上し、ハリケーンが終わるまで水上に留める ----
  {
    const h = st.hurricane;
    const submerged = !lakeLordBodyExposed(ll.phase) && ll.phase !== 'fish';
    if (lakeHurricaneCatches(submerged, body(), h, nowMs) && h) {
      const hb = body();
      forceRise(gt + (h.endsAt - nowMs));
      // 渦に巻き上げられる: 水柱と上へ巻き上がる粒(派手さの絵)。
      s.columns.push({ x: hb.x, y: hb.y + e.height / 2, at: gt, k: 0, step: 40, w: 60, ms: 260, n: 9 });
      for (let i = 0; i < 4; i++) st.spawnBurst(hb.x + (Math.random() - 0.5) * 120, hb.y + e.height / 2 - i * 30, i % 2 ? '#9fcfe0' : '#eaf7ff', 8, 0, -1);
      s.hurricaneHold = true;
    } else if (s.hurricaneHold) {
      if (ll.phase !== 'stun') s.hurricaneHold = false;
      else if (h && nowMs < h.endsAt) set({ until: Math.max(ll.until ?? gt, gt + (h.endsAt - nowMs)) }); // 続いている間は延ばす
      else s.hurricaneHold = false; // 終わった=今の until(=ハリケーンの終わり)で通常へ(すぐ潜ってよい)
    }
  }
  // 触手を近接で叩いた回数(潜っている間だけ数える・耐性の30秒は数えない・浮上のたびに0へ)。
  {
    const tmHits = takeLakeLordTentacleMeleeHits();
    if (lakeLordBodyExposed(ll.phase)) s.tentMelee = resetLakeTentMeleeCount(s.tentMelee);
    else if (!lakeLordHidden(ll.phase)) {
      const r = stepLakeTentMelee(s.tentMelee, tmHits, gt);
      s.tentMelee = r.state;
      if (r.surface && !collapse) forceRise(gt + LAKE_LORD_TENT_MELEE_SURFACE_MS);
    }
  }

  // ---- 段ごと ----
  let fishSlam: LakeLordPt | null = null; // 叩きつけた所(状態を書いた後にダメージを入れる)
  switch (ll.phase) {
    case 'sub': {
      if (!engaged) {
        // 交戦の外で待つ間は浮上の予兆を解いて普段の濃さへ戻す。戻ったら予兆(0.8秒)からやり直す(浮上の時計は止まっている・品質監査 C-2)。
        if (ll.swimDarkAt !== undefined) {
          set({ swimFadeFrom: lakeLordSwimLook(ll, gt).alpha, swimFadeAt: gt, swimDarkAt: undefined });
          s.nextSurfaceAt = Math.max(s.nextSurfaceAt, gt + LAKE_LORD_SWIM_OMEN_MS);
        }
        if (ll.riseAt !== undefined) set({ riseAt: undefined }); // 浮上の待ちも取りやめ(触手は出し直す)
        s.surfSeek = false;
        s.surfSpot = null; s.surfSpotFrom = null;
        break;
      }
      let surfAt = FORCE_SKILL ? (FORCE_SURF ? s.nextSkillAt : Infinity) : s.nextSurfaceAt;
      // 浮上に向いた所に居ないうちは予兆に入らない: 予兆の手前で泳ぐ姿を向いた所へ泳がせ(上の泳ぎ・速さの上限と慣性つき)、
      // 着くまで浮上の時刻を後ろへずらす(その分の待ちは浮上の間隔に含まれる)。着いたら予兆(0.8秒)→浮上。
      // 向いた所=プレイヤーの奥を優先(奥 → 横 → 手前・lakeLordSurfaceSpot)。可視域・地平線・行ける帯は placeBody が守る。
      // 一度決めた所は、プレイヤーが LAKE_LORD_SURFACE_REPICK_PX 動くまで保つ(行き先が毎フレーム揺れない)。
      if (ll.swimDarkAt === undefined && ll.riseAt === undefined && gt >= surfAt - LAKE_LORD_SWIM_OMEN_MS) {
        const cur = body();
        const pf = { x: pcx, y: pl.y + pl.height };
        if (!s.surfSpot || !s.surfSpotFrom || Math.hypot(pf.x - s.surfSpotFrom.x, pf.y - s.surfSpotFrom.y) > LAKE_LORD_SURFACE_REPICK_PX) {
          s.surfSpot = lakeLordSurfaceSpot(cur, pf, q => placeBody(lake, q, LAKE_LORD_HIT_W, LAKE_LORD_HIT_H, true)).spot;
          s.surfSpotFrom = pf;
        }
        if (!lakeLordSurfaceFits(cur, s.surfSpot)) {
          s.surfSeek = true;
          const delayed = gt + LAKE_LORD_SWIM_OMEN_MS;
          if (FORCE_SURF) s.nextSkillAt = Math.max(s.nextSkillAt, delayed); else s.nextSurfaceAt = Math.max(s.nextSurfaceAt, delayed);
          surfAt = Math.max(surfAt, delayed);
        } else s.surfSeek = false;
      }
      const surfReady = gt >= surfAt;
      // 浮上の予兆: 約0.8秒前から水の下の姿を濃くする(描画が swimDarkAt から引く)。
      if (!surfReady && !s.surfSeek && ll.swimDarkAt === undefined && gt >= surfAt - LAKE_LORD_SWIM_OMEN_MS) set({ swimDarkAt: gt, swimFadeFrom: undefined, swimFadeAt: undefined });
      if (surfReady) {
        // 浮上は触手を引っ込め切ってから(立ち絵と触手を同時に出さない・社長報告2026-12-01「ボスが2体になっちゃった」)。
        // 待ちの長さ=今の触手の出ている量ぶんの引っ込め(TENT_IN_MS×出ている量)。待つ間も泳ぐ姿は動き続け、浮上はその時の所から。
        if (ll.riseAt === undefined) {
          const tNow = ll.tent ? Math.max(0, Math.min(1, lakeTweenAt(ll.tent, gt))) : 1;
          set({ riseAt: gt + LAKE_LORD_TENT_IN_MS * tNow });
        }
        if (gt < (ll.riseAt ?? gt)) break;
        const b = body(); // 泳ぐ姿の居る所から浮上する(位置を寄せない=立ち絵の足元=泳ぐ姿の足元)
        s.surfSeek = false;
        s.surfSpot = null; s.surfSpotFrom = null;
        s.pendingSurf = FORCE_SURF ? FORCE_SKILL : pickLakeLordSurfaceSkill(Math.random, s.lastSurf);
        s.surfaceRearm = true;
        set({ phase: 'rise', at: gt, until: gt + LAKE_LORD_RISE_MS, body: b, surf: lakeTween(0, 1, gt, LAKE_LORD_RISE_MS, 'outCubic'), tilt: lakeTween(0, 0, gt, 0), riseAt: undefined });
        splash(b.x, b.y + e.height / 2, true);
        break;
      }
      if (!FORCE_SURF && gt >= s.nextSkillAt && ll.swimDarkAt === undefined && !s.surfSeek) { // 浮上の予兆・向いた所へ泳ぐ間は潜行の技を始めない
        const sk = FORCE_SKILL ?? pickLakeLordSubSkill(Math.random, { last: s.lastSub, maelReady: gt >= s.maelReadyAt, playerInLake });
        if ((sk === 'upper' || sk === 'mael') && !playerInLake) { s.nextSkillAt = gt + 500; break; }
        s.lastSub = sk;
        // 潜行の技は水の下のまま(浮上の量は0に固定・立ち絵は出ない)。
        if (sk === 'shot') set({ phase: 'shot', at: gt, volleys: [], surf: lakeTween(0, 0, gt, 0) });
        else if (sk === 'mael') { set({ phase: 'mael', at: gt, maelAt: gt + LAKE_LORD_MAEL_WINDUP_MS, surf: lakeTween(0, 0, gt, 0) }); s.maelReadyAt = gt + LAKE_LORD_MAEL_CD_MS * cdMult; }
        else if (sk === 'upper') set({ phase: 'upper', at: gt, hitAt: gt + LAKE_LORD_UPPER_FOLLOW_MS + LAKE_LORD_UPPER_LOCK_MS, ring: { x: pcx, y: pcy + pl.height / 2, vx: 0, vy: 0 } });
      }
      break;
    }
    case 'rise': {
      if (gt >= (ll.until ?? gt)) {
        if (!engaged) { toSink(); break; }
        s.surfDone = 0;
        startSurfSkill(s.pendingSurf ?? 'stand');
        s.pendingSurf = null;
      }
      break;
    }
    case 'stand': {
      // クリティカル中に立ち尽くしが明けたら、潜らずに水上の技を出す(攻撃は可・浮上した時と同じ選び方)。
      // 1回の浮上で水上の技を LAKE_LORD_SURF_SKILLS_PER_RISE 個まで続けて出す(社長指示2026-12-02「水上の時間を増やす」)。
      if (engaged && gt >= (ll.until ?? gt) && (holdSurface || surfChainLeft())) startSurfSkill(FORCE_SURF && FORCE_SKILL ? FORCE_SKILL : pickLakeLordSurfaceSkill(Math.random, s.lastSurf));
      else if (gt >= (ll.until ?? gt) || (!engaged && gt - ll.at > 400)) toSink();
      break;
    }
    case 'stun': {
      if (!collapse && gt >= (ll.until ?? gt)) toSink();
      break;
    }
    case 'sink': {
      // 潜る途中でクリティカルの窓が開いた: 浮き戻って、窓が閉じるまで立ち尽くす(立ち尽くしの終わりの潜水は toSink が待たせる)。
      if (holdSurface) {
        const sNow = Math.min(1, lakeTweenAt(ll.surf, gt));
        set({ phase: 'stand', at: gt, until: gt, surf: lakeTween(sNow, 1, gt, LAKE_LORD_FORCE_RISE_MS * Math.max(0, 1 - sNow), 'outCubic') });
        break;
      }
      if (gt >= (ll.until ?? gt)) { s.prevBody = body(); toSub(); }
      break;
    }
    case 'dash': {
      const segAt = ll.segAt ?? gt;
      const from = ll.segFrom ?? body(), to = ll.segTo ?? body();
      if (ll.segRunAt === undefined) {
        // 溜め(赤の流星の線=走る道。溜めの始まりに出て、走り出しで描き切る)。
        if (gt - segAt >= (ll.segWindupMs ?? LAKE_LORD_DASH_WINDUP_MS)) {
          set({ segRunAt: gt, segRunMs: lakeLordDashRunMs(from, to) });
          s.segRunReal = nowMs; s.segDone = false;
          playSfx('thor-thrust', 0.7, undefined, 0.8); // 突進の音は段ごとの走り出しの1回だけ(品質監査 A1)
          s.dashFxAt = gt; s.dashWakeAt = gt;
        }
        break;
      }
      const runMs = ll.segRunMs ?? 400;
      const u = Math.min(1, (gt - ll.segRunAt) / runMs);
      const prev = body();
      const now = lakeLordDashPos(from, to, u);
      set({ body: now });
      // 水を割って走る: 足元の飛沫(50msごと)と航跡の波紋(120msごと)。
      const footY = now.y + e.height / 2;
      if (gt >= s.dashFxAt) { s.dashFxAt = gt + 50; st.spawnBurst(now.x, footY, '#bfe0ec', 6, 0, -1); }
      if (gt >= s.dashWakeAt) { s.dashWakeAt = gt + 120; st.spawnRing(now.x, footY, 20, 90, 'rgba(190,225,240,0.45)', 4, 700); }
      // 体当たり(走りの全フレームで当たり得る=線が在る間だけ)。1本で当たるのは1回まで。カウンターで弾ける。
      if (!s.segDone) {
        if ((e.lastCounteredAt ?? 0) >= s.segRunReal) {
          s.segDone = true;
          patch.stunUntil = gt + LAKE_LORD_DASH_COUNTER_STUN_MS; // 弾かれた=1.5秒気絶(浮上したまま・次のフレームで stun へ)
        } else if ((pl.lastHurtAt ?? 0) >= s.segRunReal) {
          s.segDone = true;
        } else {
          const blast: PumpkinBlast = {
            x: now.x, y: now.y, radius: LAKE_LORD_DASH_HALF_W, damage: LAKE_LORD_DASH_DAMAGE, enemyId: e.id,
            moveKey: 'lake-dash', postureKey: 'lake-dash',
            capsule: { fx: prev.x, fy: prev.y, tx: now.x, ty: now.y, halfWidth: LAKE_LORD_DASH_HALF_W },
          };
          useGameStore.setState(s2 => ({ pumpkinBlasts: [...s2.pumpkinBlasts, blast] }));
        }
      }
      if (u >= 1) {
        const seg = (ll.seg ?? 0) + 1;
        splash(to.x, to.y + e.height / 2, true); // 折り返しの終点で大きな水しぶき
        st.triggerShake(200, 6);
        const dl = Math.hypot(to.x - from.x, to.y - from.y) || 1;
        s.prevDir = { x: (to.x - from.x) / dl, y: (to.y - from.y) / dl };
        if (seg >= LAKE_LORD_DASH_SEGMENTS || !engaged) {
          set({ seg: undefined, segAt: undefined, segRunAt: undefined, segFrom: undefined, segTo: undefined });
          toStand(afterSurfStandMs(), true);
        } else {
          const nto = dashEndFor(seg, to, s.prevDir);
          set({ seg, segAt: gt, segWindupMs: LAKE_LORD_DASH_WINDUP_MS, segFrom: to, segTo: nto, segRunAt: undefined });
        }
      }
      break;
    }
    case 'jet': {
      const fireAt = ll.fireAt ?? gt;
      const b = body();
      if (gt < fireAt) {
        // 照準はミーミルのレーザーと同じ物理(慣性つきで追う・最後の LOCK だけ止まる)。
        if (fireAt - gt > MIMIR_LASER_LOCK_MS && ll.aim) {
          const caps = mimirLaserTrackCaps(87);
          const prog = 1 - (fireAt - gt) / LAKE_LORD_JET_WINDUP_MS;
          const a = stepLaserAim(ll.aim, pcx, pcy, dt, caps.maxPxS, caps.accel, prog);
          set({ aim: a });
        }
        patch.heroFaceX = (ll.aim?.x ?? pcx) >= b.x ? 1 : -1;
        break;
      }
      // 格闘の構えで受けられたら中断(research/BRAWLER.md §12-3d)=普通に撃ち終えた時と同じ休みへ。紫の予告・水色の帯は同じフレームで消える。
      if (gt < fireAt + LAKE_LORD_JET_FIRE_MS && !takeBrawlerBeamCut(e.id, gt)) {
        const ax = (ll.aim?.x ?? pcx) - b.x, ay = (ll.aim?.y ?? pcy) - b.y;
        const al = Math.hypot(ax, ay) || 1;
        const ux = ax / al, uy = ay / al;
        const tx = b.x + ux * LAKE_LORD_JET_RANGE, ty = b.y + uy * LAKE_LORD_JET_RANGE;
        const pr = Math.max(pl.width, pl.height) / 2;
        // 味方の盾は光線の壁(ミーミル・バス停のレーザーと同じ・絵は pixiScene の strokeBeamLayers が同じ関数で割る)。先は丸い。
        const shield = currentFriendlyShield();
        const split = shield ? splitBeamAtShield(b.x, b.y, tx, ty, LAKE_LORD_JET_HALF_W, shield, true) : null;
        if (split && shield) noteShieldBeam(shield, split, dt, e);
        const reaches = split ? beamStripsHit(split.strips, pcx, pcy, pr, false)
          : Math.hypot(pcx - (b.x + ux * Math.max(0, Math.min(LAKE_LORD_JET_RANGE, (pcx - b.x) * ux + (pcy - b.y) * uy))),
            pcy - (b.y + uy * Math.max(0, Math.min(LAKE_LORD_JET_RANGE, (pcx - b.x) * ux + (pcy - b.y) * uy)))) <= LAKE_LORD_JET_HALF_W + pr;
        if (pl.health > 0 && reaches) {
          st.damagePlayer(LAKE_LORD_JET_DAMAGE, '湖の主の水鉄砲', pcx, pcy, LAKE_LORD_TYPE, undefined, 'lake-jet', undefined, undefined, { type: LAKE_LORD_TYPE, id: e.id });
        }
        if (Math.floor((gt - dt * 1000 - fireAt) / 120) !== Math.floor((gt - fireAt) / 120)) st.spawnBurst(tx, ty, '#bae6fd', 6);
        // 口から判定の起点へ流れ落ちる水の柱の粒(派手さの絵・80msごとに4個)。
        if (gt >= s.jetFxAt) {
          s.jetFxAt = gt + 80;
          const face = (e.heroFaceX ?? 1) >= 0 ? 1 : -1;
          st.spawnBurst(b.x + face * LAKE_LORD_MOUTH_DX, b.y + LAKE_LORD_MOUTH_DY, '#9fd6e3', 4);
        }
        break;
      }
      set({ aim: undefined, fireAt: undefined });
      toStand(afterSurfStandMs(), true);
      break;
    }
    case 'mael': {
      const maelAt = ll.maelAt ?? gt;
      const lakePt = (d0: number): LakeLordPt => {
        const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * d0;
        return { x: lake.cx + Math.cos(a) * d * lake.r, y: lake.cy + Math.sin(a) * d * lake.r * 0.5 };
      };
      if (gt < maelAt) {
        // 溜めの音(社長支給2026-12-03「ため中の音はこっち」・約4.0秒): 鳴り終わりが発動の瞬間に重なるよう、発動の LAKE_MAEL_CHARGE_SFX_MS 前に1回だけ鳴らす
        //   (溜め6秒の後半4秒=音が高まり切った所で発動の2本へつながる)。
        if (gt - dt * 1000 < maelAt - LAKE_MAEL_CHARGE_SFX_MS && gt >= maelAt - LAKE_MAEL_CHARGE_SFX_MS) playSfx('lake-mael-charge');
        // 溜め: 湖の水が沸き立ち始める(泡と波紋が1回/秒→8回/秒へ・揺れは終盤で2→6)。
        const prog = Math.max(0, Math.min(1, 1 - (maelAt - gt) / LAKE_LORD_MAEL_WINDUP_MS));
        s.maelFxAcc += dt * (1 + 7 * prog);
        while (s.maelFxAcc >= 1) {
          s.maelFxAcc -= 1;
          const q = lakePt(0.85);
          st.spawnRing(q.x, q.y, 6, 20 + Math.random() * 40, 'rgba(200,230,245,0.3)', 3, 700);
          st.spawnBurst(q.x, q.y, '#dbeafe', 3, 0, -1);
        }
        if (gt >= s.maelShakeAt) { s.maelShakeAt = gt + 300; st.triggerShake(320, 2 + 4 * Math.max(0, (prog - 0.5) / 0.5)); }
      }
      if (gt >= maelAt && gt < maelAt + LAKE_LORD_MAEL_ACTIVE_MS) {
        if (gt - dt * 1000 < maelAt) {
          st.triggerShake(600, 10); st.spawnRing(lake.cx, lake.cy, 40, lake.r, 'rgba(196,160,255,0.6)', 8, 900);
          playSfx('lake-mael-a'); playSfx('lake-mael-b'); // 発動の音(社長支給の2本を重ねる)
        }
        // 渦の5秒は画面を揺らし続ける(低く細かい・溜めの終わりの強さ=6のまま保つ・社長指示2026-12-01「画面も揺らす」)。
        if (gt >= s.maelShakeAt) { s.maelShakeAt = gt + LAKE_MAEL_SHAKE_EVERY_MS; st.triggerShake(LAKE_MAEL_SHAKE_MS, LAKE_MAEL_SHAKE_PX); }
        // 渦の5秒: 沸き立つ泡(100msごとに3〜5か所・4〜16粒)と湯気(100msに4つ・白・1.2秒で60px上へ)。
        if (gt >= s.maelBubbleAt) {
          s.maelBubbleAt = gt + 100;
          const n = 3 + Math.floor(Math.random() * 3);
          for (let i = 0; i < n; i++) { const q = lakePt(0.9); st.spawnBurst(q.x, q.y, Math.random() < 0.5 ? '#dbeafe' : '#c4b5fd', 4 + Math.floor(Math.random() * 13), 0, -1); }
          for (let i = 0; i < 4; i++) { const q = lakePt(0.9); st.spawnSmoke(q.x, q.y, 18, 46, 0xffffff, { alpha: 0.35, duration: 1200, driftY: -50 }); }
        }
        // 湖の中に居る間の継続ダメージ(刻みは被弾無敵1秒=sourceId=湖の主・§8-14)。カウンター不可(紫)。
        if (pl.health > 0 && lakeContains(lake, pcx, pcy)) {
          st.damagePlayer(LAKE_LORD_MAEL_DAMAGE, '湖の主のメイルシュトローム', pcx, pcy, LAKE_LORD_TYPE, undefined, 'lake-mael', e.id, undefined, { type: LAKE_LORD_TYPE, id: e.id }, { knockback: 'none' });
        }
      } else if (gt >= maelAt + LAKE_LORD_MAEL_ACTIVE_MS) toSub();
      break;
    }
    case 'shot': {
      const times = lakeLordVolleyTimes(ll.at);
      const vs = [...(ll.volleys ?? [])];
      let changed = false;
      // 段ごとの溜めの始まりに、その段の発射元(触手)と向き(その時のプレイヤー)を決める=予告と弾の向きが一致する。
      while (vs.length < times.length && gt >= times[vs.length].windupAt) {
        const k = vs.length;
        const t = tentacles[k % tentacles.length] ?? body();
        vs.push({ from: { x: t.x, y: t.y }, dirs: lakeLordShotDirs(t, { x: pcx, y: pcy }), windupAt: times[k].windupAt, fireAt: times[k].fireAt, fired: false });
        changed = true;
        // 溜めの始まり: 触手の所の水面が膨らむ(波紋と泡)。
        st.spawnRing(t.x, t.y, 6, 50, 'rgba(190,225,240,0.5)', 3, 520);
        st.spawnBurst(t.x, t.y, '#eaf7ff', 6, 0, -1);
      }
      for (let k = 0; k < vs.length; k++) {
        const v = vs[k];
        if (v.fired || gt < v.fireAt) continue;
        vs[k] = { ...v, fired: true }; changed = true;
        for (const d of v.dirs) {
          const p = createEnemyProjectile(e, pl, v.from.x + d.x * 500, v.from.y + d.y * 500, v.from.x, v.from.y,
            { speed: LAKE_LORD_SHOT_SPEED, damage: LAKE_LORD_SHOT_DAMAGE, size: LAKE_LORD_SHOT_SIZE });
          st.addProjectile({ ...p, postureKey: 'lake-shot', srcMoveKey: 'lake-shot' });
        }
        // 発射: 触手が水を割って撃つ水しぶき(赤い輪は出さない=赤は予告と弾だけ)。
        st.spawnRing(v.from.x, v.from.y, 10, 80, 'rgba(200,230,245,0.65)', 4, 700);
        st.spawnBurst(v.from.x, v.from.y, '#cfe8f2', 10, 0, -1);
      }
      if (changed) set({ volleys: vs });
      if (vs.length >= times.length && vs.every(v => v.fired) && gt >= times[times.length - 1].fireAt + LAKE_LORD_SHOT_WINDUP_MS * 0.5) toSub();
      break;
    }
    case 'upper': {
      const hitAt = ll.hitAt ?? gt;
      const locked = gt >= ll.at + LAKE_LORD_UPPER_FOLLOW_MS;
      if (!locked && !playerInLake) { toSub(); break; } // 追う間にプレイヤーが湖の外へ出た=取りやめ(§8-11)
      if (gt < hitAt) {
        const ring = ll.ring ?? { x: pcx, y: pcy, vx: 0, vy: 0 };
        const r1 = stepLakeLordRing(ring, pcx, pl.y + pl.height, dt, locked);
        set({ ring: r1 });
        // 円の縁から上へ立ちのぼる泡(80msごとに3粒・縁の上のばらばらの所)。
        if (gt >= s.upperFxAt) {
          s.upperFxAt = gt + 80;
          for (let i = 0; i < 3; i++) {
            const a = Math.random() * Math.PI * 2;
            st.spawnBurst(r1.x + Math.cos(a) * LAKE_LORD_UPPER_RADIUS, r1.y + Math.sin(a) * LAKE_LORD_UPPER_RADIUS * 0.5, '#eaf7ff', 1, 0, -1);
          }
        }
        break;
      }
      // 突き上げ(消え切った瞬間=当たる)。体は円の所から上を向いて飛び出す。
      const r = ll.ring ?? { x: pcx, y: pl.y + pl.height, vx: 0, vy: 0 };
      // 判定の基準点を赤い円に揃える: 爆風の判定はプレイヤーの体の中心で見るので、中心を体の半分だけ上へずらす(=足元が円の中か)。
      // 1発目は死なない(倍率の後の量で体力1を残す=空中で体力が尽きたら着地の2発目で死ぬ・§8-12・品質監査 A5)。
      const blast: PumpkinBlast = {
        x: r.x, y: r.y - pl.height / 2, radius: LAKE_LORD_UPPER_RADIUS, damage: LAKE_LORD_UPPER_DAMAGE, enemyId: e.id, moveKey: 'lake-uppercut', postureKey: 'lake-uppercut',
        kbSpeed: 0, kbMs: 0, nonLethal: true,
      };
      useGameStore.setState(s2 => ({ pumpkinBlasts: [...s2.pumpkinBlasts, blast] }));
      s.upperBlast = blast; s.upperReal = nowMs;
      // 本体は赤い円の真下から出る(可視域の寄せ placeBody は掛けない=円と出る所がずれない・品質監査 A-3)。
      const b = { x: r.x, y: r.y - e.height / 2 };
      // 社長指示2026-12-01「突き上げもっと勢いよく」: 浮上は ease-out-back(1.3)で100ms=水面を突き破って高く跳ねる(描画の跳ね lakeLordUpriseJumpPx を重ねる)。
      // 傾きは描画が uprise の経過から引く(lakeLordUpriseTilt=一気に0.75→0.5)。判定と時刻(消え切る=当たる)は変えない。
      set({ phase: 'uprise', at: gt, body: b, ring: undefined, surf: lakeTween(0, 1, gt, LAKE_LORD_UPPER_RISE_MS, 'outBackUpper'),
        tilt: lakeTween(LAKE_LORD_UPPER_TILT_RAD, LAKE_LORD_UPPER_TILT_RAD, gt, 0) });
      // 突き上げの瞬間(派手さの絵・判定なし): しぶき倍・大きな水柱(高さ LAKE_LORD_UPPER_COLUMN_H・幅 COLUMN_W)・揺れ・一瞬の間・低い衝撃音。
      splash(b.x, b.y + e.height / 2, true, 2);
      s.columns.push({ x: b.x, y: b.y + e.height / 2, at: gt, k: 0, step: LAKE_LORD_UPPER_COLUMN_H / 6, w: LAKE_LORD_UPPER_COLUMN_W, ms: LAKE_LORD_UPPER_COLUMN_MS, n: 6 });
      st.spawnRing(b.x, b.y + e.height / 2, 30, 420, 'rgba(225,242,252,0.75)', 10, 760);
      st.triggerShake(260, 10);
      st.triggerHitstop(LAKE_LORD_UPPER_HITSTOP_MS);
      playSfx('heavy-impact', 0.9, undefined, 0.62);
      break;
    }
    case 'fish': {
      // 鞭の釣り上げ(§9-1): 潜る → 引っ張り合い → 振り上げ(水柱とともに吊り上がる) → 叩きつけ。位置・浮上の量・傾きは lakeLordFish の純関数。
      const t = gt - (ll.fishAt ?? ll.at);
      const k = lakeFishStageAt(t);
      const prevStage = s.fishStage;
      s.fishStage = k.stage;
      // 気絶の残りを止める(叩きつけの後に残りを殴れる)。
      patch.stunUntil = gt + s.fishStunLeft;
      if (s.fishFullLeft !== null) patch.bossFullStunUntil = gt + s.fishFullLeft;
      // 引っ張り合いが終わった瞬間: 振り上げの起点=最後の暴れの位置(凪に戻さない)。
      if (prevStage === 'tug' && k.stage !== 'tug' && ll.body) set({ fishFrom: ll.body });
      const from = ll.fishFrom ?? body();
      const th = lakeFishThrash(t);
      const sv = lakeFishSurf(t, ll.fishSurf0 ?? 1);
      const tv = k.stage === 'dive' ? lakeFishTilt(t, ll.fishTilt0 ?? 0) : lakeFishTilt(t);
      const pt = { x: from.x + th.x, y: from.y + th.y };
      set({ body: pt, surf: lakeTween(sv, sv, gt, 0), tilt: lakeTween(tv, tv, gt, 0), fishStage: k.stage,
        // 引っ張り合いの間は水の下の姿を速く回す(暴れている)。
        swimFrame: (ll.swimFrame ?? 0) + (k.stage === 'tug' ? ((dt * 1000) / LAKE_LORD_SWIM_FRAME_MS) * 2.4 : 0) });
      const foot = pt.y + e.height / 2;
      if (k.stage === 'tug' && gt >= s.fishFxAt) {
        // 引っ張り合い: 刺さった一点の水面に小さな飛沫が連続(派手さの絵=多め)。
        s.fishFxAt = gt + LAKE_FISH_TUG_FX_MS;
        st.spawnBurst(pt.x + (Math.random() - 0.5) * 40, foot, Math.random() < 0.5 ? '#9fcfe0' : '#eaf7ff', 7, 0, -1);
        st.spawnRing(pt.x, foot, 10, 70 + Math.random() * 40, 'rgba(200,230,245,0.55)', 3, 520);
      }
      if (k.stage === 'tug' && prevStage === 'dive') st.triggerShake(160, 3);
      // 引っ張り合いの音: 鞭が張った瞬間に鞭の音を低く(断続)。
      if (k.stage === 'tug') {
        const ten = lakeFishTension(t);
        if (s.fishTenPrev < 0.85 && ten >= 0.85) {
          playSfx('whip-swing', 0.22, 160, 0.72 + Math.random() * 0.1);
          // 張った瞬間ごとに主が暴れる水音(バシャバシャ・高さと大きさを毎回少し変える=同じ音の繰り返しに聞こえない)。
          playSfx('lake-fish-splash', 0.6 + Math.random() * 0.3, undefined, 0.88 + Math.random() * 0.24);
        }
        if (s.fishTenPrev < 0.98 && ten >= 0.98) playSfx('whip-hit', 0.14, 120, 0.8);
        s.fishTenPrev = ten;
      }
      // 吊り上げた主から水が落ちる(持ち上げの高さぶん上から下向きに・振り上げで多く・頂点で減り・落ちる間に増える)。
      if ((k.stage === 'hoist' || k.stage === 'hang' || k.stage === 'fall') && gt >= s.fishFxAt) {
        s.fishFxAt = gt + (k.stage === 'hang' ? 110 : k.stage === 'fall' ? 30 : 45);
        const lift = lakeFishLiftPx(t);
        // 出す位置=吊り上げた絵の下端(足元+持ち上げ)の横幅いっぱい。白に近い色(暗い水色は照明で沈む)・量は多め。縦の筋(下向きの小さな水柱)も混ぜる。
        const bottomY = foot - lift;
        for (let i = 0; i < 7; i++) {
          st.spawnBurst(pt.x + (Math.random() - 0.5) * LAKE_FISH_DRIP_W, bottomY - Math.random() * 30, Math.random() < 0.5 ? '#ffffff' : '#e6f7ff', 3, 0, 1);
        }
        if (Math.random() < 0.6) s.columns.push({ x: pt.x + (Math.random() - 0.5) * LAKE_FISH_DRIP_W, y: bottomY, at: gt, k: 0, step: -16, w: 8, ms: 150, n: 3 });
      }
      if (k.stage === 'hoist' && prevStage !== 'hoist') {
        // 振り上げ: 水面を割って大きな水柱(高さ=吊り上げの頂点まで)・輪・揺れ。
        splash(from.x, foot, true, 2.5);
        s.columns.push({ x: from.x, y: foot, at: gt, k: 0, step: LAKE_FISH_LIFT_PX / 6 + 20, w: LAKE_LORD_UPPER_COLUMN_W, ms: 300, n: 9 });
        st.spawnRing(from.x, foot, 30, 380, 'rgba(225,242,252,0.75)', 10, 760);
        st.triggerShake(240, 8);
        playSfx('heavy-impact', 0.5, 320, 0.8); playSfx('whip-hit', 0.5, 220, 0.7);
        playSfx('lake-fish-splash', 1, undefined, 0.8); // 水面を割る水音(低めで大きく)
        playSfx('lake-rise-fish'); // 吊り上げた時の浮かび上がる音(社長支給・低音を足した版)
        notifyTechProc('whipfish'); // 技名は水面を割った瞬間に出す
      }
      if (k.stage === 'done') {
        // 叩きつけ: 最大の水飛沫(柱+輪+粒を多く)・揺れ・ヒットストップ・寄り。ダメージは状態を書いた後に既存の経路で(下の fishSlam)。
        // しぶきは左右を非対称に(手前・プレイヤー側を厚く)・輪は少し遅れて中心をずらして出す。
        const toP = pcx >= from.x ? 1 : -1;
        // 叩いた瞬間は小さく(主のシルエットを先に見せる)・大きい白(しぶき・水柱)は LAKE_FISH_SLAM_FX_DELAY_MS 遅らせる。
        splash(from.x + toP * 110, foot + 10, false, 1.6);
        s.fishLateSplash = { at: gt + LAKE_FISH_SLAM_FX_DELAY_MS, x: from.x, y: foot, toP };
        // 輪は遅れて出る2本だけ(同時の同心円=予告の円に見えない)。太さ・濃さに差・外側ほど薄い。
        s.fishLateRings = [
          { at: gt + 50, x: from.x + toP * 40, y: foot + 6, r: 360, w: 6, ms: 760, a: 0.5 },
          { at: gt + 80, x: from.x - toP * 30, y: foot - 4, r: 200, w: 3, ms: 560, a: 0.7 },
        ];
        s.fishBounceAt = gt;

        st.triggerShake(LAKE_FISH_SLAM_SHAKE.ms, LAKE_FISH_SLAM_SHAKE.mag);
        st.triggerHitstop(LAKE_FISH_SLAM_HITSTOP_MS);
        st.triggerZoom(LAKE_FISH_SLAM_ZOOM.mag, LAKE_FISH_SLAM_ZOOM.ms, LAKE_FISH_SLAM_ZOOM.holdMs, from.x, foot - 60);
        playSfx('heavy-impact', 1, undefined, 0.55);
        playSfx('whip-hit', 0.7, 300, 0.5);
        playSfx('lake-fish-splash', 1, undefined, 0.65); // 叩きつけの水音(さらに低く)
        // 主は水面に出たまま、止めていた残りの気絶へ戻る(潜るのは気絶が明けてから=今の 'stun')。
        const stunLeftUntil = gt + s.fishStunLeft;
        patch.stunUntil = s.fishStunLeft > 0 ? stunLeftUntil : undefined;
        if (s.fishFullLeft !== null) patch.bossFullStunUntil = gt + s.fishFullLeft;
        set({ phase: 'stun', at: gt, until: stunLeftUntil, body: from, surf: lakeTween(1, 1, gt, 0), fishStage: 'done', // 弾みの間はカメラの枠を保つ
          tilt: lakeTween(tv, 0, gt, LAKE_LORD_UPPER_TILT_OUT_MS), fishAt: undefined, fishFrom: undefined, fishSurf0: undefined, fishTilt0: undefined });
        s.fishStage = null;
        fishSlam = { x: from.x, y: from.y - e.height / 2 };
        // プレイヤーの lakeFish は until で自然に明ける(無敵・拘束も同じ時刻)。描画はその後 LAKE_FISH_END_DECAY_MS で絵のずれを戻す。
      }
      break;
    }
    case 'uprise': {
      if (gt - ll.at >= LAKE_LORD_UPPER_HOLD_MS) {
        set({ tilt: lakeTween(lakeTweenAt(ll.tilt, gt), 0, gt, LAKE_LORD_UPPER_TILT_OUT_MS) });
        toStand(LAKE_LORD_UPPER_STAND_MS + LAKE_LORD_POSE_OUT_MS, true);
      }
      break;
    }
  }

  // ---- 突き上げの結果(爆風が消えた後に、当たったか・弾かれたかを見る・§8-12/§8-13) ----
  if (s.upperBlast && !useGameStore.getState().pumpkinBlasts.includes(s.upperBlast)) {
    s.upperBlast = null;
    const p2 = useGameStore.getState().player;
    if ((e.lastCounteredAt ?? 0) >= s.upperReal) {
      patch.stunUntil = gt + LAKE_LORD_UPPER_COUNTER_STUN_MS; // 弾かれた=その場で浮上して2秒気絶
    } else if ((p2.lastHurtAt ?? 0) >= s.upperReal && p2.health > 0) {
      useGameStore.setState(s2 => ({ player: { ...s2.player,
        lakeLaunch: { at: gt, until: gt + LAKE_LAUNCH_MS, fallDmg: LAKE_LORD_UPPER_FALL_DAMAGE, srcId: e.id },
        grabbedUntil: Math.max(s2.player.grabbedUntil ?? 0, gt + LAKE_LAUNCH_MS) } }));
    }
  }

  // ---- 本体が初めて見えた(濃さが初めて0を超えた・stun を含む・品質監査 A7)。カットインは待ちの場面の外まで待つ ----
  if (!s.surfacedOnce && lakeTweenAt(ll.surf, gt) >= 0.05) { s.surfacedOnce = true; res.firstSeen = true; }
  // カットイン(アテンション)は浮上し切って全身が見えた瞬間(社長指示2026-12-03「水面にどか！っと出てきて全体像が見えた瞬間の方が迫力が出る」)。
  //   出会いの記録(firstSeen)は従来どおり見え始めた時。浮上し切らずに潜った場合は次に浮上し切った時まで待つ。
  if (s.surfacedOnce && !s.cutinShown && lakeLordBodyExposed(ll.phase) && lakeTweenAt(ll.surf, gt) >= LAKE_LORD_CUTIN_SURF) { s.cutinShown = true; s.cutinPending = true; }
  if (s.cutinPending && !blocked) { s.cutinPending = false; res.cutin = true; }

  // ---- 鞭の釣り上げの叩きつけの後: 浮上の量を弾ませる(1→約0.4→1・減衰)・遅れて出る輪 ----
  if (s.fishBounceAt !== null) {
    const tb = gt - s.fishBounceAt;
    if (ll.phase !== 'stun' || tb >= LAKE_FISH_BOUNCE_MS) {
      if (ll.phase === 'stun') set({ surf: lakeTween(1, 1, gt, 0) });
      set({ fishStage: undefined, fishCamK: 1 }); s.fishBounceAt = null; s.fishCamOutAt = gt; // 枠は LAKE_FISH_CAM_RELEASE_MS かけて外す
    }
    else { const v = lakeFishSlamSurf(tb); set({ surf: lakeTween(v, v, gt, 0) }); }
  }
  if (s.fishCamOutAt !== null) {
    const u = (gt - s.fishCamOutAt) / LAKE_FISH_CAM_RELEASE_MS;
    if (u >= 1 || ll.phase === 'fish') { set({ fishCamK: undefined }); s.fishCamOutAt = null; }
    else { const q = Math.max(0, u); set({ fishCamK: 1 - (q < 0.5 ? 2 * q * q : 1 - (-2 * q + 2) ** 2 / 2) }); }
  }
  if (s.fishLateRings.length) {
    for (const r of s.fishLateRings) if (gt >= r.at) st.spawnRing(r.x, r.y, 24, r.r, `rgba(225,242,252,${r.a})`, r.w, r.ms);
    s.fishLateRings = s.fishLateRings.filter(r => gt < r.at);
  }
  if (s.fishLateSplash && gt >= s.fishLateSplash.at) {
    const q = s.fishLateSplash;
    s.fishLateSplash = null;
    splash(q.x, q.y + 6, true, 3); // 足元(主の下端)から立ち上げる
    splash(q.x - q.toP * 70, q.y + 4, false, 1.2);
    s.columns.push({ x: q.x, y: q.y + 8, at: gt, k: 0, step: LAKE_LORD_UPPER_COLUMN_H / 6, w: LAKE_LORD_UPPER_COLUMN_W * 1.4, ms: 260, n: 12 });
  }
  // ---- 立っている間の足元の波紋(650〜900msのばらつき) ----
  if ((ll.phase === 'stand' || ll.phase === 'stun') && ll.body) {
    if (gt >= s.nextRippleAt) {
      s.nextRippleAt = gt + rand(650, 900);
      st.spawnRing(ll.body.x, ll.body.y + e.height / 2, 40, 130, 'rgba(190,225,240,0.35)', 3, 1100);
    }
  }
  // ---- 水の柱(splash の縦の粒の列を c.ms で立ち上げる・6段) ----
  if (s.columns.length) {
    for (const c of s.columns) {
      const want = Math.min(6, Math.floor(((gt - c.at) / c.ms) * 6));
      while (c.k <= want) {
        const h = c.k * c.step;
        for (let j = 0; j < Math.max(1, Math.round(c.n / 3)); j++) {
          st.spawnBurst(c.x + (Math.random() - 0.5) * c.w, c.y - h, (c.k + j) % 2 ? '#9fcfe0' : '#eaf7ff', 3, 0, -1);
        }
        c.k++;
      }
    }
    s.columns = s.columns.filter(c => c.k <= 6);
  }

  // ---- 触手(1本)の出入り: 潜行・メイルシュトローム・散弾の間は水面に出し、本体が浮上している間・突き上げで潜っている間は引っ込める(慣性つき) ----
  const wantOut = lakeLordTentWanted(ll) ? 1 : 0;
  const tentNow = ll.tent ? Math.max(0, Math.min(1, lakeTweenAt(ll.tent, gt))) : wantOut;
  if (!ll.tent || ll.tent.to !== wantOut) {
    set({ tent: wantOut ? lakeTween(tentNow, 1, gt, LAKE_LORD_TENT_OUT_MS * (1 - tentNow), 'outCubic') : lakeTween(tentNow, 0, gt, LAKE_LORD_TENT_IN_MS * tentNow, 'inQuad') });
    const t0 = tentacles[0];
    if (t0 && (wantOut ? tentNow < 0.5 : tentNow > 0.5)) st.spawnRing(t0.x, t0.y + LAKE_LORD_TENT_HIT_H / 2, 10, 90, 'rgba(200,230,245,0.55)', 4, 620);
  }
  // 触手の足元の波紋(出ている間・不規則な間)。
  if (wantOut && tentNow > 0.5 && tentacles[0] && gt >= s.tentRippleAt) {
    s.tentRippleAt = gt + rand(700, 1100);
    st.spawnRing(tentacles[0].x, tentacles[0].y + LAKE_LORD_TENT_HIT_H / 2, 24, 90, 'rgba(190,225,240,0.35)', 3, 1000);
  }

  // ---- 当たりの位置(水上=本体・潜行=触手)と箱(本体の箱/触手の絵の寸法)と向き ----
  const exposed = lakeLordBodyExposed(ll.phase);
  const at = exposed ? body() : lakeLordHidden(ll.phase) ? body() : tentacles[ll.hitTentacle] ?? body();
  const bw = exposed || lakeLordHidden(ll.phase) ? LAKE_LORD_HIT_W : LAKE_LORD_TENT_HIT_W;
  const bh = exposed || lakeLordHidden(ll.phase) ? LAKE_LORD_HIT_H : LAKE_LORD_TENT_HIT_H;
  if (e.width !== bw) patch.width = bw;
  if (e.height !== bh) patch.height = bh;
  patch.x = at.x - bw / 2; patch.y = at.y - bh / 2;
  patch.vx = 0; patch.vy = 0;
  if (ll.phase !== 'jet' && ll.phase !== 'dash') patch.heroFaceX = pcx >= at.x ? 1 : -1;
  else if (ll.phase === 'dash' && ll.segFrom && ll.segTo) patch.heroFaceX = ll.segTo.x >= ll.segFrom.x ? 1 : -1;
  setLakeLordTentacleHitId(exposed || lakeLordHidden(ll.phase) ? null : e.id);
  const riseSfx = lakeLordRiseSfxOnPhase(phase0, ll.phase);
  if (riseSfx === 'upper') playSfx('lake-rise-upper');
  else if (riseSfx === 'surface') playSfx('lake-rise-surface');
  else if (riseSfx === 'dive') {
    // 潜る: 浮上の音を少し低く鳴らし、LAKE_DIVE_BUBBLES_DELAY_MS 遅れて泡の音(社長「少しヅラしてこれ」)。
    playSfx('lake-rise-surface', 0.85, undefined, 0.9);
    playSfxLayers('lake-dive-bubbles', [{ delayMs: LAKE_DIVE_BUBBLES_DELAY_MS, rate: 1, gain: 1 }]);
  }
  patch.lakeLord = ll;
  useGameStore.setState(s2 => ({ enemies: s2.enemies.map(en => (en.id === e.id ? { ...en, ...patch } : en)) }));
  // 鞭の釣り上げの叩きつけ(§9-1): 主が水上('stun')へ戻った後に、既存のダメージの経路(体力・数字・死亡の処理)で入れる。体勢は削らない。
  if (fishSlam) {
    const dmg = lakeFishSlamDamage(e.maxHealth);
    const st2 = useGameStore.getState();
    withMastery('whip', () => st2.damageEnemy(e.id, dmg, false, false, false, 'other', 'player', null, 1, null, false, undefined, { skip: true }));
    st2.spawnDamageNumber(fishSlam.x, fishSlam.y, dmg, true, { enemyId: e.id });
  }
  return res;
};

/** 打ち上げの着地(落下の2発目・§8-12)。湖の主が倒れた後でも着地はする=毎フレーム呼ぶ。 */
export const runLakeLaunchLanding = (gt: number): void => {
  const st = useGameStore.getState();
  const ln = st.player.lakeLaunch;
  if (!ln || gt < ln.until) return;
  useGameStore.setState(s2 => ({ player: { ...s2.player, lakeLaunch: undefined } }));
  const p = useGameStore.getState().player;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  st.damagePlayer(ln.fallDmg, '湖の主の突き上げ', pcx, pcy, LAKE_LORD_TYPE, undefined, LAKE_LAUNCH_FALL_MOVE, undefined, undefined, { type: LAKE_LORD_TYPE, id: ln.srcId }, { knockback: 'none' });
  st.spawnRing(pcx, p.y + p.height, 10, 90, 'rgba(210,235,245,0.75)', 5, 520);
  st.spawnBurst(pcx, p.y + p.height, '#d6eef7', 16, 0, -1);
  st.triggerShake(260, 7);
};

/** 湖の主が居ない/倒れた時の後始末(触手のダメージ倍率を外す)。 */
export const releaseLakeLord = (active: Enemy | undefined): void => {
  if (!active) setLakeLordTentacleHitId(null);
};
