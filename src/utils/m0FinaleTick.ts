// 訓練(M0)の終盤(#9 退場&救出 / #10 単独の終盤ダンジョン)の**配線**。store を読んで書く。
// 「いつ・どこへ進むか」の判定は純関数(utils/m0Finale.ts)。ここはその結果を store へ写すだけ。
// 描画は pixiScene が store を読むだけ(CLAUDE.md「Rendering vs. game logic」)。
import {
  useGameStore, ENEMY_ATTACK_SPEED_MULT, groundJumpAirMsRaw, pumpkinRecoverMs,
  PUMPKIN_LAND_SHAKE_MS, PUMPKIN_LAND_SHAKE_MAG, TUTORIAL_MEDIC_INDEX, TUTORIAL_SOLDIER_INDEX,
} from '../store/gameStore';
import { playSfx } from '../audio/audioManager';
import { spawnEnemyAt } from './enemyUtils';
import { groundJumpStep } from './groundJump';
import { renderedViewRect } from './spawnRefill';
import { rankLabel, WALL_RANK_NAMES_EN } from './wallProgress';
import { torchRect } from '../world/torches';
import { m0TorchNear } from './m0Tutorial';
import type { TutorialId } from '../data/tutorials';
import type { Enemy, EscortSoldier } from '../types/game';
import {
  m0CutsceneNext, m0CutsceneFade, m0CsRunK, M0_CS_LINES, M0_CS_CROUCH_MS,
  m0DungeonInitial, m0DungeonStep, m0DungeonEnemyType, m0DungeonSpawnPoint, m0SwarmLayout, m0DungeonTorchLayout,
  M0_DUNGEON_START_X, M0_DUNGEON_LEFT_X, M0_DUNGEON_RIGHT_X, M0_BOX_AHEAD_PX, M0_BOX_BACK_PX, M0_SWARM_COUNT,
  M0_REPORT_TEXT, M0_REPORT_BAND_MS, M0_DUNGEON_RADIO, M0_CS_FLARE_FLIGHT_MS, M0_FINALE_RANK,
  type M0CutsceneStage, type M0DungeonAction,
} from './m0Finale';

const isGreg = (e: EscortSoldier) => e.soldierIndex === TUTORIAL_SOLDIER_INDEX;
const isJun = (e: EscortSoldier) => e.soldierIndex === TUTORIAL_MEDIC_INDEX;

/** 今の画面の左右(world)。 */
const viewSpan = (): { left: number; right: number } => {
  const st = useGameStore.getState();
  const r = renderedViewRect(st.camera.x, st.camera.y, st.gameBounds.width, st.gameBounds.height, st.viewZoom || 1);
  return { left: r.left, right: r.right };
};

const enqueueLine = (speaker: string, text: string) =>
  useGameStore.setState(s => ({ npcDialogueQueue: [...s.npcDialogueQueue, { name: speaker, text }] }));

const patchEnemy = (id: string, patch: Partial<Enemy>) =>
  useGameStore.setState(s => ({ enemies: s.enemies.map(e => (e.id === id ? { ...e, ...patch } : e)) }));

/**
 * #9 を始める(発火したフレームで1回)。store 側の片付けだけ(hook の ref の片付けは呼び手)。
 * 台詞・壁イベントの待ち行列を空にし、前進壁を外し、カメラの構図を覚えてから暗転を始める。
 */
export const beginM0Cutscene = (gameTime: number): void => {
  const st = useGameStore.getState();
  const p = st.player;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  useGameStore.setState({
    m0Cutscene: {
      stage: 'fade-out', stageAt: gameTime, gregFallAt: null, duo: null,
      camOffX: st.camera.x - pcx, camOffY: st.camera.y - pcy, hunterId: null,
    },
    m0Fade: 'out',
    npcDialogue: null, npcDialogueQueue: [],
    wallEventQueue: [],
    m0AdvanceLimitX: null,
    m0CritDrill: false,
    hitRetaliation: null,
    // 被弾の無敵の点滅は世界が止まると明けない(時計を進める update が走らない)=場面の間ずっと点滅してしまう。ここで解く
    // (場面の間は世界ごと止まっていて何も当たらない)。
    player: { ...p, isMoving: false, invulnerable: false },
  });
};

