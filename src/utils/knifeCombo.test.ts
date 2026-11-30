import { describe, it, expect } from 'vitest';
import {
  knifeComboWpnAlpha, knifeComboBodyEndMs,
  knifeComboNextStage, knifeComboGapMs, knifeComboTapAction, knifeComboQueuedAction, knifeComboCounterPlan, knifeNextSwingAt, knifeComboSwingDir,
  knifeComboStepPx, knifeComboBodyT,
  KNIFE_COMBO_INTERVAL_MS, KNIFE_COMBO_RESET_MS, KNIFE_COMBO_FINISH_RECOVERY_MS, KNIFE_COMBO_QUEUE_MAX_MS, KNIFE_COMBO_STEP_FRAC, KNIFE_COMBO_FINISH_STEP_FRAC,
  knifeComboFinishMoveMult, KNIFE_COMBO_FINISH_STOP_MS,
  KNIFE_COMBO_FEEL, knifeComboFeel, knifeComboHitStop, knifeComboSfxLayers, knifeSwingDrawSince,
  KNIFE_COMBO_STAGE_DAMAGE_MULT, knifeStageDamageMult,
  KNIFE_COMBO_STAGES, KNIFE_COMBO_FINISH_STAGE, isKnifeComboFinish,
  KNIFE_FINISH_AIR_KNOCKBACK_MULT, knifeFinishKnockbackMult,
} from './knifeCombo';
import { WHIP_COMBO_FEEL, WHIP_COMBO_FINISH_RECOVERY_MS } from './whipCombo';

