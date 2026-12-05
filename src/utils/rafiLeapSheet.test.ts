// ★ラフィの飛び掛かりのシート(社長支給2026-09-29「ジャンプ幅は入ってないので考慮して」)。
import { describe, it, expect } from 'vitest';
import angelTickSrc from './angelBossTick.ts?raw';
import { RAFI_BLADE_NATIVE_ANGLE, SKADI_BLADE_NATIVE_ANGLE } from './bladeArt';
import { BOSS_PHASE_SHEETS, ENEMY_FRAME_OFFSETS, ENEMY_IDLE_BODY_H, bossPhaseFor, bossPhaseFrame, bossPhaseStateOf } from './enemySheets';
import {
  rafiSlamRaise, rafiSlamSideOf, rafiSlamBladeMirror, rafiSlamWindupPose, rafiSlamAfterPose, rafiSlamStartPose, rafiSlamDustPuffs, rafiSlamCracks, rafiSlamSeed,
  rafiSlamSinkPx, rafiSlamRaiseEndMs, rafiSlamDownStartMs, rafiSlamWaveFrac, rafiSlamWaveAt, rafiSlamImpactFor, rafiSlamPuffSizeAt,
  RAFI_SLAM_SINK_PX, RAFI_SLAM_SINK_TOTAL_MS, RAFI_SLAM_SINK_DOWN_MS, RAFI_SLAM_DOWN_MS, RAFI_SLAM_HOLD_MS, RAFI_SLAM_LAND_HOLD_MS,
  RAFI_SLAM_REBOUND_MS, RAFI_SLAM_SETTLE_MS, RAFI_SLAM_SETTLE_PX, RAFI_SLAM_REARM_MS, RAFI_SLAM_LIFT_HIGH_PX, RAFI_SLAM_HEAD_FRAC,
} from './rafiFlankSlam';

