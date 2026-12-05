// research/NEW_GUNS.md §2(塊弾)の純関数。§7-1「ゆっくり進んで触れている敵に当たり続け、最後は縮んで消える」。
// 社長指示2026-12-04「グラヴィティガンは貫通にして」=壁・ボスで止まらず寿命まで進む。
import { describe, it, expect } from 'vitest';
import {
  BLOB_RADIUS_PX, BLOB_SPEED_PX_PER_SEC, BLOB_TICK_MS, BLOB_LIFE_MS, BLOB_FADE_MS, BLOB_NUMBER_BATCH_MS,
  createBlobShot, stepBlobShot, isBlobExpired, isBlobFading, blobVisualScale, blobPushOut, blobPullStep, BLOB_PULL_RAMP_MS,
  accumulateBlobNumber, blobReachPx, BLOB_TICK_DAMAGE, type BlobNumberLedger, type BlobStepEnemy, type BlobShot,
  blobSheetFrame, BLOB_SHEET_FRAMES, BLOB_INTRO_FRAMES, BLOB_INTRO_FRAME_MS, BLOB_LOOP_FRAME_MS,
} from './blobShot';

const never = (): boolean => false;
const all = (): boolean => true;
const enemy = (id: string, cx: number, cy: number, w = 20, h = 20): BlobStepEnemy => ({ id, x: cx - w / 2, y: cy - h / 2, width: w, height: h });

const run = (ms: number, step: (gt: number, dt: number) => void, start = 0): void => {
  for (let t = start; t < start + ms; t += 16) step(t + 16, 0.016);
};

describe('進み方', () => {
  it('秒速110でゆっくり進む(撃ち出しの慣性ぶん少しだけ先へ・1秒で110〜125px)', () => {
    let b = createBlobShot('b', 0, 0, 1, 0, 0, 12);
    run(1000, (gt, dt) => { b = stepBlobShot(b, dt, gt, [], never, all).blob; });
    expect(b.x).toBeGreaterThan(BLOB_SPEED_PX_PER_SEC);
    expect(b.x).toBeLessThan(BLOB_SPEED_PX_PER_SEC + 15);
    expect(b.y).toBeCloseTo(0);
  });
  it('貫通: 壁/木/岩/建物に当たっても止まらず、寿命まで同じ道のりを進む(社長指示2026-12-04)', () => {
    let free = createBlobShot('f', 0, 0, 1, 0, 0, 12);
    let b = createBlobShot('b', 0, 0, 1, 0, 0, 12);
    const blocked = (r: { x: number; width: number }): boolean => r.x + r.width > 60;
    let stoppedSeen = 0;
    run(BLOB_LIFE_MS, (gt, dt) => {
      const r = stepBlobShot(b, dt, gt, [], blocked, all);
      if (r.stoppedNow) stoppedSeen++;
      b = r.blob;
      free = stepBlobShot(free, dt, gt, [], never, all).blob;
    });
    expect(stoppedSeen).toBe(0);
    expect(b.x).toBeCloseTo(free.x, 6);
    expect(b.x).toBeGreaterThan(blobReachPx() - 1);
  });
  it('貫通: 押せない敵(ボス・強個体)もすり抜け、すり抜ける間も200msごとに当たる(引き寄せはしない)', () => {
    let b = createBlobShot('b', 0, 0, 1, 0, 0, 12);
    const heavy = enemy('boss', 150, 0, 40, 60);
    const hitTimes: number[] = [];
    let pulled = false;
    let stopped = false;
    for (let gt = 16; gt <= BLOB_LIFE_MS; gt += 16) {
      const r = stepBlobShot(b, 0.016, gt, [heavy], never, () => false);
      b = r.blob;
      if (r.stoppedNow) stopped = true;
      if (r.pushes.length > 0) pulled = true;
      if (r.hitIds.includes('boss')) hitTimes.push(gt);
    }
    expect(stopped).toBe(false);
    expect(pulled).toBe(false);
    expect(b.x).toBeGreaterThan(heavy.x + heavy.width + BLOB_RADIUS_PX); // 向こう側へ抜けた
    // 触れている間(縁から縁まで約 26*2+40+余白 ≒ 96px ≒ 0.85秒)に 200msごとに当たり続ける。
    expect(hitTimes.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < hitTimes.length; i++) expect(hitTimes[i] - hitTimes[i - 1]).toBeLessThanOrEqual(BLOB_TICK_MS + 16);
  });
  it('当たった押せる敵は捕まえて、塊と一緒に動かしながら真ん中へじわじわ寄せる(社長指示2026-10-29)', () => {
    let b = { ...createBlobShot('b', 0, 0, 1, 0, 0, 12), bornAt: -1000 }; // 膨らみ切った塊
    const z = enemy('z', 20, -10, 20, 20); // 中心(30,0)=塊の縁に触れている
    let zx = z.x, zy = z.y;
    const d0 = Math.hypot(zx + 10 - b.x, zy + 10 - b.y);
    for (let gt = 0; gt <= 1500; gt += 16) {
      const r = stepBlobShot(b, 0.016, gt, [{ ...z, x: zx, y: zy }], never, all);
      b = r.blob;
      const p = r.pushes.find(x => x.id === 'z');
      if (p) { zx += p.dx; zy += p.dy; }
    }
    expect(b.captured?.z).toBeDefined();
    const d1 = Math.hypot(zx + 10 - b.x, zy + 10 - b.y);
    expect(d1).toBeLessThan(d0 * 0.3); // 真ん中まで寄った(塊は1.5秒で約170px進んでいる=連れて行かれた)
  });
  it('寄せる力は捕まえた直後は弱く、少しずつ強まる(慣性)・真ん中を越えない', () => {
    const a = blobPullStep(30, 0, 0, 0, 0.016, 0);
    const c = blobPullStep(30, 0, 0, 0, 0.016, BLOB_PULL_RAMP_MS);
    expect(Math.abs(a.dx)).toBeLessThan(Math.abs(c.dx));
    const z = blobPullStep(0.5, 0, 0, 0, 1, BLOB_PULL_RAMP_MS);
    expect(0.5 + z.dx).toBeGreaterThanOrEqual(-1e-9);
  });
  it('押せない敵(ボス・強個体)は捕まえない', () => {
    const b = { ...createBlobShot('b', 0, 0, 1, 0, 0, 12), bornAt: -1000 };
    const r = stepBlobShot(b, 0.016, 16, [enemy('boss', 20, -10, 20, 20)], never, () => false);
    expect(r.pushes).toEqual([]);
    expect(r.blob.captured?.boss).toBeUndefined();
  });
  it('中心が矩形に埋まっていても押し出す向きが決まる', () => {
    const p = blobPushOut(0, 0, BLOB_RADIUS_PX, { x: -5, y: -5, width: 10, height: 10 }, 1, 0);
    expect(p).not.toBeNull();
    expect(Math.hypot(p!.dx, p!.dy)).toBeGreaterThan(BLOB_RADIUS_PX);
  });
});

