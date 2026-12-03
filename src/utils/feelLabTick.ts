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
import { spawnEnemyAtWithTier } from './enemyUtils';
import { clampRectToPlayableArea } from '../world/playableArea';

interface Seen { lastHit: number; dead: boolean }
const seen = new Map<string, Seen>();
const present = new Set<string>();
let active = false;
let lastStopAt = -Infinity;
let lastSpawnAt = -Infinity;
let lastDebrisAt = -Infinity;
let lastHurtSeq = 0;

/** 実験室を抜けた時の後始末(音の経路を外し、状態を空にする)。App の「練習を抜ける」からも呼ぶ。 */
export const feelLabTeardown = (): void => {
  if (!active) return;
  active = false;
  seen.clear();
  resetFeelLabRuntime();
  setFeelLabAudio(false);
};

export const feelLabTick = (gameTime: number): void => {
  if (!isFeelLabRun()) { if (active) feelLabTeardown(); return; }
  const now = Date.now();
  if (!active) {
    active = true;
    seen.clear();
    resetFeelLabRuntime();
    lastStopAt = lastSpawnAt = lastDebrisAt = -Infinity;
    lastHurtSeq = 0;
    setFeelLabAudio(true);
  }
  const st = useGameStore.getState();
  const p = st.player;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;

  // ---- 当たりの観測 ----
  let best: { kind: FeelHitKind; x: number; y: number; dx: number; dy: number } | null = null;
  let hits = 0;
  let nearZombies = 0;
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
    seen.set(e.id, { lastHit: e.lastHit, dead });
    if (e.type === 'zombie' && !dead && Math.hypot(e.x + e.width / 2 - pcx, e.y + e.height / 2 - pcy) < FEEL_ZOMBIE_NEAR_PX) nearZombies++;
  }
  if (seen.size > present.size) for (const id of seen.keys()) if (!present.has(id)) seen.delete(id);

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