describe('ナイフの2連撃(純関数・社長指示2026-11-30「ナイフは2連撃までにする」)', () => {
  it('段は 1と2だけ: 1→2→1・最後の振りから0.9秒で1段目へ', () => {
    expect(KNIFE_COMBO_STAGES).toBe(2);
    expect(KNIFE_COMBO_FINISH_STAGE).toBe(2);
    expect(knifeComboNextStage(0, 0, 100)).toBe(1);
    expect(knifeComboNextStage(1, 0, KNIFE_COMBO_INTERVAL_MS)).toBe(2);
    expect(knifeComboNextStage(2, 0, KNIFE_COMBO_INTERVAL_MS)).toBe(1);
    expect(knifeComboNextStage(3, 0, 100)).toBe(1); // 範囲外(旧3段目)は1段目から
    expect(knifeComboNextStage(1, 0, KNIFE_COMBO_RESET_MS + 1)).toBe(1);
    expect(KNIFE_COMBO_RESET_MS).toBe(900);
    // どの段から何度進めても 1か2しか出ない
    let st = 0;
    for (let i = 0; i < 10; i++) { st = knifeComboNextStage(st, 0, 1); expect([1, 2]).toContain(st); }
  });
  it('締めは2段目だけ(isKnifeComboFinish)', () => {
    expect([0, 1, 2, 3, undefined].map(isKnifeComboFinish)).toEqual([false, false, true, false, false]);
  });
  it('間隔は0.4秒・2段目(締め)の後の隙は0.7秒(社長裁定2026-11-27・鞭とは独立)・隙が明けた時には1段目に戻っている', () => {
    expect(KNIFE_COMBO_INTERVAL_MS).toBe(400);
    expect([1, 2].map(knifeComboGapMs)).toEqual([KNIFE_COMBO_INTERVAL_MS, KNIFE_COMBO_FINISH_RECOVERY_MS]);
    expect(KNIFE_COMBO_FINISH_RECOVERY_MS).toBe(700);
    expect(WHIP_COMBO_FINISH_RECOVERY_MS).toBe(1000); // 鞭は変えない
    expect(knifeComboNextStage(2, 0, KNIFE_COMBO_FINISH_RECOVERY_MS)).toBe(1);
    expect(knifeComboNextStage(2, 0, KNIFE_COMBO_RESET_MS + 1)).toBe(1);
  });
  it('2段目(締め)の後の歩く速さ(社長指示2026-11-26「隙の半分は立ち止まっててほしい」): 隙の半分は 0・隙の終わりまでに慣性つきで 1。1段目は 1', () => {
    expect(KNIFE_COMBO_FINISH_STOP_MS).toBe(KNIFE_COMBO_FINISH_RECOVERY_MS / 2);
    const m = (since: number) => knifeComboFinishMoveMult(2, 10_000, 10_000 + since);
    const R = KNIFE_COMBO_FINISH_RECOVERY_MS, S = KNIFE_COMBO_FINISH_STOP_MS;
    expect(m(0)).toBe(0);
    expect(m(S)).toBe(0);
    expect(m(R)).toBe(1);
    expect(m(R + 500)).toBe(1);
    let prev = 0;
    for (let t = S + 10; t < R; t += 10) { const v = m(t); expect(v).toBeGreaterThanOrEqual(prev); expect(v).toBeLessThan(1); prev = v; }
    expect(m(R - 10)).toBeGreaterThan(0.98);
    expect(m(S + 10)).toBeLessThan(0.02);
    expect(knifeComboFinishMoveMult(1, 10_000, 10_100)).toBe(1);
    expect(knifeComboFinishMoveMult(3, 10_000, 10_100)).toBe(1); // 旧3段目は段の外
    expect(knifeComboFinishMoveMult(2, 0, 100)).toBe(1); // まだ振っていない
  });
  it('早いタップは予約・2段目(締め)の後(と2段目の前隙中)は捨てる・予約は古すぎたら捨てる', () => {
    expect(knifeComboTapAction(1000, 900, false, 1)).toBe('swing');
    expect(knifeComboTapAction(1000, 1200, false, 1)).toBe('queue');
    expect(knifeComboTapAction(1000, 900, true, 1)).toBe('queue');
    expect(knifeComboTapAction(1000, 900, true, 2)).toBe('drop');
    expect(knifeComboTapAction(1000, 1200, false, 2)).toBe('drop');
    expect(knifeComboQueuedAction(1000, 900, 1200, false)).toBe('wait');
    expect(knifeComboQueuedAction(1300, 900, 1200, false)).toBe('fire');
    expect(knifeComboQueuedAction(1300, 900, 1200, true)).toBe('wait');
    expect(knifeComboQueuedAction(900 + KNIFE_COMBO_QUEUE_MAX_MS + 1, 900, 1200, false)).toBe('drop');
  });
  it('カウンター窓は1段目だけ・クールダウンは連撃の終わり(2段目=その振り)から', () => {
    const cd = 820;
    const s1 = knifeComboCounterPlan(1, 1000, 0, false, cd);
    expect(s1).toEqual({ open: true, comboCounter: true, readyAt: 1000 + cd }); // 1段目で止めた時の連撃の終わり=その振り(社長指示2026-11-30「ひと振り目はそれに合わせる」)
    const s2 = knifeComboCounterPlan(2, 1000 + KNIFE_COMBO_INTERVAL_MS, s1.readyAt, s1.comboCounter, cd);
    expect(s2.open).toBe(false);
    expect(s2.readyAt).toBe(1000 + KNIFE_COMBO_INTERVAL_MS + cd);
    // クールダウン中に始めた1段目は窓を開かず、readyAt を動かさない
    const s1b = knifeComboCounterPlan(1, 2000, s2.readyAt, s2.comboCounter, cd);
    expect(s1b).toEqual({ open: false, comboCounter: false, readyAt: s2.readyAt });
  });
  it('次の振りの時刻: 2段目(締め)の後はカウンター窓が開ける時刻まで出さない(体が動ける隙より長ければそちら)・1段目は段の間隔のまま', () => {
    for (const mult of [1, 0.9, 0.5]) {
      const cd = 820 * mult;
      const s1 = knifeComboCounterPlan(1, 1000, 0, false, cd);
      const s2 = knifeComboCounterPlan(2, 1400, s1.readyAt, s1.comboCounter, cd);
      const gap2 = KNIFE_COMBO_FINISH_RECOVERY_MS * mult;
      const next = knifeNextSwingAt(2, 1400, gap2, s2.readyAt);
      expect(next).toBe(Math.max(1400 + gap2, 1400 + cd));
      expect(next).toBeGreaterThanOrEqual(1400 + gap2); // 体の隙より前には振れない
      // その時刻に振った1段目は必ずカウンター窓が開く
      expect(knifeComboCounterPlan(1, next, s2.readyAt, s2.comboCounter, cd).open).toBe(true);
      expect(knifeNextSwingAt(1, 1000, 400 * mult, s1.readyAt)).toBe(1000 + 400 * mult);
    }
    // 隙の方が長ければ隙のまま
    expect(knifeNextSwingAt(2, 0, 1000, 820)).toBe(1000);
  });
  it('1段目の後: 窓が開ける前のタップ=2段目(連撃の継続)・窓が開けた後のタップ=窓つきの1段目(社長指示2026-11-30「ひと振り目はそれに合わせる」)', () => {
    const cd = 820;
    const s1 = knifeComboCounterPlan(1, 1000, 0, false, cd);
    expect(knifeComboNextStage(1, 1000, 1000 + KNIFE_COMBO_INTERVAL_MS, s1.readyAt)).toBe(2);
    expect(knifeComboNextStage(1, 1000, 1000 + cd - 1, s1.readyAt)).toBe(2);
    expect(knifeComboNextStage(1, 1000, 1000 + cd, s1.readyAt)).toBe(1); // 0.82〜0.9秒の重なり=窓が開けるなら1段目
    expect(knifeComboNextStage(1, 1000, 1000 + KNIFE_COMBO_RESET_MS, s1.readyAt)).toBe(1);
    expect(knifeComboNextStage(1, 1000, 1000 + cd - 1)).toBe(2); // readyAt を渡さなければ見ない
    // 2段目の後は readyAt に関わらず1段目(段の巡り)
    expect(knifeComboNextStage(2, 1000, 1000 + 100, 0)).toBe(1);
  });
  // ★不変条件(社長指示2026-11-30): 実際の振り方(間隔・隙・窓が開ける時刻が明けた瞬間にタップ)でシミュレートする。
  const simulate = (taps: (now: number, lastAt: number) => boolean, mult = 1, n = 8) => {
    const cd = 820 * mult;
    let prev = 0, lastAt = -Infinity, readyAt = 0, combo = false, cdEnd = 0, now = 10_000;
    const out: { at: number; stage: number; open: boolean }[] = [];
    for (let guard = 0; out.length < n && guard < 100_000; guard++, now += 1) {
      if (now < cdEnd || !taps(now, lastAt)) continue;
      const stage = knifeComboNextStage(prev, lastAt, now, readyAt);
      const plan = knifeComboCounterPlan(stage, now, readyAt, combo, cd);
      out.push({ at: now, stage, open: plan.open });
      cdEnd = knifeNextSwingAt(stage, now, knifeComboGapMs(stage) * mult, plan.readyAt);
      prev = stage; lastAt = now; readyAt = plan.readyAt; combo = plan.comboCounter;
    }
    return out;
  };
  it('不変条件: 1段目だけを振り続けると、窓つきの1段目が 0.82秒ごと(連撃前のナイフのテンポ・近接CDの短縮込み)', () => {
    for (const mult of [1, 0.9]) {
      // 1段目で止める打ち方=前の振りからナイフのカウンターのクールダウン(0.82秒×近接CDの短縮)が経った瞬間にタップ
      const one = simulate((now, lastAt) => now - lastAt >= 820 * mult, mult);
      expect(one).toHaveLength(8);
      for (const o of one) { expect(o.stage).toBe(1); expect(o.open).toBe(true); }
      for (let i = 1; i < one.length; i++) expect(one[i].at - one[i - 1].at).toBe(Math.ceil(820 * mult));
    }
  });
  it('不変条件: 2段目まで振る周期は 1.22秒(1段目→0.4秒→2段目→0.82秒→窓つきの1段目)・窓は1段目だけ', () => {
    const out = simulate(() => true);
    expect(out.map(o => o.stage)).toEqual([1, 2, 1, 2, 1, 2, 1, 2]);
    expect(out.map(o => o.open)).toEqual([true, false, true, false, true, false, true, false]);
    for (let i = 2; i < out.length; i += 2) expect(out[i].at - out[i - 2].at).toBe(1220);
    for (let i = 1; i < out.length; i += 2) expect(out[i].at - out[i - 1].at).toBe(KNIFE_COMBO_INTERVAL_MS);
    // 2段目の後の隙(0.7秒)より前には次の1段目が出ない
    for (let i = 2; i < out.length; i += 2) expect(out[i].at - out[i - 1].at).toBeGreaterThanOrEqual(KNIFE_COMBO_FINISH_RECOVERY_MS);
  });
  it('空中の敵への2段目(締め)の押しだけ 1.5倍(社長指示2026-11-30)・地上×2段目と空中×1段目は 1', () => {
    expect(KNIFE_FINISH_AIR_KNOCKBACK_MULT).toBe(1.5);
    expect(knifeFinishKnockbackMult(2, true)).toBe(1.5);
    expect(knifeFinishKnockbackMult(2, false)).toBe(1);
    expect(knifeFinishKnockbackMult(1, true)).toBe(1);
    expect(knifeFinishKnockbackMult(1, false)).toBe(1);
    expect(knifeFinishKnockbackMult(0, true)).toBe(1);
    expect(knifeFinishKnockbackMult(undefined, true)).toBe(1);
  });
  it('振りの向き: 1段目=振り上げ・2段目(締め)=振り下ろし', () => {
    expect([1, 2].map(knifeComboSwingDir)).toEqual([1, -1]);
  });
  it('踏み込み: 1段目=体の幅×0.3(走りの踏み込みの方が大きければそちら)', () => {
    expect(knifeComboStepPx(28, 0, 1)).toBeCloseTo(28 * KNIFE_COMBO_STEP_FRAC);
    expect(knifeComboStepPx(28, 30, 1)).toBe(30);
  });
  it('踏み込み: 2段目(締め)だけ大きく前へ(体の幅×0.8・走りの踏み込みの方が大きければそちら)', () => {
    expect(KNIFE_COMBO_FINISH_STEP_FRAC).toBeGreaterThan(KNIFE_COMBO_STEP_FRAC);
    expect(knifeComboStepPx(28, 0, 2)).toBeCloseTo(28 * KNIFE_COMBO_FINISH_STEP_FRAC);
    expect(knifeComboStepPx(28, 0, 2)).toBeGreaterThan(knifeComboStepPx(28, 0, 1));
    expect(knifeComboStepPx(28, 30, 2)).toBe(30); // 走り(30) > 22.4
    expect(knifeComboStepPx(28, 10, 2)).toBeCloseTo(28 * KNIFE_COMBO_FINISH_STEP_FRAC); // 段の踏み込みの方が大きい
  });
  it('体の動き: 1段目はいつもどおり、2段目(締め)は頂点で粘ってから隙が明けるまでに減速して戻る', () => {
    expect(knifeComboBodyT(140, 280, 1)).toEqual({ t: 0.5, active: true });
    expect(knifeComboBodyT(300, 280, 1).active).toBe(false);
    expect(knifeComboBodyT(140, 280, 2).t).toBeCloseTo(0.5);
    expect(knifeComboBodyT(200, 280, 2).t).toBeCloseTo(0.5); // 粘り
    const a = knifeComboBodyT(350, 280, 2), b = knifeComboBodyT(450, 280, 2);
    expect(a.active && b.active).toBe(true);
    expect(b.t).toBeGreaterThan(a.t);
    expect(knifeComboBodyT(KNIFE_COMBO_FINISH_RECOVERY_MS, 280, 2).active).toBe(false);
  });
});