describe('ダメージの周期と寿命', () => {
  it('触れている敵に200msごと(最初は触れた瞬間)。寿命4秒の最後の0.4秒は当たらない', () => {
    let b = createBlobShot('b', 0, 0, 0, 0, 0, 12); // 向き0=その場に居る塊で数える
    const e = enemy('z', 10, 0);
    let hits = 0;
    let lastHitAt = -1;
    for (let gt = 0; gt < BLOB_LIFE_MS; gt += 4) {
      const r = stepBlobShot(b, 0.004, gt, [e], never, () => false);
      if (r.hitIds.includes('z')) { hits++; lastHitAt = gt; }
      b = r.blob;
    }
    const activeMs = BLOB_LIFE_MS - BLOB_FADE_MS;
    expect(hits).toBe(Math.ceil(activeMs / BLOB_TICK_MS));
    expect(lastHitAt).toBeLessThan(activeMs);
    expect(isBlobFading(b, activeMs)).toBe(true);
    expect(isBlobExpired(b, BLOB_LIFE_MS)).toBe(true);
  });
  it('出る時は膨らみ、最後は縮んで消える(大きさ0へ)', () => {
    const b = createBlobShot('b', 0, 0, 1, 0, 0, 12);
    expect(blobVisualScale(b, 0)).toBeLessThan(blobVisualScale(b, 300));
    expect(blobVisualScale(b, 1000)).toBeCloseTo(1);
    expect(blobVisualScale(b, BLOB_LIFE_MS - BLOB_FADE_MS / 2)).toBeLessThan(1);
    expect(blobVisualScale(b, BLOB_LIFE_MS)).toBeCloseTo(0);
  });
});

describe('ダメージの数字は同じ敵に600msごと', () => {
  it('最初は即出し、以後は600msぶんまとめて出す', () => {
    const ledger: BlobNumberLedger = new Map();
    expect(accumulateBlobNumber(ledger, 'z', 12, 0)).toBe(12);
    expect(accumulateBlobNumber(ledger, 'z', 12, 200)).toBeNull();
    expect(accumulateBlobNumber(ledger, 'z', 12, 400)).toBeNull();
    expect(accumulateBlobNumber(ledger, 'z', 12, BLOB_NUMBER_BATCH_MS)).toBe(36);
    expect(accumulateBlobNumber(ledger, 'y', 5, BLOB_NUMBER_BATCH_MS)).toBe(5); // 敵ごとに別
  });
  it('品質監査2巡目#3: 1回9.5でも数字は整数・端数は持ち越して合計は実ダメージと一致', () => {
    expect(BLOB_TICK_DAMAGE).toBe(9.5);
    const ledger: BlobNumberLedger = new Map();
    let shownSum = 0, realSum = 0;
    for (let t = 0; t <= 6000; t += 200) {
      realSum += BLOB_TICK_DAMAGE;
      const v = accumulateBlobNumber(ledger, 'z', BLOB_TICK_DAMAGE, t);
      if (v !== null) { expect(Number.isInteger(v)).toBe(true); shownSum += v; }
    }
    expect(Math.abs(realSum - shownSum)).toBeLessThan(BLOB_TICK_DAMAGE * 3 + 1); // 最後のまとめ前の残りだけ
  });
});