/** 暗転の中の仕切り直し: 弾・敵を片付け、プレイヤーの右にジュン、左少し奥にグレッグ、画面左外寄りに台本のハンター。 */
const stageSet = (gameTime: number): void => {
  const st = useGameStore.getState();
  const cs = st.m0Cutscene!;
  const p = st.player;
  const pcx = p.x + p.width / 2;
  const pcy = 0; // 縦は帯の真ん中へ置き直す(帯の端に居ても4人が帯の内側に並ぶ)
  // カメラは発火した時の構図のまま、置き直したプレイヤーへ合わせる(この後はカメラを止める)。
  const camX = pcx + cs.camOffX, camY = pcy + cs.camOffY;
  const hunter = spawnEnemyAt('hunter', 0, 0, gameTime);
  const half = st.gameBounds.width / 2 / Math.min(1, st.viewZoom || 1);
  hunter.x = pcx - half - 40 - hunter.width / 2;
  hunter.y = pcy - 50 - hunter.height / 2;
  hunter.fixed = true; hunter.vx = 0; hunter.vy = 0;
  hunter.hunterAlerted = true;
  hunter.m0NoReward = true;
  hunter.gbDashReadyAt = Number.MAX_SAFE_INTEGER; hunter.gbJumpReadyAt = Number.MAX_SAFE_INTEGER; // 自律の技は出さない(念のため)
  useGameStore.setState({
    enemies: [hunter],
    projectiles: [],
    flareGunFlares: [],
    camera: { x: camX, y: camY },
    player: { ...p, y: pcy - p.height / 2, isMoving: false, lastDirection: { x: -1, y: 0 } },
    escorts: st.escorts.map(e => isJun(e)
      ? { ...e, x: pcx + 72, y: pcy + 14, face: -1, moving: false }
      : isGreg(e) ? { ...e, x: pcx - 120, y: pcy - 42, face: -1, moving: false } : e),
    m0Cutscene: { ...cs, hunterId: hunter.id },
  });
};

/** 台本の跳びを始める(溜めの頭)。狙いは体の中心(足元が target の足元に着く)。 */
const startScriptJump = (gameTime: number, hunterId: string, footX: number, footY: number): void => {
  const h = useGameStore.getState().enemies.find(e => e.id === hunterId);
  if (!h) return;
  patchEnemy(hunterId, {
    aiPhase: 'crouch', aiPhaseUntil: gameTime + M0_CS_CROUCH_MS, vx: 0, vy: 0,
    m0JumpStartAt: gameTime, m0JumpAimX: footX, m0JumpAimY: footY - h.height / 2,
  });
  playSfx('hunter-alert');
};

/** 暗転の中の片付け: ハンター・グレッグ・二人組・ジュンを消し、終盤ダンジョンの開始位置へ置き直す。 */
const stageWarp = (gameTime: number): void => {
  const st = useGameStore.getState();
  const cs = st.m0Cutscene!;
  const p = st.player;
  const pcx = M0_DUNGEON_START_X, pcy = 0;
  useGameStore.setState({
    enemies: [], projectiles: [], flareGunFlares: [], pickups: [], escorts: [],
    breakableProps: st.breakableProps.filter(b => !b.m0Scripted),
    camera: { x: pcx + cs.camOffX, y: pcy + cs.camOffY },
    player: {
      ...p, x: pcx - p.width / 2, y: pcy - p.height / 2, isMoving: false, lastDirection: { x: 1, y: 0 },
      health: p.maxHealth, // M0 では死なない(体力1で踏みとどまる)。カットシーン明けに全快
    },
    m0Cutscene: { ...cs, duo: null },
    m0LeftLimitX: M0_DUNGEON_LEFT_X,
    m0DungeonRightX: M0_DUNGEON_RIGHT_X,
    m0AdvanceLimitX: null,
  });
  void gameTime;
};

