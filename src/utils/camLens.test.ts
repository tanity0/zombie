// 画角の演出(research/TRUE_CAMERA.md §9-5 段A-5「バネ」・段B-2「台本」)の純関数のテスト。
import { describe, expect, it } from 'vitest';
import {
  camLensTarget, camLensDemoTarget, camLensR, newCamLensScript, newCamLensSpring, stepCamLens,
  CAM_LENS_SCENES, CAM_LENS_V_MAX, CAM_LENS_V_MAX_COUNTER, CAM_LENS_OMEGA_T, camLensVMaxFor, type CamLensCue, type CamLensScriptState,
} from './camLens';

const DT = 1000 / 60;

/** 止まった所から目標へ動かし、98% に着く時刻・行き過ぎ・速さの最大・上限で止めた回数を測る。 */
const run = (r0: number, r1: number, T: number, dt = DT) => {
  let s = newCamLensSpring(r0);
  const x0 = Math.log(r0), x1 = Math.log(r1), dx = x1 - x0;
  let t = 0, t98 = NaN, over = 0, vMax = 0, firstV = NaN;
  for (let k = 0; k < 600 * Math.ceil(DT / dt); k++) {
    s = stepCamLens(s, r1, T, dt); t += dt;
    if (k === 0) firstV = s.v;
    vMax = Math.max(vMax, Math.abs(s.v));
    const u = (s.x - x0) / dx;
    if (Number.isNaN(t98) && u >= 0.98) t98 = t;
    over = Math.max(over, u - 1);
  }
  return { t98, over, vMax, capped: s.capped, firstV, end: camLensR(s) };
};