describe('品質監査#10: 当たりと絵の大きさを揃える', () => {
  it('出てすぐ(180ms)は当たりも絵と同じく小さい', () => {
    const b = createBlobShot('b', 0, 0, 1, 0, 0, 10);
    // 半径26なら当たる距離だが、出た瞬間の小さい塊には当たらない。
    const r = stepBlobShot(b, 0, 0, [enemy('z', 30, 0, 10, 10)], never, all);
    expect(r.hitIds).toEqual([]);
  });
  it('消える0.4秒は、引き寄せない・止まらない', () => {
    const b = { ...createBlobShot('b', 0, 0, 1, 0, 0, 10), nextTickAt: 1e9 };
    const gt = BLOB_LIFE_MS - BLOB_FADE_MS + 50;
    const r = stepBlobShot(b, 0.016, gt, [enemy('z', 5, 0), enemy('boss', 8, 0)], () => true, e => e.id === 'z');
    expect(r.pushes).toEqual([]);
    expect(r.stoppedNow).toBe(false);
  });
});

describe('品質監査#3: 射程=消え始めるまでに進める道のり(約404px)', () => {
  it('blobReachPx は約404px', () => {
    expect(blobReachPx()).toBeGreaterThan(400);
    expect(blobReachPx()).toBeLessThan(408);
  });
});

describe('塊弾の弾の絵のコマ(blobSheetFrame・社長支給2026-10-28「最後の3コマをループ」)', () => {
  it('撃ち出しの7コマを1回だけ順に出し、その後は最後の3コマをループする', () => {
    const intro = BLOB_INTRO_FRAMES * BLOB_INTRO_FRAME_MS;
    for (let k = 0; k < BLOB_INTRO_FRAMES; k++) expect(blobSheetFrame(k * BLOB_INTRO_FRAME_MS)).toBe(k);
    const loop = [0, 1, 2, 3, 4, 5].map(i => blobSheetFrame(intro + i * BLOB_LOOP_FRAME_MS));
    expect(loop).toEqual([7, 8, 9, 7, 8, 9]);
    expect(blobSheetFrame(BLOB_LIFE_MS)).toBeGreaterThanOrEqual(BLOB_INTRO_FRAMES);
    expect(blobSheetFrame(BLOB_LIFE_MS)).toBeLessThan(BLOB_SHEET_FRAMES);
  });
});

describe('★武器の技「ブラックホール」(留まる塊・research/WEAPON_TECHNIQUES.md §2)', () => {
  const hold = { ox: 0, oy: 0, travelPx: 100, travelMs: 260, lifeMs: 3000, pullRadius: 160, pullMult: 2 };
  const mk = (): BlobShot => ({ ...createBlobShot('h', 0, 0, 1, 0, 0, 9.5), hold });
  it('減速しながら前へ出て、そこに留まる・寿命は自分の長さ', () => {
    let b = mk();
    run(1000, (gt, dt) => { b = stepBlobShot(b, dt, gt, [], never, all).blob; });
    expect(b.x).toBeCloseTo(100, 3);
    expect(b.y).toBe(0);
    expect(isBlobExpired(b, 2999)).toBe(false);
    expect(isBlobExpired(b, 3000)).toBe(true);
    expect(isBlobFading(b, 3000 - BLOB_FADE_MS)).toBe(true);
  });
  it('引き寄せの半径(中心から160)の中の押せる敵を捕まえ、塊弾より強く寄せる', () => {
    let b = mk();
    run(300, (gt, dt) => { b = stepBlobShot(b, dt, gt, [], never, all).blob; });
    const e = enemy('a', 100 + 150, 0);
    const r = stepBlobShot(b, 0.016, 316, [e], never, all);
    expect(r.blob.captured?.a).toBe(316);
    const far = stepBlobShot(b, 0.016, 316, [enemy('z', 100 + 200, 0)], never, all);
    expect(far.blob.captured?.z).toBeUndefined();
    // 同じ距離・同じ捕まえてからの時間なら、倍率2で2倍寄る
    expect(blobPullStep(150, 0, 0, 0, 0.016, 1000, 0, 0, 2).dx).toBeCloseTo(blobPullStep(150, 0, 0, 0, 0.016, 1000).dx * 2);
  });
});
