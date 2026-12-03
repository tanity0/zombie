// FEEL_LAB — 手触り実験室の毎フレームの仕事(useGameLoop から1行で呼ぶ・実験室の外では即 return)。
//  ・敵の当たり/とどめを「観測」して(敵の lastHit / 死体化の変化を前フレームと比べる)、段つきの止め・パンチズーム・
//    先行ダック・当てた向きの揺れ・破片・連続ヒットの段を出す。既存の当たりの処理(gameStore)には手を入れない=足すだけ。
//  ・被弾の記録(store の damagePlayer が feelLabRuntime へ書く)を見て、音のこもり(ローパス)を1回鳴らす。
//  ・雑魚(ゾンビ)を近くに常に5体ほど保つ(画面の外から湧かせる・行ける帯へ寄せる=CLAUDE.md 必須)。
// 判定・ダメージ・押しの距離は1つも変えない(変えるのは feelLabRuntime の当たりの四角と被ダメージ=項目10・11だけ)。
import { useGameStore } from '../store/gameStore';
import { setFeelLabAudio, feelLabDuckBgm, feelLabHurtLowpass, playSfx } from '../audio/audioManager';
import {
  classifyFeelHit, feelHitstopMs, feelHitRank, feelWantsDuck, advanceCombo, feelZombiesToSpawn,
  FEEL_FINISH_PUNCH, FEEL_DUCK, FEEL_SHAKE, FEEL_DEBRIS_COUNT, FEEL_COMBO_PULSE, FEEL_HURT_LOWPASS,
  FEEL_COMBO_WINDOW_MS, FEEL_ZOMBIE_NEAR_PX, type FeelHitKind,
} from './feelLab';
import { feelLab, isFeelLabRun, resetFeelLabRuntime } from './feelLabRuntime';
import { spawnEnemyAtWithTier, spawnEnemyAt } from './enemyUtils';
import { brawlerEnemyClass } from './brawlerCombo';
import { stageBossHealthFor } from '../config/bossHealth';
import { feelCamCombat, isBigWindupPhase, showcaseReady, rollRestartOk } from './feelLabCamera';
import { clampRectToPlayableArea } from '../world/playableArea';

interface Seen { lastHit: number; dead: boolean; phase: string; stun: number }
const seen = new Map<string, Seen>();
const present = new Set<string>();
let active = false;
let lastStopAt = -Infinity;
let lastSpawnAt = -Infinity;
let lastDebrisAt = -Infinity;
let lastHurtSeq = 0;
let lastCineStart = -Infinity;

/** C/D の合図(傾き・ピント送り)。向き=相手が自機の右なら +1。 */
const cueRoll = (now: number, dx: number): void => {
  if (!rollRestartOk(now, feelLab.rollAt)) return;
  feelLab.rollAt = now;
  feelLab.rollSign = dx > 0 ? 1 : dx < 0 ? -1 : (feelLab.rollSign === 1 ? -1 : 1);
};
const cueFocus = (now: number, y: number): void => { feelLab.focusAt = now; feelLab.focusY = y; };

/** 実験室を抜けた時の後始末(音の経路を外し、状態を空にする)。App の「練習を抜ける」からも呼ぶ。 */
export const feelLabTeardown = (): void => {
  if (!active) return;
  active = false;
  seen.clear();
  resetFeelLabRuntime();
  setFeelLabAudio(false);
};

const st0 = () => useGameStore.getState();