const onEnter = (stage: M0CutsceneStage, gameTime: number): void => {
  const st = useGameStore.getState();
  const cs = st.m0Cutscene!;
  const line = M0_CS_LINES[stage];
  if (line) enqueueLine(line.speaker, line.text);
  switch (stage) {
    case 'set': stageSet(gameTime); break;
    case 'greg-jump': {
      const greg = st.escorts.find(isGreg);
      if (cs.hunterId && greg) startScriptJump(gameTime, cs.hunterId, greg.x, greg.y);
      break;
    }
    case 'greg-line':
      useGameStore.setState(s => ({ m0Cutscene: s.m0Cutscene && { ...s.m0Cutscene, gregFallAt: gameTime } }));
      break;
    case 'flare-fly': {
      // 右の画面外から、プレイヤーの左奥へ(フレアの絵は既存のフレアガンの経路=pixiScene が飛翔→着弾→発光を描く)。
      const p = st.player;
      const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
      const { right } = viewSpan();
      useGameStore.setState(s => ({
        flareGunFlares: [...s.flareGunFlares, {
          id: `m0-flare-${gameTime}`,
          fromX: right + 60, fromY: pcy - 60,
          x: pcx - 250, y: pcy - 78,
          firedAt: gameTime, landAt: gameTime + M0_CS_FLARE_FLIGHT_MS,
          until: gameTime + M0_CS_FLARE_FLIGHT_MS + 60000, // 暗転まで灯しておく(片付けで消す)
        }],
      }));
      break;
    }
    case 'flare-jump': {
      const f = st.flareGunFlares.find(x => x.id.startsWith('m0-flare-'));
      if (cs.hunterId && f) startScriptJump(gameTime, cs.hunterId, f.x, f.y);
      break;
    }
    case 'mira': {
      const p = st.player;
      const { right } = viewSpan();
      useGameStore.setState(s => ({
        m0Cutscene: s.m0Cutscene && {
          ...s.m0Cutscene,
          // 少しだけ見える位置(絵の幅の半分強が画面に入る=足元の中心が右端の少し内側)。
          duo: { fromX: right + 110, toX: right - 12, y: p.y + p.height / 2 + 26, enterAt: gameTime, exitAt: null },
        },
      }));
      break;
    }
    case 'run':
      useGameStore.setState(s => ({
        m0Cutscene: s.m0Cutscene && { ...s.m0Cutscene, duo: s.m0Cutscene.duo && { ...s.m0Cutscene.duo, exitAt: gameTime } },
        escorts: s.escorts.map(e => (isJun(e) ? { ...e, face: 1, moving: true } : e)),
        player: { ...s.player, lastDirection: { x: 1, y: 0 }, isMoving: true },
      }));
      break;
    case 'warp': stageWarp(gameTime); break;
    case 'done': break;
    default: break;
  }
  const fade = m0CutsceneFade(stage);
  if (useGameStore.getState().m0Fade !== fade) useGameStore.setState({ m0Fade: fade });
};