describe('画角の演出 段A-5: バネ(ln r・臨界減衰)', () => {
  it('①速度 0 から動き出す(初めの速度は 0・最初のフレームは加速度×dt 以下)', () => {
    const s0 = newCamLensSpring(1.0);
    expect(s0.v).toBe(0);
    const w = CAM_LENS_OMEGA_T / 0.5;
    const r = run(1.0, 1.7, 0.5);
    expect(Math.abs(r.firstV)).toBeLessThanOrEqual(w * w * Math.log(1.7) * DT / 1000 + 1e-9);
  });
  // 台本の表の寄せ/戻し(カウンターの寄せは下で別に見る=上限が効く)。
  const cases: [string, number, number, number][] = [
    ['① 技 寄せ', 1.0, 1.5, 0.5], ['① 技 戻し', 1.5, 1.0, 0.9],
    ['② ボスの技 寄せ', 1.0, 1.7, 0.5], ['② 戻し', 1.7, 1.0, 1.0],
    ['③ カウンター 戻し', 2.2, 1.0, 0.8],
    ['④ アテンション 寄せ', 1.0, 2.2, 1.2], ['④ 戻し', 2.2, 1.0, 1.4],
    ['⑤ ヘリ 戻し', 2.2, 1.0, 1.8],
    ['⑥ 空中 戻し', 1.7, 1.0, 0.8],
  ];
  for (const [name, r0, r1, T] of cases) {
    it(`${name}: 98% が T±5%・行き過ぎ ≤0.5%・|v|≤2.5・上限に当たらない`, () => {
      const r = run(r0, r1, T);
      expect(Math.abs(r.t98 / (T * 1000) - 1)).toBeLessThanOrEqual(0.05);
      expect(r.over).toBeLessThanOrEqual(0.005);
      expect(r.vMax).toBeLessThanOrEqual(CAM_LENS_V_MAX + 1e-9);
      expect(r.capped).toBe(0);
      expect(Math.abs(r.end - r1)).toBeLessThan(1e-3);
    });
  }
  it('③ カウンターの寄せ(2.2・0.3秒): 寄せの時だけ上限を外す=98% が 0.3秒±5%・行き過ぎ ≤0.5%・上限に当たらない', () => {
    const r = run(1.0, 2.2, 0.3, 1); // 1ms 刻みで測る(60fps の1フレーム 16.7ms は 0.3 秒の 5.6% で、刻みの粗さだけで ±5% を超えるため)
    expect(Math.abs(r.t98 / 300 - 1)).toBeLessThanOrEqual(0.05);
    expect(run(1.0, 2.2, 0.3).capped).toBe(0); // 60fps でも上限に当たらない
    expect(r.over).toBeLessThanOrEqual(0.005);
    expect(r.capped).toBe(0);
    expect(r.vMax).toBeLessThanOrEqual(CAM_LENS_V_MAX_COUNTER);
    expect(r.vMax).toBeGreaterThan(CAM_LENS_V_MAX); // 2.5 を超えて寄せている
  });
  it('⑥ 空中の寄せ(1.7・0.35秒): 速さの上限 2.5/秒に当たる=98% は 0.35秒より少し遅い(0.40秒以内)・行き過ぎ ≤0.5%・|v|≤2.5', () => {
    const r = run(1.0, 1.7, CAM_LENS_SCENES.air.inT, 1);
    expect(r.t98).toBeGreaterThanOrEqual(350);
    expect(r.t98).toBeLessThanOrEqual(400);
    expect(r.over).toBeLessThanOrEqual(0.005);
    expect(r.vMax).toBeLessThanOrEqual(CAM_LENS_V_MAX + 1e-9);
    expect(Math.abs(r.end - 1.7)).toBeLessThan(1e-3);
  });
  it('他の場面・カウンターの戻しの上限は 2.5/秒のまま', () => {
    expect(camLensVMaxFor(0.3, Math.log(1.0), 2.2)).toBe(CAM_LENS_V_MAX_COUNTER);
    expect(camLensVMaxFor(0.3, Math.log(2.2), 1.0)).toBe(CAM_LENS_V_MAX); // 下げる向き
    for (const k of ['tech', 'boss-windup', 'attention', 'heli', 'air'] as const) {
      const sc = CAM_LENS_SCENES[k];
      expect(camLensVMaxFor(sc.inT, 0, sc.r)).toBe(CAM_LENS_V_MAX);
      expect(camLensVMaxFor(sc.outT, Math.log(sc.r), 1.0)).toBe(CAM_LENS_V_MAX);
    }
    expect(camLensVMaxFor(CAM_LENS_SCENES.counter.outT, Math.log(2.2), 1.0)).toBe(CAM_LENS_V_MAX);
    // 試し(demo)の尺でも 2.5 のまま=暴れた時の安全柵は残る。
    let s = newCamLensSpring(1.0);
    for (let k = 0; k < 10; k++) s = stepCamLens(s, 2.2, 0.1, DT);
    expect(Math.abs(s.v)).toBeLessThanOrEqual(CAM_LENS_V_MAX + 1e-9);
  });
  it('⑤目標を途中で変えても速度が途切れない(差 ≤ 1フレームぶんの加速度)', () => {
    let s = newCamLensSpring(1.0);
    for (let k = 0; k < 15; k++) s = stepCamLens(s, 2.2, 1.2, DT);
    const v0 = s.v;
    const s2 = stepCamLens(s, 1.0, 1.4, DT); // 目標を付け替え
    const w = CAM_LENS_OMEGA_T / 1.4;
    const aMax = w * w * Math.abs(s.x - Math.log(1.0)) + 2 * w * Math.abs(v0);
    expect(Math.abs(s2.v - v0)).toBeLessThanOrEqual(aMax * DT / 1000 + 1e-9);
  });
  it('⑥ dt=500ms を1回入れても 50ms ぶんしか進まない', () => {
    const s = newCamLensSpring(1.0);
    expect(stepCamLens(s, 2.2, 1.2, 500)).toEqual(stepCamLens(s, 2.2, 1.2, 50));
  });
});

const cue = (o: Partial<CamLensCue> = {}): CamLensCue => ({
  outdoor: true, techCharged: false, techFired: false, bossWindup: false, counterAt: -Infinity,
  attention: null, attentionInMs: 360, heliBeforeLanding: false, playerAir: false, ...o,
});
/** 台本を dt 刻みで回す(cueAt が時刻ごとの合図)。 */
const script = (cueAt: (t: number) => CamLensCue, t0: number, t1: number, dt = 10) => {
  let st: CamLensScriptState = newCamLensScript(1.0);
  const out: { t: number; r: number; T: number; reason: string; snap: boolean }[] = [];
  for (let t = t0; t <= t1; t += dt) {
    const o = camLensTarget(st, cueAt(t), t, 1.0);
    st = o.state;
    out.push({ t, r: o.r, T: o.T, reason: o.reason, snap: o.snap });
  }
  return out;
};
const at = (rows: ReturnType<typeof script>, t: number) => rows.find(r => r.t >= t)!;

