// ①洞窟(M0)#10 の強制ランクアップ: リザルトの到達ランクの表示は2、本編の記録の値(gameStats.maxRankReached・wallMeta)は動かさない。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGameStore } from './gameStore';
import { runM0DungeonTick } from '../utils/m0FinaleTick';
import { m0DungeonInitial, m0ResultDisplayRank, M0_DUNGEON_CYCLE_MS, M0_FINALE_RANK } from '../utils/m0Finale';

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

