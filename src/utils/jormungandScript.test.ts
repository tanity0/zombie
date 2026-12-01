import { describe, it, expect } from 'vitest';
import {
  jormungandMoveEligible, jormungandMoveWeight, pickJormungandMove, pickJormungandCombo,
  jormRadialSpinAngle, jormungandPhaseForHealth, JORM_MOVE_WEIGHTS, type JormungandMove,
} from './jormungandScript';
import { BOSS_RANGE } from './bossScript';

const ALL_MOVES: JormungandMove[] = ['radial', 'burst', 'dash', 'coil'];
// 既存4技の役割テストは「弾幕の導入がCD中」の場面で見る(弾幕は下の専用テストで見る)。
const allReady = (): Record<JormungandMove, boolean> => ({
  radial: true, burst: true, dash: true, coil: true, slam2: false, slam3: false, wave: false, rain: false, slam1: false, freeze: false, burrow: false,
});
const BAND_SAMPLES = [60, 200, 450, 900]; // 密着/近/中/遠

describe('jormungandPhaseForHealth — 2相(60%)', () => {
  it('phase1 above 60%', () => {
    expect(jormungandPhaseForHealth(1)).toBe(1);
    expect(jormungandPhaseForHealth(0.61)).toBe(1);
  });
  it('phase2 at or below 60%', () => {
    expect(jormungandPhaseForHealth(0.6)).toBe(2);
    expect(jormungandPhaseForHealth(0)).toBe(2);
  });
});