describe('手のナイフの絵(社長指示2026-11-26「ナイフは最後まで表示しといて欲しい」)', () => {
  const W = 368;
  it('体の振りの姿勢が続く間は出ている(2段目=隙が明けて立ち姿に戻るまで・1段目=振りの表示の終わりまで)', () => {
    expect(knifeComboBodyEndMs(W, 2)).toBe(KNIFE_COMBO_FINISH_RECOVERY_MS);
    expect(knifeComboBodyEndMs(W, 1)).toBe(W);
    for (const st of [1, 2]) {
      const end = knifeComboBodyEndMs(W, st);
      // 体の姿勢が切れる所と一致する
      expect(knifeComboBodyT(end - 1, W, st).active).toBe(true);
      expect(knifeComboBodyT(end, W, st).active).toBe(false);
      for (let t = 0; t < end - 80; t += 20) expect(knifeComboWpnAlpha(t, W, st)).toBe(1);
      expect(knifeComboWpnAlpha(end, W, st)).toBe(0);
      // 引きは単調に減り、パッと消えない
      let prev = 1;
      for (let t = end - 80; t < end; t += 5) { const a = knifeComboWpnAlpha(t, W, st); expect(a).toBeLessThanOrEqual(prev); expect(a).toBeGreaterThan(0); prev = a; }
      expect(knifeComboWpnAlpha(end - 2, W, st)).toBeLessThan(0.01);
    }
  });
});