/** #9 の1フレーム(世界は止めたまま・useGameLoop の早期 return の中から呼ぶ)。 */
export const runM0CutsceneTick = (gameTime: number, dtMs: number): void => {
  let st = useGameStore.getState();
  const cs = st.m0Cutscene;
  if (!cs) return;
  // 台本の跳び(溜め→跳び→着地→停止)。自律の AI は止めてあるので、この一歩だけが動かす。
  const hunter = cs.hunterId ? st.enemies.find(e => e.id === cs.hunterId) : undefined;
  if (hunter && (hunter.aiPhase === 'crouch' || hunter.aiPhase === 'jump' || hunter.aiPhase === 'recover')) {
    const gj = groundJumpStep(hunter, {
      gameTime,
      aimX: hunter.m0JumpAimX ?? hunter.x + hunter.width / 2,
      aimY: hunter.m0JumpAimY ?? hunter.y + hunter.height / 2,
      atkUntil: ms => gameTime + ms / ENEMY_ATTACK_SPEED_MULT,
      attackSpeedMult: ENEMY_ATTACK_SPEED_MULT,
      jumpMsRaw: groundJumpAirMsRaw('hunter'),
      recoverMsRaw: pumpkinRecoverMs('hunter'),
    });
    if (gj) {
      patchEnemy(hunter.id, gj.patch);
      if (gj.landed) {
        // 着地の揺れと音(誰にも当たらない=プレイヤーとグレッグは無敵。爆風は積まない)。
        st.triggerShake(PUMPKIN_LAND_SHAKE_MS, PUMPKIN_LAND_SHAKE_MAG);
        playSfx('jump-land');
        st.spawnBurst(gj.landed.x, gj.landed.y + hunter.height / 2, '#9b8f7a', 14);
      }
    }
  }
  st = useGameStore.getState();
  // 走り(プレイヤーとジュン)。立ち上がりは加速、暗転の間も走り続ける(慣性)。
  if (cs.stage === 'run' || cs.stage === 'fade-out-2') {
    const runStart = cs.stage === 'run' ? cs.stageAt : cs.stageAt - 1e9; // 暗転の段は最高速のまま
    const v = st.player.speed * 1.25 * m0CsRunK(gameTime - runStart) * (dtMs / 1000);
    useGameStore.setState(s => ({
      player: { ...s.player, x: s.player.x + v, isMoving: true, lastDirection: { x: 1, y: 0 } },
      escorts: s.escorts.map(e => (isJun(e) ? { ...e, x: e.x + v * 1.04, moving: true, face: 1 } : e)),
    }));
  }
  st = useGameStore.getState();
  const h2 = cs.hunterId ? st.enemies.find(e => e.id === cs.hunterId) : undefined;
  const next = m0CutsceneNext(cs.stage, gameTime - cs.stageAt, {
    lineDone: st.npcDialogue === null && st.npcDialogueQueue.length === 0,
    hunterLanded: !h2 || (h2.aiPhase !== 'crouch' && h2.aiPhase !== 'jump'),
    flareFlightMs: M0_CS_FLARE_FLIGHT_MS,
  });
  if (next === cs.stage) return;
  useGameStore.setState(s => ({ m0Cutscene: s.m0Cutscene && { ...s.m0Cutscene, stage: next, stageAt: gameTime } }));
  onEnter(next, gameTime);
  if (next === 'done') {
    useGameStore.setState({ m0Cutscene: null, m0Fade: null, m0Dungeon: m0DungeonInitial(gameTime) });
  }
};

// ---------------------------------------------------------------------------
// #10 単独の終盤ダンジョン
// ---------------------------------------------------------------------------
let dungeonSpawnSeq = 0;

const spawnDungeonEnemy = (gameTime: number, cx: number, cy: number): void => {
  const e = spawnEnemyAt(m0DungeonEnemyType(dungeonSpawnSeq++), 0, 0, gameTime);
  e.x = cx - e.width / 2;
  e.y = cy - e.height / 2;
  useGameStore.getState().addEnemy(e);
};

