// 戦闘カメラ(A 漂い/B 見せ場/D ピント送り・本編)の純関数のテスト。回転(実験室の傾き)を受けた時の覆いもここで見る(式は共通)。
import { describe, it, expect } from 'vitest';
import {
  BATTLE_CAM, coverScale, mapPost, withCover, composeContainer, driftPost, driftWave, stepDriftPhase, smooth01,
  showcaseEnv, showcaseReady, focusEnv, focusPullY, fitStrength, buildCamPost, isBigWindupPhase,
  battleCamCombat, SHOWCASE_TOTAL_MS, FOCUS_TOTAL_MS, enteredBigWindup, battleCamExcluded, introActiveAt, driftWanted,
  type BattleCamScene,
} from './battleCamera';
import { ZOOM_MIN_ABS } from './cameraZoom';

const degToRad = (d: number): number => d * Math.PI / 180;
const ROLL_PEAK_RAD = degToRad(2.5); // 実験室の傾きの山(utils/feelLabCamera.FEEL_ROLL.rollPeakDeg と同じ)

const SCREENS: [number, number][] = [[430, 932], [375, 667], [1280, 720], [1920, 1080]];
/** 後掛け p の絵が元の画面の矩形を覆い切るか(画面の4隅の逆写像が元の矩形の中)。 */
const covers = (p: { k: number; theta: number; dx: number; dy: number }, W: number, H: number, slackX = 0): boolean => {
  const cx = W / 2, cy = H / 2, c = Math.cos(-p.theta), s = Math.sin(-p.theta);
  for (const [qx, qy] of [[0, 0], [W, 0], [0, H], [W, H]]) {
    const rx = (qx - cx - p.dx) / p.k, ry = (qy - cy - p.dy) / p.k;
    const x = cx + c * rx - s * ry, y = cy + s * rx + c * ry;
    if (x < -slackX - 1e-6 || x > W + slackX + 1e-6 || y < -1e-6 || y > H + 1e-6) return false;
  }
  return true;
};

describe('battleCamera: 黒い角を出さない寄り', () => {
  it('回転だけなら |cos| + |sin|·max(W/H, H/W)', () => {
    for (const [W, H] of SCREENS) {
      const th = degToRad(3);
      const asp = Math.max(W / H, H / W);
      expect(coverScale(th, W, H)).toBeCloseTo(Math.cos(th) + Math.sin(th) * asp, 9);
    }
  });
  it('最大の傾き(行き過ぎ込み)・ずらし込みで、withCover の絵は画面を覆い切る(どの画面でも)', () => {
    const peak = degToRad(2.5) * 1.1;
    for (const [W, H] of SCREENS) {
      for (const th of [peak, -peak, degToRad(3), -degToRad(3)]) {
        for (const [dx, dy] of [[0, 0], [W * 0.03, 0], [-W * 0.05, H * 0.02], [W * 0.1, -H * 0.04]]) {
          const p = withCover({ k: 1, theta: th, dx, dy }, W, H);
          expect(covers(p, W, H)).toBe(true);
          // 最小であること(少しでも小さいと角が出る)
          expect(covers({ ...p, k: p.k * 0.995 }, W, H)).toBe(false);
        }
      }
    }
  });
  it('最大の引き(ZOOM_MIN_ABS)でも成り立つ=覆いは元の画面の矩形だけを使う(余白0)', () => {
    // 余白 slackX は (z/ZOOM_MIN_ABS − 1)×画面半分。最大の引きでは 0 なので、覆いは元の画面だけで閉じていること。
    const W = 430, H = 932;
    const slack = Math.max(0, (ZOOM_MIN_ABS / ZOOM_MIN_ABS - 1) * W / 2);
    expect(slack).toBe(0);
    const p = buildCamPost({ W, H, drift: driftPost(1234, 1, W), show: 1, enemyX: W * 0.95, enemyY: H * 0.2, theta: ROLL_PEAK_RAD * 1.08, t: 1, slackX: slack });
    expect(covers(p, W, H, slack)).toBe(true);
  });
  it('横の余白があれば、その分は寄りを引き上げずにずらせる', () => {
    const W = 1280, H = 720;
    const p0 = withCover({ k: 1.02, theta: 0, dx: 100, dy: 0 }, W, H, 0);
    const p1 = withCover({ k: 1.02, theta: 0, dx: 100, dy: 0 }, W, H, 200);
    expect(p0.k).toBeGreaterThan(1.02);
    expect(p1.k).toBe(1.02);
  });
});