describe('ナイフの2連撃の命中の手応え(段ごと)', () => {
  it('全部同じ強さにしない: 1段目=軽く鋭い・2段目(締め)=旧3段目の一番重い手応え', () => {
    const [a, b] = [knifeComboFeel(1), knifeComboFeel(2)];
    expect(a.stopMs).toBe(60); expect(b.stopMs).toBe(140);
    expect(a.selfStopMs).toBe(45); expect(b.selfStopMs).toBe(110);
    expect(a.shakeMs).toBe(0); // 1段目は揺れを足さない
    expect(b.shakeMs).toBe(90); expect(b.shakeMag).toBe(9); // 揺れは長さ=旧2段目の90ms・強さ=旧3段目の9(社長指示2026-11-30「揺れは長めではなく大きさ」)
    expect(a.burst).toBeLessThan(b.burst); expect(b.burst).toBe(20);
    expect(a.ringR).toBeLessThan(b.ringR); expect(b.ringR).toBe(100); expect(b.glow).toBe(2);
    expect(b.heavyVol).toBe(0.85); expect(a.heavyVol).toBe(0); // 2段目(締め)=旧3段目の値そのまま(社長指示2026-11-30「ナイフの二段目が当たったとき、少し長めのヒットストップと揺れ」)
    expect(a.hitRate).toBeGreaterThan(b.hitRate); // 段で音の高さが変わる
    expect(KNIFE_COMBO_FEEL[2]).toBe(b);
    expect(Object.keys(KNIFE_COMBO_FEEL)).toEqual(['1', '2']);
  });
  it('2段目(締め)の揺れは鞭の3段目より少し弱い', () => {
    expect(knifeComboFeel(2).shakeMag).toBeLessThan(WHIP_COMBO_FEEL[3].shakeMag);
    expect(knifeComboFeel(2).shakeMs).toBeLessThan(WHIP_COMBO_FEEL[3].shakeMs);
  });
  it('会心は止めと揺れを上乗せ(敵 +40・自分 +30)', () => {
    const n = knifeComboHitStop(1, false), k = knifeComboHitStop(1, true);
    expect(k.enemyMs - n.enemyMs).toBe(40);
    expect(k.selfMs - n.selfMs).toBe(30);
    expect(k.shakeMs).toBeGreaterThan(0); expect(k.shakeMag).toBeGreaterThan(0);
    expect(knifeComboHitStop(2, true).selfMs).toBe(245); // 110×1.5(MELEE_HITSTOP_STRETCH・社長指示2026-11-27)×1.3(2段目=締めの係数・research/HITSTOP.md)+会心30
  });
  it('段の外は1段目', () => {
    expect(knifeComboFeel(0)).toBe(KNIFE_COMBO_FEEL[1]);
    expect(knifeComboFeel(3)).toBe(KNIFE_COMBO_FEEL[1]);
  });
  it('命中音の重ねは段の高さを掛ける(揺らぎ ±4%)・段なしはそのまま', () => {
    const base = [{ delayMs: 0, rate: 1, gain: 1 }, { delayMs: 30, rate: 0.86, gain: 0.5 }];
    expect(knifeComboSfxLayers(base, undefined, 0.3)).toEqual(base);
    expect(knifeComboSfxLayers(base, 3, 0.3)).toEqual(base); // 旧3段目は段の外
    const mid = knifeComboSfxLayers(base, 2, 0.5);
    expect(mid[0].rate).toBeCloseTo(knifeComboFeel(2).hitRate);
    expect(mid[1].rate).toBeCloseTo(0.86 * knifeComboFeel(2).hitRate);
    const lo = knifeComboSfxLayers(base, 1, 0)[0].rate, hi = knifeComboSfxLayers(base, 1, 1)[0].rate;
    expect(hi / lo).toBeCloseTo(1.04 / 0.96);
    expect(base[0].rate).toBe(1); // 元を書き換えない
  });
});