describe('画角の演出 段B-2: 台本(6場面)', () => {
  it('① 技: 溜まった瞬間 1.5・寄せ 0.5 秒/溜めが生きている間+出てから 500ms/戻し 0.9 秒', () => {
    const rows = script(t => cue({ techCharged: t >= 100 && t < 800, techFired: t === 800 }), 0, 2000);
    expect(at(rows, 50).r).toBe(1.0);
    expect(at(rows, 100).r).toBe(1.5); expect(at(rows, 100).T).toBe(CAM_LENS_SCENES.tech.inT);
    expect(at(rows, 1290).r).toBe(1.5);
    expect(at(rows, 1310).r).toBe(1.0); expect(at(rows, 1310).T).toBe(CAM_LENS_SCENES.tech.outT);
  });
  it('① 溜めが消えた(撃たない)時は保たずに戻す', () => {
    const rows = script(t => cue({ techCharged: t >= 100 && t < 800 }), 0, 1000);
    expect(at(rows, 790).r).toBe(1.5);
    expect(at(rows, 800).r).toBe(1.0);
  });
  it('② ボスの技: 溜めの州の間+出てから 600ms で 1.7・次の溜めが来たら保ち続ける', () => {
    const rows = script(t => cue({ bossWindup: (t >= 100 && t < 500) || (t >= 900 && t < 1200) }), 0, 2500);
    expect(at(rows, 100).r).toBe(1.7); expect(at(rows, 100).T).toBe(0.5);
    expect(at(rows, 1000).r).toBe(1.7); // 500+600=1100 の前に次の溜め
    expect(at(rows, 1780).r).toBe(1.7); // 最後の溜めのフレーム 1190 + 600
    expect(at(rows, 1800).r).toBe(1.0); expect(at(rows, 1800).T).toBe(1.0);
  });
  it('③ カウンター: 2.2・寄せ 0.3 秒+保つ 240ms・戻し 0.8 秒', () => {
    const rows = script(() => cue({ counterAt: 1000 }), 0, 2000);
    expect(at(rows, 990).r).toBe(1.0);
    expect(at(rows, 1000).r).toBe(2.2); expect(at(rows, 1000).T).toBe(0.3);
    expect(at(rows, 1530).r).toBe(2.2);
    expect(at(rows, 1550).r).toBe(1.0); expect(at(rows, 1550).T).toBe(0.8);
  });
  for (const [name, holdMs, cutinMs] of [['カットイン付き', 950, 1100], ['素', 1900, 0], ['見届けの延長', 1900 + 1200, 0]] as const) {
    it(`④ アテンション(${name}): ホールドの始まりから hold+cutin の間 2.2・寄せ 1.2・戻し 1.4`, () => {
      const rows = script(() => cue({ attention: { startReal: 1000, holdMs, cutinMs } }), 0, 6000);
      expect(at(rows, 1350).r).toBe(1.0); // パンの間はまだ
      expect(at(rows, 1360).r).toBe(2.2); expect(at(rows, 1360).T).toBe(1.2);
      const end = 1360 + holdMs + cutinMs;
      expect(at(rows, end - 10).r).toBe(2.2);
      expect(at(rows, end).r).toBe(1.0); expect(at(rows, end).T).toBe(1.4);
    });
  }
  it('⑤ ヘリ: 最初のフレームで 2.2(移行なし=snap)・着陸の瞬間に戻し 1.8 秒', () => {
    const rows = script(t => cue({ heliBeforeLanding: t < 2600 }), 0, 4000);
    expect(rows[0].r).toBe(2.2); expect(rows[0].snap).toBe(true);
    expect(rows[1].snap).toBe(false);
    expect(at(rows, 2590).r).toBe(2.2);
    expect(at(rows, 2600).r).toBe(1.0); expect(at(rows, 2600).T).toBe(1.8);
  });
  it('⑥ 空中: 浮いている間 1.7・寄せ 0.35 秒/着地から 250ms 保つ/その後 戻し 0.8 秒', () => {
    const rows = script(t => cue({ playerAir: t >= 100 && t < 1000 }), 0, 2000);
    expect(at(rows, 90).r).toBe(1.0);
    expect(at(rows, 100).r).toBe(1.7); expect(at(rows, 100).T).toBe(CAM_LENS_SCENES.air.inT); expect(at(rows, 100).reason).toBe('air');
    expect(at(rows, 990).r).toBe(1.7);
    expect(at(rows, 1230).r).toBe(1.7); // 最後の空中のフレーム 990 + 250 の前
    expect(at(rows, 1240).r).toBe(1.0); expect(at(rows, 1240).T).toBe(CAM_LENS_SCENES.air.outT);
  });
  it('⑥ 着地して 250ms の間にまた浮いたら保ち続ける(途中で戻らない)', () => {
    const rows = script(t => cue({ playerAir: (t >= 0 && t < 500) || (t >= 650 && t < 900) }), 0, 1500);
    for (let t = 0; t < 1140; t += 10) expect(at(rows, t).r).toBe(1.7); // 500〜650 の地面(150ms)でも戻らない
    expect(at(rows, 1130).r).toBe(1.7); // 最後の空中のフレーム 890 + 250 の前
    expect(at(rows, 1140).r).toBe(1.0); expect(at(rows, 1140).T).toBe(CAM_LENS_SCENES.air.outT);
  });
  it('⑥ 重なり: 空中で③カウンター=2.2 へ上がり、③が終わると 1.7(戻しは③の 0.8 秒)・着地の後に基準へ', () => {
    const rows = script(t => cue({ playerAir: t < 2000, counterAt: 500 }), 0, 3000);
    expect(at(rows, 100).r).toBe(1.7);
    expect(at(rows, 500).r).toBe(2.2); expect(at(rows, 500).reason).toBe('counter');
    expect(at(rows, 1050).r).toBe(1.7); expect(at(rows, 1050).T).toBe(0.8); expect(at(rows, 1050).reason).toBe('air');
    expect(at(rows, 2230).r).toBe(1.7);
    expect(at(rows, 2240).r).toBe(1.0); expect(at(rows, 2240).T).toBe(CAM_LENS_SCENES.air.outT);
  });
  it('⑥ 重なり: ②ボスの溜めと同じ 1.7=取り合わない・どちらかが残る間は 1.7・両方終わると基準(長い方の戻し)', () => {
    const rows = script(t => cue({ bossWindup: t >= 0 && t < 1000, playerAir: t >= 300 && t < 1500 }), 0, 3000);
    expect(at(rows, 0).r).toBe(1.7); expect(at(rows, 0).reason).toBe('boss-windup');
    expect(at(rows, 1700).r).toBe(1.7); // ② は 1590 で終わり・⑥ が保つ(1490+250)
    expect(at(rows, 1740).r).toBe(1.0); expect(at(rows, 1740).T).toBe(CAM_LENS_SCENES.air.outT);
  });
  it('⑥ 重なり: ⑤ヘリ(2.2)の最中に空中=2.2 のまま(⑤が勝つ)', () => {
    const rows = script(t => cue({ heliBeforeLanding: t < 1000, playerAir: t >= 200 && t < 1500 }), 0, 2500);
    expect(at(rows, 500).r).toBe(2.2); expect(at(rows, 500).reason).toBe('heli');
    expect(at(rows, 1000).r).toBe(1.7); expect(at(rows, 1000).T).toBe(1.8); // ⑤が終わった=⑤の戻し
    expect(at(rows, 1740).r).toBe(1.0);
  });
  it('重なり: ②の最中に③=2.2 へ上がり、③が終わると 1.7 へ(戻しは③の 0.8 秒)', () => {
    const rows = script(t => cue({ bossWindup: t >= 0 && t < 3000, counterAt: 1000 }), 0, 2000);
    expect(at(rows, 500).r).toBe(1.7);
    expect(at(rows, 1000).r).toBe(2.2);
    expect(at(rows, 1550).r).toBe(1.7); expect(at(rows, 1550).T).toBe(0.8);
  });
  it('城のボスの紹介 → 長い接近(休眠・10秒)→ 交戦 → 最初の溜めの州', () => {
    const rows = script(t => cue({
      attention: t < 4400 ? { startReal: 0, holdMs: 950, cutinMs: 1100 } : null, // 紹介(カットイン付き)
      bossWindup: t >= 15000 && t < 15800, // 交戦(12000〜)の後の最初の溜め
    }), 0, 16000, 20);
    expect(at(rows, 400).r).toBe(2.2);
    expect(at(rows, 2420).r).toBe(1.0); // 360+950+1100 の後
    for (const t of [3000, 6000, 9000, 12000, 14000]) expect(at(rows, t).r).toBe(1.0); // 休眠・接近・交戦の始まりは基準
    expect(at(rows, 15000).r).toBe(1.7);
  });
  it('屋外以外では目標は常に基準', () => {
    const rows = script(() => cue({ outdoor: false, counterAt: 0, bossWindup: true, heliBeforeLanding: true, techCharged: true, playerAir: true }), 0, 500);
    expect(rows.every(r => r.r === 1.0)).toBe(true);
  });
  it('試し(demo): 4秒ごとに基準 ↔ 2.2', () => {
    expect(camLensDemoTarget(1000, 1.0).r).toBe(1.0);
    expect(camLensDemoTarget(5000, 1.0).r).toBe(2.2);
    expect(camLensDemoTarget(9000, 1.0).r).toBe(1.0);
  });
});
