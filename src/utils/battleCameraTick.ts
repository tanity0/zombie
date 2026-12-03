// 戦闘カメラの合図(A 漂い/B 見せ場/D ピント送り・値と式は utils/battleCamera)。useGameLoop から1行で毎フレーム呼ぶ。
// 敵の州・死体化・自分の寄り演目(cineEvent)の変化を「観測」するだけ=store には何も書かない(判定・AI・湧きは不変)。
// 読み手は pixi/battleCamRig(描画の後掛け)。時刻は Date.now(描画の時計と同じ)。
// 手触り実験室でも同じものが動く(実験室だけの C 傾きは utils/feelLabTick が showAt の変化を見て合わせる)。
import { useGameStore } from '../store/gameStore';
import { brawlerEnemyClass } from './brawlerCombo';
import { isExStageRun } from './exStage';
import { isDpsSimRun } from './dpsSimFlag';
import { battleCamCombat, battleCamExcluded, enteredBigWindup, introActiveAt, showcaseReady } from './battleCamera';

export interface BattleCamState {
  /** A. 戦闘中か(漂いの振れを 0⇄1 へ寄せる)。出さない場面では false。 */
  combat: boolean;
  /** 出さない場面か(battleCamExcluded)。 */
  excluded: boolean;
  /** B. 見せ場: 始めた時刻・相手(id と、毎フレーム更新する世界座標)・相手の向き(自機→相手の横の差)。 */
  showAt: number; showId: string | null; showX: number; showY: number; showDx: number;
  /** D. ピント送り: 始めた時刻・送り先(世界Y)。 */
  focusAt: number; focusY: number;
}

const fresh = (): BattleCamState => ({
  combat: false, excluded: false,
  showAt: -Infinity, showId: null, showX: 0, showY: 0, showDx: 0,
  focusAt: -Infinity, focusY: 0,
});
export const battleCam: BattleCamState = fresh();

interface Seen { dead: boolean; phase: string }
const seen = new Map<string, Seen>();
const present = new Set<string>();
let lastCineStart = -Infinity;
let lastGameTime = -Infinity;

export const resetBattleCamera = (): void => {
  Object.assign(battleCam, fresh());
  seen.clear();
  lastCineStart = useGameStore.getState().cineEvent?.startAt ?? -Infinity;
};

const cueFocus = (now: number, y: number): void => { battleCam.focusAt = now; battleCam.focusY = y; };

export const battleCameraTick = (gameTime: number): void => {
  if (gameTime < lastGameTime) resetBattleCamera(); // 新しい出撃(敵の id が使い回されても前のランの州と比べない)
  lastGameTime = gameTime;
  const now = Date.now();
  const st = useGameStore.getState();
  const p = st.player;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  const excluded = battleCamExcluded({
    farBackdrop: st.farBackdrop, corridorMode: st.corridorMode, exStage: isExStageRun(), stageTheme: st.stageTheme,
    rhythmActive: st.rhythm.active, dpsSim: isDpsSimRun(), introActive: introActiveAt(st.introUntil, now),
  });
  battleCam.excluded = excluded;
  const punchActive = st.zoomUntil > now || st.attention !== null; // 自分の KILL/カウンターの寄り・アテンションの最中(既存の演出が勝つ)
  let nearestMob = Infinity, nearestBig = Infinity;
  let showCand: { id: string; x: number; y: number; dx: number } | null = null;
  present.clear();
  for (const e of st.enemies) {
    present.add(e.id);
    const dead = e.health <= 0 || e.corpseUntil !== undefined;
    const prev = seen.get(e.id);
    const cls = e.type === 'scarecrow' ? 'mob' : brawlerEnemyClass(e);
    const ecx = e.x + e.width / 2, ecy = e.y + e.height / 2;
    const phase = (e.bossState ?? '') + '|' + (e.aiPhase ?? '');
    if (!dead && e.type !== 'scarecrow') {
      const d = Math.hypot(ecx - pcx, ecy - pcy);
      if (cls === 'mob') nearestMob = Math.min(nearestMob, d); else nearestBig = Math.min(nearestBig, d);
    }
    if (!excluded && prev && cls !== 'mob') {
      // B: 溜めの州へ入った瞬間(汎用 'windup'・城ボス 'g-*-windup'・ボス '*-windup')。
      if (!dead && !showCand && enteredBigWindup(prev.phase, e.bossState, e.aiPhase)) showCand = { id: e.id, x: ecx, y: ecy, dx: ecx - pcx };
      // D: 強個体・ボス級のとどめ。
      if (dead && !prev.dead) cueFocus(now, ecy);
    }
    seen.set(e.id, { dead, phase });
  }
  if (seen.size > present.size) for (const id of seen.keys()) if (!present.has(id)) seen.delete(id);

  battleCam.combat = !excluded && p.health > 0 && battleCamCombat(nearestMob, nearestBig);
  if (showCand && showcaseReady(now, battleCam.showAt, punchActive)) {
    battleCam.showAt = now; battleCam.showId = showCand.id; battleCam.showX = showCand.x; battleCam.showY = showCand.y; battleCam.showDx = showCand.dx;
    cueFocus(now, showCand.y);
  }
  if (battleCam.showId !== null) { // 見せ場の相手を毎フレーム追う(居なくなったら最後の位置のまま戻る)
    const se = st.enemies.find(e => e.id === battleCam.showId);
    if (se) { battleCam.showX = se.x + se.width / 2; battleCam.showY = se.y + se.height / 2; } else battleCam.showId = null;
  }
  // D: 自分の KILL/処刑/カウンターの寄り演出が始まった瞬間(カウンターのとどめもここ)。
  const ce = st.cineEvent;
  if (ce && ce.startAt !== lastCineStart) {
    lastCineStart = ce.startAt;
    if (!excluded && (ce.kind === 'kill' || ce.kind === 'execute' || ce.kind === 'counter') && ce.hasTarget) cueFocus(now, ce.targetY);
  }
};
