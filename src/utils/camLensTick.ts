// 画角の演出(research/TRUE_CAMERA.md §9-2b・§9-3)の毎フレームの配線。useGameLoop のフレームの頭(アテンションの枝と時間停止の
// 早期 return より前)で1回呼ぶ。合図は既にある値を読むだけ(store には書かない)。時計は実時間(アテンション・時間停止の間も進む)。
// `?camfx` が切れている時は何もしない(1行目で帰る)。
import { useGameStore, ATTENTION_IN_MS, ATTENTION_HOLD_MS, PLAYER_INTRO_LAND_MS } from '../store/gameStore';
import { CAM_FX_MODE, CAM_FX_BASE_R, projCamOn } from './projFlag';
import { projGameSceneFor } from './projGameView';
import { getGunTechView, gunTechReleaseConsumed } from './gunTechRun';
import { isBigWindupPhase } from './battleCamera';
import { isEngageableBoss } from './bossEngagement';
import { isBountyType, isTerminalReaper } from './enemyUtils';
import { setCamLensLink, camLensCounterAt, resetCamLensLink, camLensResetGen } from './camLensLink';
import {
  camLensTarget, camLensDemoTarget, camLensR, newCamLensScript, newCamLensSpring, stepCamLens,
  type CamLensScriptState, type CamLensSpring, type CamLensScene,
} from './camLens';
import type { Enemy } from '../types/game';

/** ★#14「ボスのみ」: 各ステージのボス(交戦するボス・賞金首は除く)・徘徊ボス(亡霊・湖の主・宇宙飛行群)・終端(深奥の死神)。 */
const ROAMING_BOSS_TYPES = new Set<string>(['mutant-wraith', 'lake-lord', 'mutant-astro']);
export const camLensBossOf = (e: Pick<Enemy, 'type' | 'reaperChaser'>): boolean =>
  (isEngageableBoss(e.type) && !isBountyType(e.type)) || ROAMING_BOSS_TYPES.has(e.type) || isTerminalReaper(e);

let script: CamLensScriptState = newCamLensScript(CAM_FX_BASE_R);
let spring: CamLensSpring = newCamLensSpring(CAM_FX_BASE_R);
let lastReal = 0;
let lastTarget = CAM_FX_BASE_R;
let lastReason: CamLensScene | 'base' | 'demo' = 'base';
/** ① の合図: 前のフレームで溜まっていたか(離した瞬間を拾う)。 */
let techWasCharged = false;

let seenGen = -1;
const resetLocal = (): void => {
  script = newCamLensScript(CAM_FX_BASE_R);
  spring = newCamLensSpring(CAM_FX_BASE_R);
  lastReal = 0; lastTarget = CAM_FX_BASE_R; lastReason = 'base'; techWasCharged = false;
};
/**
 * 出撃の始め: 今の r=基準・速度 0・保持を空・場面の状態を全部戻す。resetGame は葉の camLensLink.resetCamLensLink を呼び
 * (gameStore から本モジュールを読むと循環する)、次の camLensTick がその回数の変化を見て台本とバネを戻す。テストはこれを直接呼ぶ。
 */
export const resetCamLens = (): void => { resetCamLensLink(); resetLocal(); seenGen = camLensResetGen(); };

/** 計器(`?projaudit=1`): 今の r・目標・理由。 */
export const camLensAudit = (): { r: number; target: number; reason: string; capped: number } =>
  ({ r: camLensR(spring), target: lastTarget, reason: lastReason, capped: spring.capped });

const isOutdoor = (s: ReturnType<typeof useGameStore.getState>): boolean => {
  const sc = projGameSceneFor({ indoor: s.indoorMode, corridor: s.corridorMode, lab: s.stageTheme === 'lab', tutorial: s.farBackdrop === 'tutorial' });
  return projCamOn(sc);
};

/** 毎フレーム1回(useGameLoop のフレームの頭)。nowReal=Date.now。 */
export const camLensTick = (nowReal: number): void => {
  if (CAM_FX_MODE === 'off') return;
  if (seenGen !== camLensResetGen()) { resetLocal(); seenGen = camLensResetGen(); }
  const dtMs = lastReal > 0 ? nowReal - lastReal : 0;
  lastReal = nowReal;
  const s = useGameStore.getState();
  let target: number, T: number, snap = false;
  if (CAM_FX_MODE === 'demo') {
    const d = camLensDemoTarget(nowReal, CAM_FX_BASE_R);
    target = isOutdoor(s) ? d.r : CAM_FX_BASE_R; T = d.T; lastReason = 'demo';
  } else {
    // ① 溜めて出すプレイヤーの技: 銃の技(gunTechRun の readyAt)と格闘の抉り打ち(gougeReadyAt)。
    const gc = getGunTechView().charge;
    const gunCharged = !!gc && !gc.dead && gc.readyAt !== undefined;
    const br = s.player.brawler;
    const gougeCharged = !!br && br.gougePressAt !== undefined && !br.gougeDead && br.gougeReadyAt !== undefined;
    const gougeFiring = !!br && br.phase === 'tech' && br.tech === 'gouge';
    const techCharged = gunCharged || gougeCharged;
    // 離した瞬間に技が出た(銃: この離しが技に使われた/抉り打ち: 技の州の最中)。
    const techFired = (techWasCharged && !techCharged && gunTechReleaseConsumed(nowReal)) || gougeFiring;
    techWasCharged = techCharged;
    // ② ボスの溜めの州(汎用 'windup'・城のボス 'g-*-windup'・ボス '*-windup')。
    let bossWindup = false;
    for (const e of s.enemies) {
      if (e.health <= 0 || e.corpseUntil !== undefined) continue;
      if (!(isBigWindupPhase(e.bossState) || isBigWindupPhase(e.aiPhase))) continue;
      if (camLensBossOf(e)) { bossWindup = true; break; }
    }
    const a = s.attention;
    const iu = s.introUntil;
    const out = camLensTarget(script, {
      outdoor: isOutdoor(s),
      techCharged, techFired, bossWindup,
      counterAt: camLensCounterAt(),
      attention: a ? { startReal: a.startReal, holdMs: a.holdMs ?? ATTENTION_HOLD_MS, cutinMs: a.cutinMs ?? 0 } : null,
      attentionInMs: ATTENTION_IN_MS,
      heliBeforeLanding: iu === -1 || (iu > 0 && nowReal < iu - PLAYER_INTRO_LAND_MS),
    }, nowReal, CAM_FX_BASE_R);
    script = out.state; target = out.r; T = out.T; snap = out.snap; lastReason = out.reason;
  }
  lastTarget = target;
  spring = snap ? { ...newCamLensSpring(target), capped: spring.capped } : stepCamLens(spring, target, T, dtMs);
  setCamLensLink(camLensR(spring), nowReal);
};
