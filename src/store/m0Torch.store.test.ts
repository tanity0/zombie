// 訓練(M0)の逃げ道の松明(社長指示2026-11-29「弾薬を直に置かず、壊すと弾薬とスクラップが必ず落ちる松明を逃げ道に並べる」)。
import { describe, it, expect, beforeEach } from 'vitest';
import { useGameStore } from './gameStore';
import { torchRect } from '../world/torches';
import type { BreakableProp } from '../types/game';

const scriptedTorch = (id: string, footX: number, footY: number): BreakableProp => {
  const r = torchRect({ footX, footY, scale: 1 });
  return { id, x: r.x, y: r.y, width: r.width, height: r.height, footX, footY, scale: 1, health: 12, maxHealth: 12, type: 'torch', lastHit: 0, m0Scripted: true };
};

describe('M0 の台本の松明', () => {
  beforeEach(() => {
    useGameStore.getState().resetGame('assault');
    useGameStore.setState({ farBackdrop: 'tutorial', pickups: [], breakableProps: [] });
  });

  it('壊すと弾薬とスクラップが必ず落ちる(何度やっても)', () => {
    const st = useGameStore.getState();
    const gun = st.player.weapons.find(w => !w.isMelee && w.ammoType)!;
    for (let i = 0; i < 30; i++) {
      useGameStore.setState({ pickups: [] });
      useGameStore.getState().dropBreakablePropLoot(scriptedTorch(`t${i}`, 3400, 0));
      const types = useGameStore.getState().pickups.map(p => p.type);
      expect(types, `${i}回目`).toContain('strap');
      expect(types, `${i}回目`).toContain(`ammo-${gun.ammoType}`);
    }
  });

  it('区域の生成で作り直されても消えない(壊されるまで残る)', () => {
    useGameStore.setState({ breakableProps: [scriptedTorch('m0-torch-1', 3400, 0)] });
    const st = useGameStore.getState();
    st.syncBreakableProps({ x: 0, y: 0 }, st.gameBounds, 0); // 松明から遠いカメラ
    expect(useGameStore.getState().breakableProps.some(p => p.id === 'm0-torch-1')).toBe(true);
  });
});