describe('battleCamera: 容器への合成', () => {
  it('composeContainer は後掛けと同じ点へ写す(z・位置つき)', () => {
    const W = 430, H = 932, z = 0.7, px = 40, py = 120;
    const post = { k: 1.1, theta: degToRad(2.5), dx: 12, dy: -8 };
    const c = composeContainer(post, W, H, z, px, py);
    for (const [lx, ly] of [[0, 0], [100, 50], [-30, 400]]) {
      const g = { x: px + z * lx, y: py + z * ly };
      const want = mapPost(post, W, H, g.x, g.y);
      const cs = Math.cos(c.rotation), sn = Math.sin(c.rotation);
      const got = { x: c.x + c.scale * (cs * lx - sn * ly), y: c.y + c.scale * (sn * lx + cs * ly) };
      expect(got.x).toBeCloseTo(want.x, 6);
      expect(got.y).toBeCloseTo(want.y, 6);
    }
  });
});

describe('battleCamera: A 漂い', () => {
  it('波は -1..1・振れ 0 で恒等・振れの位相は約1秒で 0⇄1(滑らか)', () => {
    for (let t = 0; t < 60000; t += 137) {
      const w = driftWave(t);
      expect(Math.abs(w.sway)).toBeLessThanOrEqual(1);
      expect(Math.abs(w.breath)).toBeLessThanOrEqual(1);
    }
    const d0 = driftPost(5000, 0, 430);
    expect(d0.k).toBe(1);
    expect(Math.abs(d0.dx)).toBe(0);
    let ph = 0;
    for (let i = 0; i < 30; i++) ph = stepDriftPhase(ph, true, 1000 / 60);
    expect(ph).toBeCloseTo(0.5, 1);
    for (let i = 0; i < 40; i++) ph = stepDriftPhase(ph, true, 1000 / 60);
    expect(ph).toBe(1);
    expect(smooth01(0)).toBe(0);
    expect(smooth01(1)).toBe(1);
  });
  it('漂いの寄りは常に 1 より大きく、横の揺れはその寄りの余りに収まる(=単独で黒い角を出さない)', () => {
    for (const [W, H] of SCREENS) {
      for (let t = 0; t < 40000; t += 97) {
        const d = driftPost(t, 1, W);
        expect(d.k).toBeGreaterThan(1);
        expect(d.k).toBeLessThanOrEqual(1 + BATTLE_CAM.driftBreathMean + BATTLE_CAM.driftBreathAmp + 1e-9);
        expect(Math.abs(d.dx)).toBeLessThanOrEqual((d.k - 1) * W / 2 + 1e-9);
        expect(covers({ k: d.k, theta: 0, dx: d.dx, dy: 0 }, W, H)).toBe(true);
      }
    }
  });
  it('戦闘中の判定', () => {
    expect(battleCamCombat(BATTLE_CAM.combatNearPx, Infinity)).toBe(true);
    expect(battleCamCombat(BATTLE_CAM.combatNearPx + 1, Infinity)).toBe(false);
    expect(battleCamCombat(Infinity, BATTLE_CAM.bossEngagePx)).toBe(true);
  });
});