// ==== v0.25.2609: 死に技の再発防止 ==========================================================
// 旧実装は「密着帯 coil 100%・coilがCD(7秒)中は候補ゼロ=無行動」だった。
describe('JORM_MOVE_WEIGHTS — 死に技を作らない不変条件', () => {
  it('どのゾーンにも生きている技が3本以上ある', () => {
    for (const d of BAND_SAMPLES) {
      const live = ALL_MOVES.filter(m => jormungandMoveEligible(m, d));
      expect(live.length, `distance=${d} の生存技=${live.join(',')}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('すべての技が最低1つのゾーンで重み>0', () => {
    for (const m of ALL_MOVES) expect(Math.max(...Object.values(JORM_MOVE_WEIGHTS[m])), m).toBeGreaterThan(0);
  });

  it('遠ゾーンに上限が無い(旧FAR_MAX=1000の頭打ちを撤廃)', () => {
    expect(ALL_MOVES.some(m => jormungandMoveEligible(m, 5000))).toBe(true);
  });

  it('重みは非負', () => {
    for (const m of ALL_MOVES) for (const w of Object.values(JORM_MOVE_WEIGHTS[m])) expect(w).toBeGreaterThanOrEqual(0);
  });
});

describe('jormungandMoveWeight — 役割の維持', () => {
  it('coil は密着が最重(近接帯のハメを塞ぐ担い手・§6.28-7)', () => {
    expect(Math.max(...ALL_MOVES.map(m => jormungandMoveWeight(m, 60)))).toBe(jormungandMoveWeight('coil', 60));
  });
  it('dash は遠が最重・密着では出ない(追いつき技)', () => {
    expect(jormungandMoveWeight('dash', BOSS_RANGE.MELEE_MAX)).toBe(0);
    expect(Math.max(...ALL_MOVES.map(m => jormungandMoveWeight(m, 900)))).toBe(jormungandMoveWeight('dash', 900));
  });
  it('radial(螺旋)は全ゾーンで出る=蛇の主砲', () => {
    for (const d of BAND_SAMPLES) expect(jormungandMoveWeight('radial', d)).toBeGreaterThan(0);
  });
  it('【設計裁定・§6.28-7 #4】coilはPhase1から使える(帯はフェーズ非依存)', () => {
    expect(jormungandMoveEligible('coil', 100, 1)).toBe(true);
    expect(jormungandMoveEligible('coil', 100, 2)).toBe(true);
  });
});

describe('pickJormungandMove', () => {
  it('coilがCD中でも密着で他の技が出る(無行動バグの再発防止)', () => {
    const ready = allReady(); ready.coil = false;
    for (let i = 0; i < 50; i++) expect(pickJormungandMove(60, 1, ready)).not.toBeNull();
  });

  it('CD明けの技が1つも無ければnull', () => {
    const ready: Record<JormungandMove, boolean> = { radial: false, burst: false, dash: false, coil: false, slam2: false, slam3: false, wave: false, rain: false, slam1: false, freeze: false, burrow: false };
    expect(pickJormungandMove(60, 1, ready)).toBeNull();
  });

  it('密着帯で3技すべてが顔を出す(dashは追いつき技なので密着では出ない=設計どおり)', () => {
    const seen = new Set<JormungandMove>();
    for (let i = 0; i < 600; i++) {
      const m = pickJormungandMove(60, 1, allReady());
      if (m) seen.add(m);
    }
    expect([...seen].sort()).toEqual(['burst', 'coil', 'radial']);
  });

  it('フェーズで抽選結果の分布が変わらない(差が出るのは連携だけ=§6.28-7)', () => {
    const seq = [0.1, 0.35, 0.6, 0.85];
    for (const r of seq) {
      for (const d of BAND_SAMPLES) {
        expect(pickJormungandMove(d, 2, allReady(), () => r)).toBe(pickJormungandMove(d, 1, allReady(), () => r));
      }
    }
  });
});

describe('pickJormungandCombo — Phase2の最大4段連携', () => {
  it('phase1では連携しない', () => {
    expect(pickJormungandCombo('dash', 1, 100, () => 0)).toBeNull();
  });

  it('dash→coil→burst→radialだけを許す', () => {
    expect(pickJormungandCombo('radial', 2, 400, () => 0)).toBeNull();
    expect(pickJormungandCombo('coil', 2, 100, () => 0)).toBe('burst');
  });

  it('追撃技のゾーン重みが0ならnull', () => {
    expect(pickJormungandCombo('dash', 2, 900, () => 0)).toBeNull(); // coilは中/遠で重み0
  });

  it('60%未満で発火・以上でnull', () => {
    expect(pickJormungandCombo('dash', 2, 100, () => 0.59)).toBe('coil');
    expect(pickJormungandCombo('dash', 2, 100, () => 0.61)).toBeNull();
  });
});

describe('jormRadialSpinAngle — §6.28-7「螺旋の回転方向を常に時計回りで固定」(不変条件)', () => {
  it('正の定数を渡した時は単調増加(時計回り)', () => {
    expect(jormRadialSpinAngle(0, Math.PI / 16)).toBe(0);
    expect(jormRadialSpinAngle(3, Math.PI / 16)).toBeCloseTo(3 * (Math.PI / 16));
  });

  it('定数の符号が誤って負になっていても、実際の回転方向は反転しない(構造的に固定)', () => {
    const withNegativeConst = jormRadialSpinAngle(5, -Math.PI / 16);
    expect(withNegativeConst).toBeGreaterThan(0);
    expect(withNegativeConst).toBeCloseTo(5 * (Math.PI / 16));
  });
});

// ==== 弾幕技(research/JORM_DANMAKU.md) =====================================================
describe('弾幕技の抽選', () => {
  const ready = (): Record<JormungandMove, boolean> => ({
    radial: true, burst: true, dash: true, coil: true, slam2: true, slam3: true, wave: true, rain: true, slam1: true, freeze: true, burrow: false,
  });
  it('弾幕(wave/rain)は単独では抽選されない=台本の2手目としてだけ出る', () => {
    for (const d of [...BAND_SAMPLES, 5000]) {
      expect(jormungandMoveWeight('wave', d)).toBe(0);
      expect(jormungandMoveWeight('rain', d)).toBe(0);
    }
    for (let i = 0; i < 2000; i++) {
      const m = pickJormungandMove(BAND_SAMPLES[i % 4], 1, ready());
      expect(m === 'wave' || m === 'rain' || m === 'freeze').toBe(false);
    }
  });
  it('導入(slam2/slam3)は全帯・Phase1から出る', () => {
    for (const d of BAND_SAMPLES) {
      expect(jormungandMoveEligible('slam2', d, 1)).toBe(true);
      expect(jormungandMoveEligible('slam3', d, 1)).toBe(true);
    }
  });
  it('導入がCD中なら出ない', () => {
    const r = ready(); r.slam2 = false; r.slam3 = false;
    for (let i = 0; i < 500; i++) {
      const m = pickJormungandMove(450, 1, r);
      expect(m === 'slam2' || m === 'slam3').toBe(false);
    }
  });
});
describe('弾幕技の台本(導入の段数が予兆)', () => {
  it('slam2→wave / slam3→rain の2手で固定(フェーズで切れない)', async () => {
    const { planBossChoreography } = await import('./bossChoreography');
    for (const ph of [1, 2]) {
      expect(planBossChoreography('jormungand', 'slam2', ph)).toEqual(['slam2', 'wave']);
      expect(planBossChoreography('jormungand', 'slam3', ph)).toEqual(['slam3', 'rain']);
    }
  });
});

describe('弾幕C「凍てつく牙」(§10)', () => {
  it('slam1→freeze の2手・freeze は単独で抽選されない', async () => {
    const { planBossChoreography } = await import('./bossChoreography');
    expect(planBossChoreography('jormungand', 'slam1', 2)).toEqual(['slam1', 'freeze']);
    for (const d of [60, 200, 450, 900]) expect(jormungandMoveWeight('freeze', d)).toBe(0);
  });
  it('slam1 は ready が閉じていれば出ない(HP60%以下だけ開く=呼び出し側)', () => {
    const r: Record<JormungandMove, boolean> = { radial: true, burst: true, dash: true, coil: true, slam2: false, slam3: false, wave: false, rain: false, slam1: false, freeze: false, burrow: false };
    for (let i = 0; i < 500; i++) expect(pickJormungandMove(450, 2, r)).not.toBe('slam1');
  });
});

// ==== 台本「潜行」(utils/jormBurrow.ts・社長指示2026-11-30) ==================================
describe('台本「潜行」— 潜る→地中→裏に出る→叩きつけ3連', () => {
  it('台本の並び: sink → under → rise → 叩きつけの溜め(3連)', async () => {
    const { JORM_BURROW_SEQUENCE, jormBurrowNextState, JORM_BURROW_SLAM_COUNT } = await import('./jormBurrow');
    expect(JORM_BURROW_SEQUENCE).toEqual(['jburrow-sink', 'jburrow-under', 'jburrow-rise', 'jslam-windup']);
    expect(jormBurrowNextState('jburrow-sink')).toBe('jburrow-under');
    expect(jormBurrowNextState('jburrow-under')).toBe('jburrow-rise');
    expect(jormBurrowNextState('jburrow-rise')).toBe('jslam-windup');
    expect(jormBurrowNextState('jslam-windup')).toBeNull(); // 叩きつけから先は既存の流れ
    expect(JORM_BURROW_SLAM_COUNT).toBe(3);
  });
  it('単独の台本(弾幕へ続かない)', async () => {
    const { planBossChoreography } = await import('./bossChoreography');
    for (const ph of [1, 2]) expect(planBossChoreography('jormungand', 'burrow', ph)).toEqual(['burrow']);
  });
  it('体力50%以上では出ない・50%未満で出る', async () => {
    const { jormBurrowUnlocked } = await import('./jormBurrow');
    expect(jormBurrowUnlocked(1)).toBe(false);
    expect(jormBurrowUnlocked(0.5)).toBe(false);
    expect(jormBurrowUnlocked(0.4999)).toBe(true);
    expect(jormBurrowUnlocked(0.1)).toBe(true);
    // ready は呼び出し側が「jormBurrowUnlocked && CD明け」で開く=50%では閉じたまま抽選に乗らない。
    const closed: Record<JormungandMove, boolean> = {
      radial: true, burst: true, dash: true, coil: true, slam2: true, slam3: true, wave: false, rain: false, slam1: true, freeze: false,
      burrow: jormBurrowUnlocked(0.5),
    };
    for (let i = 0; i < 2000; i++) expect(pickJormungandMove(BAND_SAMPLES[i % 4], 2, closed)).not.toBe('burrow');
  });
  it('開いていれば全帯で出る・中/遠でやや高め', () => {
    const open: Record<JormungandMove, boolean> = {
      radial: false, burst: false, dash: false, coil: false, slam2: false, slam3: false, wave: false, rain: false, slam1: false, freeze: false, burrow: true,
    };
    for (const d of BAND_SAMPLES) expect(pickJormungandMove(d, 2, open)).toBe('burrow');
    expect(jormungandMoveWeight('burrow', 450)).toBeGreaterThan(jormungandMoveWeight('burrow', 60));
    expect(jormungandMoveWeight('burrow', 900)).toBeGreaterThan(jormungandMoveWeight('burrow', 200));
  });
  it('CD は10秒・州の長さは 潜る0.75秒/地中0.8秒/出現0.3秒', async () => {
    const B = await import('./jormBurrow');
    expect(B.JORM_BURROW_CD_MS).toBe(10000);
    expect([B.JORM_BURROW_SINK_MS, B.JORM_BURROW_UNDER_MS, B.JORM_BURROW_RISE_MS]).toEqual([750, 800, 300]);
    // 台本全体(潜る+地中+出現)=1.85秒。この後に叩きつけ3連の溜めが続く。
    expect(B.JORM_BURROW_SINK_MS + B.JORM_BURROW_UNDER_MS + B.JORM_BURROW_RISE_MS).toBe(1850);
  });
});
