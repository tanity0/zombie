// ★ラフィの飛び掛かりのシート(社長支給2026-09-29「ジャンプ幅は入ってないので考慮して」)。
import { describe, it, expect } from 'vitest';
import angelTickSrc from './angelBossTick.ts?raw';
import { BOSS_PHASE_SHEETS, ENEMY_FRAME_OFFSETS, ENEMY_IDLE_BODY_H, bossPhaseFor, bossPhaseFrame } from './enemySheets';

describe('ラフィの飛び掛かり', () => {
  const spec = BOSS_PHASE_SHEETS.find(s => s.name === 'rafi-leap')!;
  it('溜め・滞空・硬直の3州がこのシートを引き、州名は台本に実在する', () => {
    for (const st of ['jump-windup', 'jump-attack', 'jump-recover']) {
      expect(bossPhaseFor('rafi', st)?.spec.name, st).toBe('rafi-leap');
      expect(angelTickSrc.includes(`'${st}'`), st).toBe(true);
    }
    expect(bossPhaseFor('rafi', 'chase')).toBeNull();
    // シートの全行: 描画だけの行(drawOnly)以外は台本に実在する。描画だけの行は flank-hop-low だけ。
    for (const ph of spec.phases) {
      if (ph.drawOnly) { expect(ph.state).toBe('flank-hop-low'); continue; }
      expect(angelTickSrc.includes(`'${ph.state}'`), ph.state).toBe(true);
    }
  });
  it('コマは範囲内・待機と同じ bodyH(=1ドットの大きさが同じ)・胴のずらしは持たない(全コマ枠の中央)', () => {
    for (const ph of spec.phases) for (const f of ph.seq) { expect(f).toBeGreaterThanOrEqual(0); expect(f).toBeLessThan(spec.frames); }
    expect(spec.bodyH).toBe(ENEMY_IDLE_BODY_H.rafi);
    expect(ENEMY_FRAME_OFFSETS['rafi-leap']).toBeUndefined();
  });
  it('★浮くのは滞空の州だけ(挟み斬りの宙 flank-hop も同じ浮き)。着地(硬直の頭)で回転斬り(8)が出る', () => {
    for (const ph of spec.phases) expect(ph.lift !== undefined, ph.state).toBe(ph.state === 'jump-attack' || ph.state === 'flank-hop' || ph.state === 'flank-hop-low');
    // 2回目の跳び(描画だけの行)は低く鋭く: 浮き40〜45・コマ [4,5,6]
    const low = bossPhaseFor('rafi', 'flank-hop-low')!.phase;
    expect(low.lift).toBeGreaterThanOrEqual(40); expect(low.lift).toBeLessThanOrEqual(45);
    expect(low.seq).toEqual([4, 5, 6]);
    expect(bossPhaseFor('rafi', 'flank-hop')!.phase.lift).toBe(bossPhaseFor('rafi', 'jump-attack')!.phase.lift);
    expect(bossPhaseFor('rafi', 'flank-takeoff')?.spec.name).toBe('rafi-leap');
    expect(angelTickSrc.includes("'flank-hop'") && angelTickSrc.includes("'flank-takeoff'")).toBe(true);
    const rec = bossPhaseFor('rafi', 'jump-recover')!.phase;
    expect(bossPhaseFrame(rec, 0, 0, 90)).toBe(8);
    expect(bossPhaseFrame(rec, 0.999, 0, 90)).toBe(15);
    const air = bossPhaseFor('rafi', 'jump-attack')!.phase;
    expect(bossPhaseFrame(air, 0, 0, 90)).toBe(3);   // 跳び上がり
    const wind = bossPhaseFor('rafi', 'jump-windup')!.phase;
    expect(bossPhaseFrame(wind, 0.999, 0, 90)).toBe(2); // 屈み切ったまま踏み切りへ
  });
});

describe('ラフィの挟み斬り: 3回目の前の一拍(flank-pause)=「終わったふり」', () => {
  it('一拍の間は振り抜きの最後のコマ(12)で止まったまま(伸び縮み・浮きなし)。州名は台本に実在する', () => {
    const hit = bossPhaseFor('rafi', 'flank-pause');
    expect(hit?.spec.name).toBe('rafi-leap');
    expect(angelTickSrc.includes("'flank-pause'")).toBe(true);
    const ph = hit!.phase;
    expect(ph.seq).toEqual([12]);
    expect(ph.lift).toBeUndefined();
    // 振り抜き(着地の回転斬りの硬直 8〜15 のうち、立ち直り 13〜 の直前=振り抜きの最後)と同じコマ
    const rec = bossPhaseFor('rafi', 'jump-recover')!.phase;
    expect(rec.seq.indexOf(12)).toBe(rec.seq.indexOf(13) - 1);
    for (const p of [0, 0.25, 0.5, 0.75, 0.999]) for (const ms of [0, 300, 590]) expect(bossPhaseFrame(ph, p, ms, 90)).toBe(12);
  });
});

describe('ラフィの魔法系', () => {
  it('骨刃・ロール後の速い刃がこのシートを引く(薙ぎ払いとロールは待機のまま)。州名は台本に実在する', () => {
    for (const st of ['bone-windup', 'bone', 'bone-recover', 'quickblades-windup', 'quickblades-recover']) {
      expect(bossPhaseFor('rafi', st)?.spec.name, st).toBe('rafi-cast');
      expect(angelTickSrc.includes(`'${st}'`), st).toBe(true);
    }
    for (const st of ['sweep-windup', 'sweep', 'sweep-recover', 'backroll']) expect(bossPhaseFor('rafi', st), st).toBeNull();
  });
  it('溜めの終わりで爪を掲げ切り(3)、硬直の終わりで屈んだ姿(0)へ戻る', () => {
    const w = bossPhaseFor('rafi', 'bone-windup')!.phase;
    expect(bossPhaseFrame(w, 0.999, 0, 90)).toBe(3);
    const r = bossPhaseFor('rafi', 'bone-recover')!.phase;
    expect(bossPhaseFrame(r, 0.999, 0, 90)).toBe(0);
    const q = bossPhaseFor('rafi', 'quickblades-recover')!.phase;
    expect(bossPhaseFrame(q, 0, 0, 90)).toBe(4);
    expect(bossPhaseFrame(q, 0.999, 0, 90)).toBe(0);
  });
});
