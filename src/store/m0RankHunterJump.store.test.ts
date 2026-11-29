// ①洞窟(M0)#10 の強制ランクアップ: リザルトの到達ランクの表示は2、本編の記録の値(gameStats.maxRankReached・wallMeta)は動かさない。
// ②ハンターの自律の跳び: 溜めに入ったフレームで、予告の材料(溜めの長さ・狙い)が store に揃っている=予告は溜めの頭から出る。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGameStore, groundJumpAirMsRaw, ENEMY_ATTACK_SPEED_MULT } from './gameStore';
import type { Enemy } from '../types/game';
import { runM0DungeonTick } from '../utils/m0FinaleTick';
import { m0DungeonInitial, m0ResultDisplayRank, M0_DUNGEON_CYCLE_MS, M0_FINALE_RANK } from '../utils/m0Finale';
import { groundJumpTelegraphProgress } from '../utils/groundJump';
import { spawnEnemyAt } from '../utils/enemyUtils';

vi.mock('../audio/audioManager', async (orig) => ({ ...(await orig<object>()), playSfx: () => {} }));

let now = 9_000_000;
beforeEach(() => {
  now = 9_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  useGameStore.getState().resetGame('warrior');
  useGameStore.setState(st => ({ breakableProps: [], player: { ...st.player, health: 99999, maxHealth: 99999 } }));
});
afterEach(() => { vi.restoreAllMocks(); });

describe('洞窟(M0)の勝利画面の到達ランク', () => {
  it('#10 の30秒の強制ランクアップ: HUD は2・本編の記録の値は1のまま・勝利画面の表示は2', () => {
    const gt = useGameStore.getState().gameTime;
    const metaBefore = JSON.stringify(useGameStore.getState().wallMeta);
    useGameStore.setState({
      m0Dungeon: { ...m0DungeonInitial(gt), phase: 'cycle', cycleMs: M0_DUNGEON_CYCLE_MS - 1, peakFired: true },
    });
    runM0DungeonTick(gt + 16, 16, () => {});
    const st = useGameStore.getState();
    expect(st.hudDirector.rank).toBe(M0_FINALE_RANK);
    expect(st.gameStats.maxRankReached).toBe(1); // 記録の値(到達譜の記録・年表・自己最高の出どころ)は汚さない
    expect(JSON.stringify(st.wallMeta)).toBe(metaBefore);
    expect(m0ResultDisplayRank('stage-tutorial', true, st.gameStats.maxRankReached)).toBe(2);
  });
  it('表示を2にするのは洞窟の勝利だけ(本編・洞窟の勝利以外は生の値のまま・上を下げない)', () => {
    expect(m0ResultDisplayRank('stage-1', true, 1)).toBe(1);
    expect(m0ResultDisplayRank('stage-tutorial', false, 1)).toBe(1);
    expect(m0ResultDisplayRank('stage-tutorial', true, 3)).toBe(3);
  });
});

describe('ハンターの自律の跳びの予告', () => {
  it('溜めに入ったフレームで溜めの長さ・狙いが書かれ、進みは0。着地の時刻で1', () => {
    const p = useGameStore.getState().player;
    const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
    const gt0 = useGameStore.getState().gameTime;
    const h = spawnEnemyAt('hunter', 0, 0, gt0);
    h.x = pcx + 200 - h.width / 2; h.y = pcy - h.height / 2;
    h.hunterAlerted = true; h.dormant = false;
    h.gbDashReadyAt = gt0 + 1e9; h.gbJumpReadyAt = gt0 - 1; // 跳びだけが出せる
    useGameStore.setState({ enemies: [h] });
    vi.spyOn(Math, 'random').mockReturnValue(0.99); // ためらいの抽選は外れ側
    const DT = 10;
    const tick = () => {
      now += DT;
      useGameStore.getState().setGameTime(useGameStore.getState().gameTime + DT);
      useGameStore.getState().updateEnemies(DT / 1000);
      return useGameStore.getState().enemies.find(x => x.id === h.id);
    };
    let crouch: Enemy | undefined;
    let crouchAt = 0;
    for (let i = 0; i < 300 && !crouch; i++) {
      const e = tick();
      if (e?.aiPhase === 'crouch') { crouch = e; crouchAt = useGameStore.getState().gameTime; }
    }
    expect(crouch).toBeDefined();
    const c = crouch!;
    expect(c.gjCrouchMs).toBeGreaterThan(0);
    expect(c.gjAimX).toBeDefined();
    expect(c.gjAimY).toBeDefined();
    const airMs = groundJumpAirMsRaw('hunter') / ENEMY_ATTACK_SPEED_MULT;
    expect(groundJumpTelegraphProgress(c, crouchAt, airMs)).toBeCloseTo(0, 6);
    // 溜め→跳び→着地まで回す。進みは単調に増え、着地の時刻(跳びの aiPhaseUntil)で1。跳びの着地点=溜めの最後に書かれた狙い。
    let lastProg = 0;
    let lastCrouch: Enemy = c;
    let jumpE: Enemy | undefined;
    for (let i = 0; i < 600 && !jumpE; i++) {
      const e = tick()!;
      const pr = groundJumpTelegraphProgress(e, useGameStore.getState().gameTime, airMs);
      if (pr !== null) { expect(pr).toBeGreaterThanOrEqual(lastProg - 1e-9); lastProg = pr; }
      if (e.aiPhase === 'crouch') lastCrouch = e;
      if (e.aiPhase === 'jump') jumpE = e;
    }
    expect(jumpE).toBeDefined();
    const j = jumpE!;
    expect(groundJumpTelegraphProgress(j, j.aiPhaseUntil!, airMs)).toBe(1);
    expect(groundJumpTelegraphProgress(j, j.aiPhaseUntil! - 1, airMs)!).toBeLessThan(1);
    // 溜めの最後のフレームの予告の中心と、跳びの着地点(体の中心)は、プレイヤーが動いていないので一致する
    expect(j.aiTargetX! + j.width / 2).toBeCloseTo(lastCrouch.gjAimX!, 3);
    expect(j.aiTargetY! + j.height / 2).toBeCloseTo(lastCrouch.gjAimY!, 3);
  });
});