describe('battleCamera: B 見せ場・D ピント送り', () => {
  it('溜めの州の見分け', () => {
    expect(isBigWindupPhase('windup')).toBe(true);
    expect(isBigWindupPhase('g-stomp-windup')).toBe(true);
    expect(isBigWindupPhase('laser-windup')).toBe(true);
    expect(isBigWindupPhase('g-sweep-track')).toBe(false);
    expect(isBigWindupPhase('chase')).toBe(false);
    expect(isBigWindupPhase(undefined)).toBe(false);
  });
  it('見せ場: 冷却3秒・自分の寄りの最中は始めない', () => {
    expect(showcaseReady(10000, 7000, false)).toBe(true);
    expect(showcaseReady(10000, 7001, false)).toBe(false);
    expect(showcaseReady(10000, -Infinity, true)).toBe(false);
  });
  it('包絡線は 0 で始まり 0 で終わり、途中は 0..1(見せ場/ピント)', () => {
    for (const [env, total] of [[showcaseEnv, SHOWCASE_TOTAL_MS], [focusEnv, FOCUS_TOTAL_MS]] as const) {
      expect(env(0)).toBe(0);
      expect(env(total)).toBe(0);
      expect(env(-5)).toBe(0);
      for (let t = 0; t < total; t += 7) { expect(env(t)).toBeGreaterThanOrEqual(0); expect(env(t)).toBeLessThanOrEqual(1); }
    }
  });
  it('ピント送りは w で線形に寄る', () => {
    expect(focusPullY(100, 300, 0)).toBe(100);
    expect(focusPullY(100, 300, 1)).toBe(300);
    expect(focusPullY(100, 300, 0.5)).toBe(200);
  });
});

describe('battleCamera: 安全の当て込み', () => {
  it('自機と相手が画面の内側に残る所まで強さを下げる', () => {
    const W = 430, H = 932;
    const pl = { x: W * 0.2, y: H * 0.55 }, en = { x: W * 0.78, y: H * 0.45 };
    const build = (t: number) => buildCamPost({ W, H, drift: { k: 1, dx: 0 }, show: 1, enemyX: en.x, enemyY: en.y, theta: ROLL_PEAK_RAD * 1.08, t });
    const t = fitStrength([pl, en], W, H, build);
    expect(t).toBeGreaterThan(0);
    expect(t).toBeLessThanOrEqual(1);
    const p = build(t);
    const inset = Math.min(W, H) * BATTLE_CAM.safeInsetFrac;
    for (const pt of [pl, en]) {
      const q = mapPost(p, W, H, pt.x, pt.y);
      expect(q.x - BATTLE_CAM.safeMarginPx).toBeGreaterThanOrEqual(inset - 1e-6);
      expect(q.x + BATTLE_CAM.safeMarginPx).toBeLessThanOrEqual(W - inset + 1e-6);
      expect(q.y - BATTLE_CAM.safeMarginPx).toBeGreaterThanOrEqual(inset - 1e-6);
      expect(q.y + BATTLE_CAM.safeMarginPx).toBeLessThanOrEqual(H - inset + 1e-6);
    }
  });
  it('余裕がある時は満の強さ・最初から外の点は数えない', () => {
    const W = 1280, H = 720;
    const build = (t: number) => buildCamPost({ W, H, drift: { k: 1, dx: 0 }, show: 1, enemyX: 700, enemyY: 360, theta: ROLL_PEAK_RAD, t, slackX: 400 });
    expect(fitStrength([{ x: 640, y: 380 }, { x: 700, y: 360 }], W, H, build)).toBe(1);
    expect(fitStrength([{ x: -50, y: 380 }], W, H, build)).toBe(1);
  });
  it('見せ場は相手を中央へ寄せる(横)・縦のずらしは寄りの余りまで', () => {
    const W = 1280, H = 720;
    const p = buildCamPost({ W, H, drift: { k: 1, dx: 0 }, show: 1, enemyX: 1100, enemyY: 650, theta: 0, t: 1, slackX: 1000 });
    const q = mapPost(p, W, H, 1100, 650);
    expect(Math.abs(q.x - W / 2)).toBeLessThan(Math.abs(1100 - W / 2) * p.k);
    expect(Math.abs(p.dy)).toBeLessThanOrEqual((p.k - 1) * H / 2 + 1e-9);
    expect(p.k).toBeCloseTo(1 + BATTLE_CAM.showZoom, 9);
  });
});