const applyDungeonAction = (a: M0DungeonAction, gameTime: number, showTutorial: (id: TutorialId) => void): void => {
  const st = useGameStore.getState();
  const p = st.player;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  switch (a.kind) {
    case 'radio': enqueueLine(M0_DUNGEON_RADIO.speaker, M0_DUNGEON_RADIO.text); break;
    case 'place-torches': {
      // 必ず弾薬+スクラップを落とす松明(m0Scripted=store の dropBreakablePropLoot が抽選を通さない)。
      // ここで弾薬ドロップの封印を解く(以後、敵からも弾が落ちる・整合監査2巡目)。
      const torches = m0DungeonTorchLayout(M0_DUNGEON_START_X, 0).map((t, i) => {
        const r = torchRect({ footX: t.footX, footY: t.footY, scale: 1 });
        return {
          id: `m0-torch-${gameTime}-${i}`, x: r.x, y: r.y, width: r.width, height: r.height,
          footX: t.footX, footY: t.footY, scale: 1, health: 12, maxHealth: 12, type: 'torch' as const, lastHit: 0, m0Scripted: true as const,
        };
      });
      useGameStore.setState(s => ({
        breakableProps: [...s.breakableProps, ...torches],
        m0Unlocked: { ...s.m0Unlocked, ammo: true },
      }));
      break;
    }
    case 'torch-popup': showTutorial('m0-torch'); break;
    case 'spawn':
    case 'peak': {
      const { right } = viewSpan();
      for (let k = 0; k < a.count; k++) {
        const pt = m0DungeonSpawnPoint(right, pcx, k, Math.random);
        spawnDungeonEnemy(gameTime, pt.x, pt.y);
      }
      if (a.kind === 'peak') useGameStore.setState(s => ({ hudDirector: { ...s.hudDirector, koma: 'peak' } }));
      break;
    }
    case 'rank-up':
      // M0 専用の見せ方(本編の announceRankChange は使わない=年表・初到達の記録・maxRankReached を汚さない)。
      // リザルトの到達ランクの表示も同じ段(m0ResultDisplayRank)を使う=画面と体験を一致させる。
      useGameStore.setState(s => ({ hudDirector: { ...s.hudDirector, rank: M0_FINALE_RANK } }));
      st.enqueueWallEvent('rank', `${rankLabel(M0_FINALE_RANK)} —— 到達`, WALL_RANK_NAMES_EN[M0_FINALE_RANK], '#ff6a55');
      playSfx('rank-up');
      break;
    case 'rank-popup': showTutorial('m0-rank'); break;
    case 'place-box':
      st.addPickup({ id: `m0-flare-box-${gameTime}`, x: pcx + M0_BOX_AHEAD_PX - 8, y: pcy - M0_BOX_BACK_PX - 8, type: 'weapon-crate', value: 0, m0SubWeapon: 'flare-gun' });
      useGameStore.setState(s => ({ m0DungeonRightX: null, hudDirector: { ...s.hudDirector, koma: 'relax' } }));
      break;
    case 'sub-popup': showTutorial('m0-subweapon'); break;
    case 'swarm':
      for (const pt of m0SwarmLayout(M0_SWARM_COUNT)) spawnDungeonEnemy(gameTime, pt.x, pt.y);
      break;
    case 'report': st.triggerWallBand(M0_REPORT_TEXT, 'white', M0_REPORT_BAND_MS); break;
    case 'win': useGameStore.setState({ gameWon: true }); break;
  }
};

/** #10 の1フレーム(useGameLoop の M0 の分岐から、m0Dungeon が立っている間だけ呼ぶ)。 */
export const runM0DungeonTick = (gameTime: number, dtMs: number, showTutorial: (id: TutorialId) => void): void => {
  const st = useGameStore.getState();
  const d = st.m0Dungeon;
  if (!d || st.gameWon) return;
  const p = st.player;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  const torches = st.breakableProps.filter(b => b.m0Scripted);
  const { state, actions } = m0DungeonStep(d, {
    gameTime, dtMs,
    popupOpen: st.tutorialPopup !== null,
    lineDone: st.npcDialogue === null && st.npcDialogueQueue.length === 0,
    torchNear: torches.length === 0 || m0TorchNear(pcx, pcy, torches),
    aliveEnemies: st.enemies.length,
    hasFlare: p.subWeapons.includes('flare-gun'),
    wallIdle: st.wallEventQueue.length === 0,
    playerX: pcx, playerY: pcy,
  });
  if (state !== d) useGameStore.setState({ m0Dungeon: state });
  for (const a of actions) applyDungeonAction(a, gameTime, showTutorial);
};