describe('自分の振りの止め(描画だけ・knifeSwingDrawSince)', () => {
  it('当たるまではそのまま・当たった所で selfMs だけ止まり・明けたら同じ速さで進む', () => {
    expect(knifeSwingDrawSince(150, 200, 110, 200)).toBe(150);
    expect(knifeSwingDrawSince(200, 200, 110, 200)).toBe(200);
    expect(knifeSwingDrawSince(260, 200, 110, 200)).toBe(200);
    expect(knifeSwingDrawSince(310, 200, 110, 200)).toBe(200);
    expect(knifeSwingDrawSince(320, 200, 110, 200)).toBe(210);
  });
  it('入りと明けで値が跳ばない(瞬間移動しない)', () => {
    let prev = knifeSwingDrawSince(0, 205, 60, 200);
    for (let t = 1; t <= 600; t++) {
      const v = knifeSwingDrawSince(t, 205, 60, 200);
      expect(v - prev).toBeGreaterThanOrEqual(0);
      expect(v - prev).toBeLessThanOrEqual(1 + 1e-9);
      prev = v;
    }
  });
  it('前隙なしで振り始めと同時に当たった時も、刃が出た所(minAt)で止める', () => {
    expect(knifeSwingDrawSince(100, 0, 45, 200)).toBe(100);
    expect(knifeSwingDrawSince(230, 0, 45, 200)).toBe(200);
    expect(knifeSwingDrawSince(260, 0, 45, 200)).toBe(215);
  });
  it('この振りの命中でない(負)・止め0 はそのまま', () => {
    expect(knifeSwingDrawSince(300, -50, 110, 200)).toBe(300);
    expect(knifeSwingDrawSince(300, 200, 0, 200)).toBe(300);
  });
});

describe('段ごとのダメージの倍率(knifeStageDamageMult・社長指示2026-11-30「0.7 1.0がいいかも」)', () => {
  it('1段目=0.7・2段目(締め)=1.0(締めが重い)', () => {
    expect(knifeStageDamageMult(1)).toBe(0.7);
    expect(knifeStageDamageMult(2)).toBe(1.0);
    expect(knifeStageDamageMult(2)).toBeGreaterThan(knifeStageDamageMult(1));
    expect(KNIFE_COMBO_STAGE_DAMAGE_MULT).toEqual({ 1: 0.7, 2: 1.0 });
  });
  it('段の外(0・未定義・範囲外=旧3段目)は 1', () => {
    expect(knifeStageDamageMult(0)).toBe(1);
    expect(knifeStageDamageMult(undefined)).toBe(1);
    expect(knifeStageDamageMult(3)).toBe(1);
    expect(knifeStageDamageMult(4)).toBe(1);
  });
});