export const feelLabTick = (gameTime: number): void => {
  if (!isFeelLabRun()) { if (active) feelLabTeardown(); return; }
  const now = Date.now();
  if (!active) {
    active = true;
    seen.clear();
    resetFeelLabRuntime();
    lastStopAt = lastSpawnAt = lastDebrisAt = -Infinity;
    lastHurtSeq = 0;
    lastCineStart = st0().cineEvent?.startAt ?? -Infinity;
    setFeelLabAudio(true);
  }
  const st = useGameStore.getState();
  const p = st.player;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;

  // ---- 当たりの観測 ----
  let best: { kind: FeelHitKind; x: number; y: number; dx: number; dy: number } | null = null;
  let hits = 0;
  let nearZombies = 0;
  let nearestMob = Infinity, nearestBig = Infinity;
  const punchActive = st.zoomUntil > now || st.attention !== null; // 自分の KILL/カウンターの寄り・アテンションの最中(既存の演出が勝つ)
  let showCand: { id: string; x: number; y: number; dx: number } | null = null;
  present.clear();
  for (const e of st.enemies) {
    present.add(e.id);
    const dead = e.health <= 0 || e.corpseUntil !== undefined;
    const prev = seen.get(e.id);
    if (prev) {
      const newHit = e.lastHit > prev.lastHit && (e.lastHitDmg ?? 0) > 0;
      const killed = dead && !prev.dead;
      if (newHit || killed) {
        if (newHit) hits++;
        const kind = classifyFeelHit(e.lastHitDmg ?? 0, e.maxHealth, killed);
        if (!best || feelHitRank(kind) > feelHitRank(best.kind)) {
          const ex = e.x + e.width / 2, ey = e.y + e.height / 2;
          best = { kind, x: ex, y: ey, dx: ex - pcx, dy: ey - pcy };
        }
      }
    }
    // ---- カメラワークの合図(FEEL_LAB・utils/feelLabCamera)。描画だけ(判定・AIには触らない) ----
    const cls = e.type === 'scarecrow' ? 'mob' : brawlerEnemyClass(e);
    const ecx = e.x + e.width / 2, ecy = e.y + e.height / 2;
    const phase = (e.bossState ?? '') + '|' + (e.aiPhase ?? '');
    const stun = e.bossFullStunUntil ?? 0;
    if (!dead && e.type !== 'scarecrow') {
      const d = Math.hypot(ecx - pcx, ecy - pcy);
      if (cls === 'mob') nearestMob = Math.min(nearestMob, d); else nearestBig = Math.min(nearestBig, d);
    }
    if (prev && !dead && cls !== 'mob') {
      // B: 溜めの州へ入った瞬間(汎用 'windup'・城ボス 'g-*-windup'・ボス '*-windup')。
      const enteredWindup = phase !== prev.phase
        && ((isBigWindupPhase(e.bossState) && !prev.phase.startsWith(e.bossState + '|'))
          || (isBigWindupPhase(e.aiPhase) && !prev.phase.endsWith('|' + e.aiPhase)));
      if (enteredWindup && !showCand) showCand = { id: e.id, x: ecx, y: ecy, dx: ecx - pcx };
      // C: 体勢崩し(紫の bossFullStunUntil が新しく立った)。
      if (stun > prev.stun && stun > gameTime) cueRoll(now, ecx - pcx);
    }
    // C/D: 強個体・ボス級のとどめ。
    if (prev && dead && !prev.dead && cls !== 'mob') { cueRoll(now, ecx - pcx); cueFocus(now, ecy); }
    seen.set(e.id, { lastHit: e.lastHit, dead, phase, stun });
    if (e.type === 'zombie' && !dead && Math.hypot(e.x + e.width / 2 - pcx, e.y + e.height / 2 - pcy) < FEEL_ZOMBIE_NEAR_PX) nearZombies++;
  }
  if (seen.size > present.size) for (const id of seen.keys()) if (!present.has(id)) seen.delete(id);

  // ---- カメラワーク(FEEL_LAB) ----
  feelLab.camCombat = p.health > 0 && feelCamCombat(nearestMob, nearestBig);
  if (showCand && showcaseReady(now, feelLab.showAt, punchActive)) {
    feelLab.showAt = now; feelLab.showId = showCand.id; feelLab.showX = showCand.x; feelLab.showY = showCand.y;
    cueRoll(now, showCand.dx);
    cueFocus(now, showCand.y);
  }
  if (feelLab.showId !== null) { // 見せ場の相手を毎フレーム追う(居なくなったら最後の位置のまま戻る)
    const se = st.enemies.find(e => e.id === feelLab.showId);
    if (se) { feelLab.showX = se.x + se.width / 2; feelLab.showY = se.y + se.height / 2; } else feelLab.showId = null;
  }
  // C/D: 自分の KILL/処刑/カウンターの寄り演出が始まった瞬間(カウンターのとどめもここ)。
  const ce = st.cineEvent;
  if (ce && ce.startAt !== lastCineStart) {
    lastCineStart = ce.startAt;
    if (ce.kind === 'kill' || ce.kind === 'execute' || ce.kind === 'counter') {
      cueRoll(now, ce.targetX - pcx);
      if (ce.hasTarget) cueFocus(now, ce.targetY);
    }
  }

  // ---- E. 城のボス1を呼ぶ(一時停止のボタン・1体まで) ----
  if (feelLab.bossCallReq) {
    feelLab.bossCallReq = false;
    if (p.health > 0 && !st.enemies.some(e => e.type === 'giantbat' && e.health > 0 && e.corpseUntil === undefined)) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const BW = 60, BH = 60; // ENEMY_STATS.giantbat と同じ(置き場所の計算だけ・行ける帯へ寄せる)
      const placed = clampRectToPlayableArea(pcx + side * 360 - BW / 2, pcy - 40 - BH / 2, BW, BH, {
        farBackdrop: st.farBackdrop, labTheme: st.stageTheme === 'lab', corridorMode: st.corridorMode,
        m0AdvanceLimitX: st.m0AdvanceLimitX, m0LeftLimitX: st.m0LeftLimitX, corridorRunInActive: st.corridorRunInActive,
      });
      const boss = spawnEnemyAt('giantbat', placed.x, placed.y, gameTime);
      boss.health = boss.maxHealth = stageBossHealthFor('stage-1'); // 城のボス1の台帳HP(係数なし=練習と同じ)
      boss.homeX = boss.x; boss.homeY = boss.y;
      boss.vx = 0; boss.vy = 0;
      st.addEnemy(boss);
      // 出た場所の合図(派手側=判定なし)。城ボスの出現と同じ色。
      st.spawnFlash('rgba(127,29,29,0.28)', 420);
      st.spawnRing(boss.x + boss.width / 2, boss.y + boss.height / 2, 18, 170, 'rgba(239,68,68,0.9)', 7, 720);
      st.spawnBurst(boss.x + boss.width / 2, boss.y + boss.height, '#7f1d1d', 28);
    }
  }

  if (best) {
    const stopMs = feelHitstopMs(best.kind, now, lastStopAt);
    if (stopMs > 0) { st.triggerHitstop(stopMs); lastStopAt = now; }
    if (best.kind === 'finisher') st.triggerZoom(FEEL_FINISH_PUNCH.mag, FEEL_FINISH_PUNCH.ms, FEEL_FINISH_PUNCH.holdMs, best.x, best.y);
    if (feelWantsDuck(best.kind)) feelLabDuckBgm(FEEL_DUCK.depth, FEEL_DUCK.attackMs, FEEL_DUCK.holdMs, FEEL_DUCK.releaseMs);
    const sh = FEEL_SHAKE[best.kind];
    st.triggerShake(sh.ms, sh.mag, best.dx, best.dy);
    if (now - lastDebrisAt >= 40) {
      lastDebrisAt = now;
      // 破片: 当てた向きへ飛ぶ土色の粒+白い火花(派手側=判定を持たない絵)。
      st.spawnBurst(best.x, best.y, '#8a7a5c', FEEL_DEBRIS_COUNT[best.kind], best.dx, best.dy);
      st.spawnBurst(best.x, best.y, '#f5f5f4', Math.ceil(FEEL_DEBRIS_COUNT[best.kind] / 2), best.dx, best.dy);
    }
  }

  // ---- 連続ヒット ----
  if (hits > 0) {
    const r = advanceCombo(feelLab.combo, hits, now);
    feelLab.combo = r.state;
    if (r.tierUp > 0) {
      feelLab.comboTier = r.tierUp;
      feelLab.comboTierAt = now;
      const pulse = FEEL_COMBO_PULSE[r.tierUp - 1];
      st.spawnFlash(pulse.color, pulse.ms);
      playSfx('dance-kick-just', 0.8, undefined, 1 + 0.12 * r.tierUp);
    }
  } else if (feelLab.combo.count > 0 && now - feelLab.combo.lastAt > FEEL_COMBO_WINDOW_MS) {
    feelLab.combo = { count: 0, lastAt: feelLab.combo.lastAt };
    feelLab.comboTier = 0;
  }

  // ---- 被弾のこもり ----
  if (feelLab.hurtSeq !== lastHurtSeq) {
    lastHurtSeq = feelLab.hurtSeq;
    feelLabHurtLowpass(FEEL_HURT_LOWPASS.hz, FEEL_HURT_LOWPASS.holdMs, FEEL_HURT_LOWPASS.releaseMs, FEEL_HURT_LOWPASS.openHz);
  }

  // ---- 雑魚の流れ(画面の外から1体ずつ) ----
  if (p.health > 0 && feelZombiesToSpawn(nearZombies, now, lastSpawnAt) > 0) {
    lastSpawnAt = now;
    const zoom = Math.max(0.05, st.viewZoom || 1);
    const halfDiag = Math.hypot(st.gameBounds.width, st.gameBounds.height) / 2 / zoom;
    const ang = Math.random() * Math.PI * 2;
    const dist = halfDiag + 80;
    const W = 36, H = 36; // ENEMY_STATS.zombie と同じ(置き場所の計算だけ)
    const placed = clampRectToPlayableArea(pcx + Math.cos(ang) * dist - W / 2, pcy + Math.sin(ang) * dist - H / 2, W, H, {
      farBackdrop: st.farBackdrop, labTheme: st.stageTheme === 'lab', corridorMode: st.corridorMode,
      m0AdvanceLimitX: st.m0AdvanceLimitX, m0LeftLimitX: st.m0LeftLimitX, corridorRunInActive: st.corridorRunInActive,
    });
    st.addEnemy(spawnEnemyAtWithTier('zombie', placed.x, placed.y, gameTime, 'none'));
  }
};