describe('battleCamera: 合図の判定・出さない場面', () => {
  it('溜めの州へ「入った」瞬間だけ拾う(居続けは拾わない・別の溜めへの乗り換えは拾う)', () => {
    expect(enteredBigWindup('|chase', undefined, 'windup')).toBe(true);
    expect(enteredBigWindup('|windup', undefined, 'windup')).toBe(false);
    expect(enteredBigWindup('g-idle|', 'g-stomp-windup', undefined)).toBe(true);
    expect(enteredBigWindup('g-stomp-windup|', 'g-stomp-windup', undefined)).toBe(false);
    expect(enteredBigWindup('g-stomp-windup|', 'g-sweep-windup', undefined)).toBe(true);
    // 城ボスの州が溜めのまま aiPhase だけ変わった=新しい溜めではない
    expect(enteredBigWindup('g-stomp-windup|chase', 'g-stomp-windup', 'idle')).toBe(false);
    expect(enteredBigWindup('g-stomp-windup|', 'g-stomp-active', undefined)).toBe(false);
  });
  const base: BattleCamScene = {
    farBackdrop: 'forest', corridorMode: false, exStage: false, stageTheme: 'castle', rhythmActive: false, dpsSim: false, introActive: false,
  };
  it('本編の通常の場面では出す', () => {
    expect(battleCamExcluded(base)).toBe(false);
  });
  it('寄り演目が押し込みだけの場面(訓練/エンディング/通路/EX/研究所)・リズム・DPS部屋・登場の降下では出さない', () => {
    for (const over of [
      { farBackdrop: 'tutorial' }, { farBackdrop: 'ending' }, { corridorMode: true }, { exStage: true }, { stageTheme: 'lab' },
      { rhythmActive: true }, { dpsSim: true }, { introActive: true },
    ] as Partial<BattleCamScene>[]) expect(battleCamExcluded({ ...base, ...over })).toBe(true);
  });
  it('登場の降下は pixiScene と同じ式', () => {
    expect(introActiveAt(-1, 5000)).toBe(true);
    expect(introActiveAt(6000, 5000)).toBe(true);
    expect(introActiveAt(5000, 5000)).toBe(false);
    expect(introActiveAt(0, 5000)).toBe(false);
  });
  it('漂いは戦闘中だけ・寄り演出/走りの引き/出さない場面では抜く', () => {
    expect(driftWanted(true, false, false, false)).toBe(true);
    expect(driftWanted(false, false, false, false)).toBe(false);
    expect(driftWanted(true, true, false, false)).toBe(false);
    expect(driftWanted(true, false, true, false)).toBe(false);
    expect(driftWanted(true, false, false, true)).toBe(false);
  });
  it('漂いは寄るだけ(倍率 ≥ 1)=可視域を広げない(湧き・回収の縁の外を見せない)', () => {
    for (let t = 0; t < 30000; t += 113) for (const a of [0, 0.3, 1]) expect(driftPost(t, a, 430).k).toBeGreaterThanOrEqual(1);
    for (const [W, H] of SCREENS) {
      const p = buildCamPost({ W, H, drift: driftPost(777, 1, W), show: 1, enemyX: W * 0.9, enemyY: H * 0.3, theta: 0, t: 1, slackX: 0 });
      expect(p.k).toBeGreaterThanOrEqual(1);
      expect(covers(p, W, H)).toBe(true);
    }
  });
});

// ステージ4の帯の切れ目(社長報告2026-12-03): 見せ場で北の相手へ寄せても、地平線が等倍の位置より下がらない(画面固定の遠景が覗かない)。
describe('見せ場の縦のずらしは地平線を下げない', () => {
  it('北の相手へ寄せても、地平線の画面Yは等倍の位置以下', () => {
    for (const [W, H] of [[405, 878], [540, 960], [960, 540]] as const) {
      const horizonY = H * 0.26;
      const p = buildCamPost({ W, H, drift: { k: 1, dx: 0 }, show: 1, enemyX: W / 2, enemyY: H * 0.3, theta: 0, t: 1, horizonY });
      const hAfter = (horizonY - H / 2) * p.k + H / 2 + p.dy;
      expect(hAfter).toBeLessThanOrEqual(horizonY + 1e-6);
    }
  });
  it('南の相手へ寄せる(上へずらす)のは制限しない', () => {
    const W = 405, H = 878, horizonY = H * 0.26;
    const a = buildCamPost({ W, H, drift: { k: 1, dx: 0 }, show: 1, enemyX: W / 2, enemyY: H * 0.85, theta: 0, t: 1, horizonY });
    const b = buildCamPost({ W, H, drift: { k: 1, dx: 0 }, show: 1, enemyX: W / 2, enemyY: H * 0.85, theta: 0, t: 1 });
    expect(a.dy).toBeCloseTo(b.dy, 9);
  });
});