describe('ラフィの飛び掛かり', () => {
  const spec = BOSS_PHASE_SHEETS.find(s => s.name === 'rafi-leap')!;
  it('溜め・滞空・硬直の3州がこのシートを引き、州名は台本に実在する', () => {
    for (const st of ['jump-windup', 'jump-attack', 'jump-recover']) {
      expect(bossPhaseFor('rafi', st)?.spec.name, st).toBe('rafi-leap');
      expect(angelTickSrc.includes(`'${st}'`), st).toBe(true);
    }
    expect(bossPhaseFor('rafi', 'chase')).toBeNull();
    // シートの全行: 描画だけの行(drawOnly)以外は台本に実在する。描画だけの行は flank-hop-low と挟み斬りの叩きつけ2行だけ。
    for (const ph of spec.phases) {
      if (ph.drawOnly) { expect(['flank-hop-low', 'flank-slam-windup', 'flank-slam-hold', 'flank-slam-down', 'flank-slam']).toContain(ph.state); continue; }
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

describe('ラフィの挟み斬り: 切り裂き=帯へ叩きつける(絵だけ)', () => {
  const st = (bossState: string, until?: number, rFlankStep = 1) => ({ type: 'rafi', bossState, bossStateUntil: until, rFlankStep });
  it('段>0の溜めは残り ms で振り上げ/止め/振り下ろしの行に切れる。叩きつけは [11,12]。普通の薙ぎ(段0)は待機のコマのまま', () => {
    for (const W of [700, 1000]) {
      const until = 10000 + W;
      const at = (elapsed: number) => bossPhaseStateOf(st('sweep-windup', until), 10000 + elapsed);
      expect(at(0)).toBe('flank-slam-windup');
      expect(at(rafiSlamRaiseEndMs(W) - 1)).toBe('flank-slam-windup');
      expect(at(rafiSlamRaiseEndMs(W) + 1)).toBe('flank-slam-hold');
      expect(at(rafiSlamDownStartMs(W) + 1)).toBe('flank-slam-down');
      expect(at(W)).toBe('flank-slam-down');
    }
    expect(bossPhaseStateOf(st('sweep-windup'))).toBe('flank-slam-windup');
    expect(bossPhaseStateOf(st('sweep', 500, 3))).toBe('flank-slam');
    expect(bossPhaseStateOf(st('sweep-windup', 500, 0), 400)).toBe('sweep-windup');
    expect(bossPhaseStateOf(st('sweep-recover', 500, 2))).toBe('sweep-recover');
    expect(bossPhaseFor('rafi', 'sweep-windup')).toBeNull();
    const w = bossPhaseFor('rafi', 'flank-slam-windup')!.phase;
    expect(bossPhaseFrame(w, 0, 0, 90)).toBe(2);       // 着地の屈み
    expect(w.seq[w.seq.length - 1]).toBe(5);           // 爪を振り上げる
    expect(bossPhaseFor('rafi', 'flank-slam-hold')!.phase.seq).toEqual([6]);  // 片腕を高く掲げ切る(刃も上がり切って止まる)
    expect(bossPhaseFor('rafi', 'flank-slam-down')!.phase.seq).toEqual([10]); // 振り下ろす爪の弧(刃が落ちている間)
    expect(bossPhaseFor('rafi', 'flank-slam')!.phase.seq).toEqual([11, 12]);  // 12=一拍と同じ振り抜きの最後
    for (const n of ['flank-slam-windup', 'flank-slam-hold', 'flank-slam-down', 'flank-slam']) expect(bossPhaseFor('rafi', n)!.phase.lift).toBeUndefined();
  });
  it('振り上げ切った刃は画面の真上±20°(帯が上向きで回転が60°未満なら60°で止めて高く掲げる)', () => {
    for (let deg = -180; deg < 180; deg += 15) {
      const a = deg * Math.PI / 180;
      const r = rafiSlamRaise(0, 0, Math.cos(a) * 310, Math.sin(a) * 310);
      expect(Math.abs(r.offset)).toBeGreaterThanOrEqual(60 * Math.PI / 180 - 1e-9);
      const abs = Math.atan2(Math.sin(a + r.offset), Math.cos(a + r.offset));
      if (r.liftPx === RAFI_SLAM_LIFT_HIGH_PX) continue;
      expect(Math.abs(abs + Math.PI / 2)).toBeLessThanOrEqual(20 * Math.PI / 180 + 1e-9);
    }
    expect(rafiSlamRaise(0, 0, 0, -310).liftPx).toBe(RAFI_SLAM_LIFT_HIGH_PX); // 真上の帯
  });
  it('刃は振り上げて止め、溜めの末尾で加速して振り下ろし、溜めの終わり(=当たる瞬間)に帯へ着く', () => {
    expect(RAFI_SLAM_HOLD_MS).toBe(70); expect(RAFI_SLAM_DOWN_MS).toBe(80);
    for (const W of [700, 1000]) for (const [tx, ty] of [[310, 0], [-310, 0], [0, 310], [0, -310], [200, -200]]) {
      const r = rafiSlamRaise(0, 0, tx, ty);
      const p0 = rafiSlamWindupPose(0, W, r), s0 = rafiSlamStartPose(r);
      expect(p0.angleOffset).toBeCloseTo(s0.angleOffset, 9); expect(p0.liftPx).toBeCloseTo(s0.liftPx, 9); expect(p0.alongPx).toBeCloseTo(s0.alongPx, 9);
      const top = rafiSlamWindupPose(rafiSlamRaiseEndMs(W), W, r);
      expect(top.angleOffset).toBeCloseTo(r.offset, 6); expect(top.liftPx).toBeCloseTo(r.liftPx, 6);
      expect(rafiSlamWindupPose(rafiSlamDownStartMs(W), W, r).angleOffset).toBeCloseTo(r.offset, 6); // 止めの間は動かない
      const land = rafiSlamWindupPose(W, W, r);
      expect(Math.abs(land.angleOffset)).toBeLessThan(1e-9); expect(land.liftPx).toBeCloseTo(0, 9);
      // 叩きつけの州の頭=着いた形のまま(跳ばない)・LAND_HOLD の間は動かない
      for (const ms of [0, RAFI_SLAM_LAND_HOLD_MS - 1]) {
        const p = rafiSlamAfterPose(ms, r);
        expect(p.angleOffset).toBe(0); expect(p.liftPx).toBeCloseTo(0, 9); expect(p.alongPx).toBeCloseTo(land.alongPx, 6);
      }
    }
    const r = rafiSlamRaise(0, 0, 310, 0);
    const at = (ms: number) => rafiSlamWindupPose(ms, 700, r).angleOffset;
    expect(Math.abs(at(700) - at(680))).toBeGreaterThan(Math.abs(at(640) - at(620))); // 加速
  });
  it('跳ね返りが収まった後に5px沈めて止まる(周期の上下なし)。一拍の終わりで溜めの頭の姿勢へ戻る', () => {
    const r = rafiSlamRaise(0, 0, 310, 0);
    const settled = RAFI_SLAM_LAND_HOLD_MS + RAFI_SLAM_REBOUND_MS;
    expect(rafiSlamAfterPose(settled, r).liftPx).toBeCloseTo(0, 9);
    expect(rafiSlamAfterPose(settled + RAFI_SLAM_SETTLE_MS, r).liftPx).toBeCloseTo(-RAFI_SLAM_SETTLE_PX, 9);
    for (const t of [settled + 200, settled + 500, settled + 900]) expect(rafiSlamAfterPose(t, r).liftPx).toBeCloseTo(-RAFI_SLAM_SETTLE_PX, 9);
    expect(rafiSlamAfterPose(800, r, RAFI_SLAM_REARM_MS + 1).liftPx).toBeCloseTo(-RAFI_SLAM_SETTLE_PX, 9);
    const end = rafiSlamAfterPose(800, r, 0), start = rafiSlamStartPose(r);
    expect(end.angleOffset).toBeCloseTo(start.angleOffset, 9); expect(end.liftPx).toBeCloseTo(start.liftPx, 9); expect(end.alongPx).toBeCloseTo(start.alongPx, 9);
    expect(rafiSlamSideOf(r)).toBe(Math.sign(start.angleOffset));
  });
  it('体の沈みは35msで12pxへ、合わせて255msで戻る', () => {
    expect(rafiSlamSinkPx(-1)).toBe(0);
    expect(rafiSlamSinkPx(RAFI_SLAM_SINK_DOWN_MS)).toBeCloseTo(RAFI_SLAM_SINK_PX, 6);
    expect(RAFI_SLAM_SINK_PX).toBe(12); expect(RAFI_SLAM_SINK_TOTAL_MS).toBe(255);
    expect(rafiSlamSinkPx(RAFI_SLAM_SINK_TOTAL_MS)).toBe(0);
  });
  it('雪煙は根元0.8・刃の頭2倍の2つだけ濃く、他は散らす。地割れと一緒に衝撃波の先端に連動。種は叩きつけの時刻でも変わる', () => {
    const seed = rafiSlamSeed('enemy-rafi-1', 2, 123456);
    const puffs = rafiSlamDustPuffs(0, 0, 310, 0, 40, seed);
    const strong = puffs.filter(p => p.strong);
    expect(strong.map(p => [p.f, p.size])).toEqual([[0, 0.8], [RAFI_SLAM_HEAD_FRAC, 2]]);
    expect(strong[0].delayMs).toBe(0);
    for (const p of puffs) {
      expect(rafiSlamWaveFrac(p.delayMs)).toBeCloseTo(p.f, 6);
      if (p.strong) continue;
      expect(p.rise).toBeGreaterThanOrEqual(0.8); expect(p.rise).toBeLessThanOrEqual(1.8);
      expect(p.drift).toBeGreaterThanOrEqual(0.3); expect(p.drift).toBeLessThanOrEqual(1.4);
      expect(p.size).toBeGreaterThanOrEqual(rafiSlamPuffSizeAt(p.f) * 0.85 - 1e-9);
      expect(p.size).toBeLessThanOrEqual(rafiSlamPuffSizeAt(p.f) * 1.15 + 1e-9);
    }
    for (let i = 1; i < puffs.length; i++) expect(puffs[i].delayMs).toBeGreaterThanOrEqual(puffs[i - 1].delayMs);
    expect(rafiSlamPuffSizeAt(0)).toBeCloseTo(0.8); expect(rafiSlamPuffSizeAt(0.7)).toBeCloseTo(1.6); expect(rafiSlamPuffSizeAt(1)).toBeCloseTo(0.9);
    expect(rafiSlamDustPuffs(0, 0, 310, 0, 40, seed)).toEqual(puffs);
    expect(rafiSlamDustPuffs(0, 0, 310, 0, 40, rafiSlamSeed('enemy-rafi-1', 2, 999999))).not.toEqual(puffs);
    const cr = rafiSlamCracks(0, 0, 310, 0, seed);
    expect(cr.length).toBeGreaterThanOrEqual(4); expect(cr.length).toBeLessThanOrEqual(5);
    expect(cr[0].size).toBe(1); expect(cr[cr.length - 1].size).toBeCloseTo(0.6, 6);
    for (let i = 1; i < cr.length; i++) expect(cr[i].delayMs).toBeGreaterThanOrEqual(cr[i - 1].delayMs);
    expect(rafiSlamWaveAt(1)).toBeCloseTo(260, 6);
  });
  it('段で重くなる(音 0.95/0.80/0.65・揺れ 6/10/16・3段目は着地音も)', () => {
    expect([1, 2, 3].map(k => rafiSlamImpactFor(k).rate)).toEqual([0.95, 0.80, 0.65]);
    expect([1, 2, 3].map(k => rafiSlamImpactFor(k).shakeMag)).toEqual([6, 10, 16]);
    expect([1, 2, 3].map(k => rafiSlamImpactFor(k).landToo)).toEqual([false, false, true]);
  });
});

describe('ラフィの骨の刃の向き(社長指示2026-12-01「左から叩く際に、骨の上下が逆」「投げる時、骨の尖ってる方を前に」)', () => {
  it('叩きつけの刃の鏡映: 右へ叩くは等倍(+1)、左へ叩くは裏返し(-1)=左右で同じ側(棘)が振り下ろしの先に来る', () => {
    expect(rafiSlamBladeMirror(rafiSlamRaise(0, 0, 300, 0))).toBe(1);
    expect(rafiSlamBladeMirror(rafiSlamRaise(0, 0, -300, 0))).toBe(-1);
    // 斜めも左右で決まる(右下・右上=+1 / 左下・左上=-1)
    expect(rafiSlamBladeMirror(rafiSlamRaise(0, 0, 300, 200))).toBe(1);
    expect(rafiSlamBladeMirror(rafiSlamRaise(0, 0, 300, -200))).toBe(1);
    expect(rafiSlamBladeMirror(rafiSlamRaise(0, 0, -300, 200))).toBe(-1);
    expect(rafiSlamBladeMirror(rafiSlamRaise(0, 0, -300, -200))).toBe(-1);
  });
  it('鏡映は振り下ろしの回る向きに従う(全方向で 符号 = -振り上げる側)=上下の帯でも振りと絵が食い違わない', () => {
    for (let deg = -180; deg < 180; deg += 5) {
      const a = deg * Math.PI / 180;
      const r = rafiSlamRaise(0, 0, Math.cos(a) * 300, Math.sin(a) * 300);
      expect(rafiSlamBladeMirror(r)).toBe(-rafiSlamSideOf(r));
    }
  });
  it('飛ぶ骨は下の細い尾(尖った先)を進む向きへ向ける=絵の中心→尾の先(下やや右)。氷の刃の値は変えない', () => {
    expect(RAFI_BLADE_NATIVE_ANGLE * 180 / Math.PI).toBeGreaterThan(75);
    expect(RAFI_BLADE_NATIVE_ANGLE * 180 / Math.PI).toBeLessThan(90);
    expect(SKADI_BLADE_NATIVE_ANGLE * 180 / Math.PI).toBeCloseTo(-62.8, 6);
  });
});
