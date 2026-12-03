// FEEL_LAB — 手触り実験室のカメラワーク(純関数)のテスト。
import { describe, it, expect } from 'vitest';
import {
  FEEL_CAM, coverScale, mapPost, withCover, composeContainer, driftPost, driftWave, stepDriftPhase, smooth01,
  showcaseEnv, showcaseReady, rollEnv, rollRestartOk, focusEnv, focusPullY, fitStrength, buildCamPost, isBigWindupPhase,
  feelCamCombat, degToRad, SHOWCASE_TOTAL_MS, ROLL_TOTAL_MS, FOCUS_TOTAL_MS,
} from './feelLabCamera';
import { ZOOM_MIN_ABS } from './cameraZoom';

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

describe('feelLabCamera: 黒い角を出さない寄り', () => {
  it('回転だけなら |cos| + |sin|·max(W/H, H/W)', () => {
    for (const [W, H] of SCREENS) {
      const th = degToRad(3);
      const asp = Math.max(W / H, H / W);
      expect(coverScale(th, W, H)).toBeCloseTo(Math.cos(th) + Math.sin(th) * asp, 9);
    }
  });
  it('最大の傾き(行き過ぎ込み)・ずらし込みで、withCover の絵は画面を覆い切る(どの画面でも)', () => {
    const peak = degToRad(FEEL_CAM.rollPeakDeg) * 1.1;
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
    const p = buildCamPost({ W, H, drift: driftPost(1234, 1, W), show: 1, enemyX: W * 0.95, enemyY: H * 0.2, roll: 1.08, t: 1, slackX: slack });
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

describe('feelLabCamera: 容器への合成', () => {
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

describe('feelLabCamera: A 漂い', () => {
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
        expect(d.k).toBeLessThanOrEqual(1 + FEEL_CAM.driftBreathMean + FEEL_CAM.driftBreathAmp + 1e-9);
        expect(Math.abs(d.dx)).toBeLessThanOrEqual((d.k - 1) * W / 2 + 1e-9);
        expect(covers({ k: d.k, theta: 0, dx: d.dx, dy: 0 }, W, H)).toBe(true);
      }
    }
  });
  it('戦闘中の判定', () => {
    expect(feelCamCombat(FEEL_CAM.combatNearPx, Infinity)).toBe(true);
    expect(feelCamCombat(FEEL_CAM.combatNearPx + 1, Infinity)).toBe(false);
    expect(feelCamCombat(Infinity, FEEL_CAM.bossEngagePx)).toBe(true);
  });
});

describe('feelLabCamera: B 見せ場・C 傾き・D ピント送り', () => {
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
  it('傾き: 0 から始まり rollInMs で山(わずかに行き過ぎ)→ 0 へ。途中で跳ばない', () => {
    expect(rollEnv(0)).toBe(0);
    expect(rollEnv(ROLL_TOTAL_MS)).toBe(0);
    let max = 0, prev = 0, maxStep = 0;
    for (let t = 0; t <= ROLL_TOTAL_MS; t += 4) {
      const v = rollEnv(t);
      max = Math.max(max, v);
      maxStep = Math.max(maxStep, Math.abs(v - prev));
      prev = v;
    }
    expect(max).toBeGreaterThan(1.03);
    expect(max).toBeLessThan(1.12);
    expect(maxStep).toBeLessThan(0.12); // 4ms ごとの変化が小さい=慣性(瞬間の跳びが無い)
    expect(rollEnv(FEEL_CAM.rollInMs - 1e-6)).toBeCloseTo(1 + FEEL_CAM.rollOvershoot, 4); // 山のつなぎ目で連続
    expect(rollEnv(FEEL_CAM.rollInMs)).toBeCloseTo(1 + FEEL_CAM.rollOvershoot, 6);
    expect(rollEnv(2) - rollEnv(0)).toBeLessThan(rollEnv(6) - rollEnv(4)); // 静止から加速して始まる
  });
  it('傾きの始め直しは間を空ける', () => {
    expect(rollRestartOk(1000, 1000 - FEEL_CAM.rollMinGapMs)).toBe(true);
    expect(rollRestartOk(1000, 1000 - FEEL_CAM.rollMinGapMs + 1)).toBe(false);
  });
  it('ピント送りは w で線形に寄る', () => {
    expect(focusPullY(100, 300, 0)).toBe(100);
    expect(focusPullY(100, 300, 1)).toBe(300);
    expect(focusPullY(100, 300, 0.5)).toBe(200);
  });
});

describe('feelLabCamera: 安全の当て込み', () => {
  it('自機と相手が画面の内側に残る所まで強さを下げる', () => {
    const W = 430, H = 932;
    const pl = { x: W * 0.2, y: H * 0.55 }, en = { x: W * 0.78, y: H * 0.45 };
    const build = (t: number) => buildCamPost({ W, H, drift: { k: 1, dx: 0 }, show: 1, enemyX: en.x, enemyY: en.y, roll: 1.08, t });
    const t = fitStrength([pl, en], W, H, build);
    expect(t).toBeGreaterThan(0);
    expect(t).toBeLessThanOrEqual(1);
    const p = build(t);
    const inset = Math.min(W, H) * FEEL_CAM.safeInsetFrac;
    for (const pt of [pl, en]) {
      const q = mapPost(p, W, H, pt.x, pt.y);
      expect(q.x - FEEL_CAM.safeMarginPx).toBeGreaterThanOrEqual(inset - 1e-6);
      expect(q.x + FEEL_CAM.safeMarginPx).toBeLessThanOrEqual(W - inset + 1e-6);
      expect(q.y - FEEL_CAM.safeMarginPx).toBeGreaterThanOrEqual(inset - 1e-6);
      expect(q.y + FEEL_CAM.safeMarginPx).toBeLessThanOrEqual(H - inset + 1e-6);
    }
  });
  it('余裕がある時は満の強さ・最初から外の点は数えない', () => {
    const W = 1280, H = 720;
    const build = (t: number) => buildCamPost({ W, H, drift: { k: 1, dx: 0 }, show: 1, enemyX: 700, enemyY: 360, roll: 1, t, slackX: 400 });
    expect(fitStrength([{ x: 640, y: 380 }, { x: 700, y: 360 }], W, H, build)).toBe(1);
    expect(fitStrength([{ x: -50, y: 380 }], W, H, build)).toBe(1);
  });
  it('見せ場は相手を中央へ寄せる(横)・縦のずらしは寄りの余りまで', () => {
    const W = 1280, H = 720;
    const p = buildCamPost({ W, H, drift: { k: 1, dx: 0 }, show: 1, enemyX: 1100, enemyY: 650, roll: 0, t: 1, slackX: 1000 });
    const q = mapPost(p, W, H, 1100, 650);
    expect(Math.abs(q.x - W / 2)).toBeLessThan(Math.abs(1100 - W / 2) * p.k);
    expect(Math.abs(p.dy)).toBeLessThanOrEqual((p.k - 1) * H / 2 + 1e-9);
    expect(p.k).toBeCloseTo(1 + FEEL_CAM.showZoom, 9);
  });
});
