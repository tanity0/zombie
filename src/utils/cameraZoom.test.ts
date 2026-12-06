import { describe, it, expect } from 'vitest';
import {
  bossCameraLeadX, BOSS_LEAD_X_TARGET_SCREEN_FRAC, BOSS_LEAD_X_PLAYER_EDGE_FRAC,
  aabbGapDistance, bossDistanceZoomTarget, bossDistanceZoomTarget as bossDistanceZoomTargetReal, bossZoomClassFor, contextZoomTarget, isLargeForZoom,
  isPointInZoomedViewport, zoomCompensatedWorldDistance, zoomedViewportBounds,
  BOSS_DISTANCE_ZOOM_FAR_PX, BOSS_DISTANCE_ZOOM_MID_PX, BOSS_DISTANCE_ZOOM_MIN, BOSS_DISTANCE_ZOOM_NEAR_PX,
  BOSS_ZOOM_PROFILES, BOSS_ZOOM_NEAR, BOSS_ZOOM_MID, CONTEXT_ZOOM_MIN, BOSS_ZOOM_MIN, ZOOM_MIN_ABS,
  CONTEXT_ZOOM_COUNT_FLOOR, CONTEXT_ZOOM_COUNT_CEIL,
  runZoomTarget, RUN_ZOOM_MIN, RUN_ZOOM_START_MS,
  BOSS_FRAME_PULL_MAX_ZOOM, type BossFramingInput, type BossFramingTuning,
} from './cameraZoom';

describe('cameraZoom — context zoom target', () => {
  it('does not zoom out up to the floor count', () => {
    expect(contextZoomTarget(0, false)).toBe(1);
    expect(contextZoomTarget(CONTEXT_ZOOM_COUNT_FLOOR, false)).toBe(1);
  });

  it('zooms out linearly above the floor, reaching the min at the ceiling', () => {
    expect(contextZoomTarget(CONTEXT_ZOOM_COUNT_CEIL, false)).toBeCloseTo(CONTEXT_ZOOM_MIN, 6);
    const mid = contextZoomTarget(Math.round((CONTEXT_ZOOM_COUNT_FLOOR + CONTEXT_ZOOM_COUNT_CEIL) / 2), false);
    expect(mid).toBeLessThan(1);
    expect(mid).toBeGreaterThan(CONTEXT_ZOOM_MIN);
    // monotonic in count
    expect(contextZoomTarget(15, false)).toBeLessThan(contextZoomTarget(10, false));
    // never below the min even past the ceiling
    expect(contextZoomTarget(40, false)).toBe(CONTEXT_ZOOM_MIN);
  });

  // v0.25.2413(社長指示「ボス戦はもう少し引けます?」): ボス戦だけ BOSS_ZOOM_MIN まで深く引く。
  // 体数ドリブンの引き(CONTEXT_ZOOM_MIN)は据え置きなので、両者が別の値であることも固定しておく
  // (同じ値に戻ると「ボス戦だけ深く」という意図が黙って消える)。
  it('a large enemy forces the boss zoom-out regardless of count', () => {
    expect(contextZoomTarget(1, true)).toBe(BOSS_ZOOM_MIN);
    expect(contextZoomTarget(0, true)).toBe(BOSS_ZOOM_MIN);
    expect(BOSS_ZOOM_MIN).toBeLessThan(CONTEXT_ZOOM_MIN);
    // 安全マージンの基準は「一番引いた時」でなければならない(背景の隙間/敵の消失を防ぐ)。
    expect(ZOOM_MIN_ABS).toBe(Math.min(CONTEXT_ZOOM_MIN, BOSS_ZOOM_MIN, BOSS_DISTANCE_ZOOM_MIN));
  });

  it('large-type set = reaper/giantbat/hidden bosses/hunter (not pumpkin/screamer)', () => {
    for (const t of ['reaper', 'giantbat', 'mimir', 'jormungand', 'skadi', 'hunter']) expect(isLargeForZoom(t)).toBe(true);
    for (const t of ['pumpkin', 'screamer', 'zombie', 'bat', 'plant']) expect(isLargeForZoom(t)).toBe(false);
  });

  it('uses size classes and treats story giantbats as giant bosses', () => {
    // v0.25.2947(社長指示): 足元=等倍1.0 / 中=1.7倍引き / 遠=体格別(giant 0.40=2.5倍引き)。
    expect(BOSS_ZOOM_NEAR).toBe(1.0);
    expect(BOSS_ZOOM_MID).toBeCloseTo(1 / 1.7, 6);
    expect(BOSS_ZOOM_PROFILES).toEqual({
      compact: { near: BOSS_ZOOM_NEAR, mid: BOSS_ZOOM_MID, far: 0.48 },
      standard: { near: BOSS_ZOOM_NEAR, mid: BOSS_ZOOM_MID, far: 0.44 },
      giant: { near: BOSS_ZOOM_NEAR, mid: BOSS_ZOOM_MID, far: 0.40 },
    });
    expect(bossZoomClassFor('idol')).toBe('compact');
    expect(bossZoomClassFor('miguel')).toBe('compact');
    expect(bossZoomClassFor('thor')).toBe('standard');
    expect(bossZoomClassFor('giantbat')).toBe('standard');
    expect(bossZoomClassFor('giantbat', true)).toBe('giant');
    expect(bossZoomClassFor('jormungand')).toBe('giant');
  });

  // PACING_PUZZLE.md §6.38 v6 B-5(賞金首): ズームクラスはstandardのまま(giant/compact登録なし)。
  it('賞金首4型はstandard(giant/compactへ登録していないことの確認)', () => {
    for (const t of ['bounty-ranged', 'bounty-melee', 'bounty-balance', 'bounty-maiko'] as const) {
      expect(bossZoomClassFor(t), t).toBe('standard');
    }
  });

  it('足元=等倍、そこから最深まで距離に比例した一直線(v0.25.3013・社長指示「常に一定に離れていく」)', () => {
    // 2026-12-03: 距離の曲線そのもの(引きの床・縦の収まりを外した合成)を見る。今の式は、向きの分からない呼び方(framing 無し)では
    // 横扱い=引きの床(BOSS_FRAME_PULL_FLOOR)で止まる(下の最後の行)。
    const profile = BOSS_ZOOM_PROFILES.giant;
    // 2026-12-05: ボスを収めるための引きの最大(BOSS_FRAME_PULL_MAX_ZOOM=1/1.4)も外して曲線そのものを見る。
    const T = { ...BOSS_FRAMING_TUNING, pullFloor: 0, vertFit: false, pullMaxZoom: 0 };
    const bossDistanceZoomTarget = (t: 'jormungand', d: number) => bossDistanceZoomTargetReal(t, d, false, undefined, T);
    // 今の式は引きの床(0.62)より浅い引きの最大(1/1.4)で止まる。
    expect(bossDistanceZoomTargetReal('jormungand', 99999)).toBeCloseTo(BOSS_FRAME_PULL_MAX_ZOOM, 6);
    const lin = (d: number) => BOSS_ZOOM_NEAR + (profile.far - BOSS_ZOOM_NEAR)
      * Math.min(1, (d - BOSS_DISTANCE_ZOOM_NEAR_PX) / (BOSS_DISTANCE_ZOOM_FAR_PX - BOSS_DISTANCE_ZOOM_NEAR_PX));
    expect(bossDistanceZoomTarget('jormungand', 0)).toBe(BOSS_ZOOM_NEAR);
    expect(bossDistanceZoomTarget('jormungand', BOSS_DISTANCE_ZOOM_NEAR_PX)).toBe(BOSS_ZOOM_NEAR);
    expect(bossDistanceZoomTarget('jormungand', BOSS_DISTANCE_ZOOM_MID_PX)).toBeCloseTo(lin(BOSS_DISTANCE_ZOOM_MID_PX), 6);
    expect(bossDistanceZoomTarget('jormungand', BOSS_DISTANCE_ZOOM_FAR_PX)).toBeCloseTo(profile.far, 6);
    expect(bossDistanceZoomTarget('jormungand', 99999)).toBeCloseTo(profile.far, 6);
    // ★勾配が一定(=「グイッ」が無い): NEAR〜FARの等間隔サンプルの差分が全て等しい
    const step = 100;
    const d0 = bossDistanceZoomTarget('jormungand', 300) - bossDistanceZoomTarget('jormungand', 300 + step);
    for (let d = 300; d + step <= BOSS_DISTANCE_ZOOM_FAR_PX; d += step) {
      const diff = bossDistanceZoomTarget('jormungand', d) - bossDistanceZoomTarget('jormungand', d + step);
      expect(diff).toBeCloseTo(d0, 9);
    }
    // 全域で単調(引きは増える一方)
    let prev = bossDistanceZoomTarget('jormungand', 0);
    for (let d = 50; d <= 1400; d += 50) {
      const z = bossDistanceZoomTarget('jormungand', d);
      expect(z).toBeLessThanOrEqual(prev + 1e-9);
      prev = z;
    }
  });

  it('uses body-edge distance for wide bosses', () => {
    const player = { x: 100, y: 100, width: 20, height: 20 };
    expect(aabbGapDistance(player, { x: 120, y: 90, width: 500, height: 80 })).toBe(0);
    expect(aabbGapDistance(player, { x: 170, y: 100, width: 500, height: 80 })).toBe(50);
    expect(aabbGapDistance(player, { x: 150, y: 150, width: 500, height: 80 })).toBeCloseTo(Math.hypot(30, 30));
  });

  it('expands visual world distances so zoomed screen distances stay constant', () => {
    expect(zoomCompensatedWorldDistance(70, 1)).toBe(70);
    expect(zoomCompensatedWorldDistance(70, 0.7)).toBe(100);
    expect(zoomCompensatedWorldDistance(220, 0.58) * 0.58).toBeCloseTo(220, 6);
    expect(zoomCompensatedWorldDistance(70, 1.2)).toBe(70);
    expect(zoomCompensatedWorldDistance(70, 0)).toBe(70);
  });

  it('expands offscreen bounds by the same zoom ratio', () => {
    const camera = { x: 100, y: 200 };
    const viewport = { width: 400, height: 700 };
    const b = zoomedViewportBounds(camera, viewport, 0.5, 50);
    expect(b).toEqual({ left: -200, top: -250, right: 800, bottom: 1350 });
    expect(isPointInZoomedViewport(790, 1340, camera, viewport, 0.5, 50)).toBe(true);
    expect(isPointInZoomedViewport(801, 1340, camera, viewport, 0.5, 50)).toBe(false);
  });

  it('combines crowd, large-enemy and distance boss targets by deepest pull', () => {
    expect(contextZoomTarget(0, false, 0.66)).toBe(0.66);
    expect(contextZoomTarget(0, true, 0.62)).toBe(0.62);
    expect(contextZoomTarget(CONTEXT_ZOOM_COUNT_CEIL, false, 0.9)).toBe(CONTEXT_ZOOM_MIN);
  });
});

// v0.25.2954: フレーミング項(社長指示「早めに引き判定に入り、できるだけ被写体を捉え続ける」)。
import {
  bossFramingZoom, bossVisibilityZoomX, BOSS_FRAME_EDGE_MARGIN_PX, BOSS_FRAME_EDGE_MARGIN_X_PX, BOSS_FRAME_BAND_H_FRAC,
  BOSS_FRAME_FAR_HALF_FRAC, BOSS_FRAME_FULL_HALF_PX, bossFramedHalfW, BOSS_FRAME_PULL_FLOOR, BOSS_FRAMING_TUNING, BOSS_LEGACY_FRAMING_TUNING, BOSS_ZOOM_PROFILES as PROFILES2,
  bossFitZoom, BOSS_ZOOM_IN_MAX, BOSS_FRAME_TOP_AVAIL_FRAC,
} from './cameraZoom';

describe('bossFramingZoom (被写体を画面内に保つ要求ズーム)', () => {
  const vp = { width: 800, height: 600 };
  it('縦=帯基準で全量/横=先読み予算込みの要求(v0.25.3066・社長報告「横が画面外」対応)', () => {
    // 縦は「見える帯(画面高×0.45)」の半径で全量を測る=上下に逃げられたら素直に引く
    const bandHalf = (vp.height * BOSS_FRAME_BAND_H_FRAC) / 2;
    expect(bossFramingZoom(0, 500, vp)).toBeCloseTo((bandHalf - BOSS_FRAME_EDGE_MARGIN_PX) / 500, 6);
    // 横は可視条件 |dx|·z ≤ (1−PLAYER_EDGE)·W − margin をそのまま要求にする。
    // 旧「半分+MID床」は退役済みパン(bossViewBiasX)前提で、横に離れるとボスが画面外に残った。
    const xBudget = (1 - BOSS_LEAD_X_PLAYER_EDGE_FRAC) * vp.width - BOSS_FRAME_EDGE_MARGIN_X_PX;
    expect(bossFramingZoom(2000, 0, vp)).toBeCloseTo(xBudget / 2000, 6);
    // 横500pxなら引き不要(寄せ(bossCameraLeadX)が担う)
    expect(bossFramingZoom(500, 0, vp)).toBeGreaterThan(1);
  });
  it('横の可視条件は重みで薄めない=中距離でもボスが画面内に残る(v0.25.3067回帰)', () => {
    // 社長報告2回目「城ボス程度だとまったく画面内に入ってない」の再現条件。
    // 縦持ち390×844・横400px離れ・体の大きいボス(=AABBの隙間384pxで重みwが飽和しない)。
    const phone = { width: 390, height: 844 };
    const need = bossVisibilityZoomX(400, phone.width);
    const z = bossDistanceZoomTarget('mimir', 384, false, { dxCenter: 400, dyCenter: 0, viewport: phone });
    expect(z).toBeCloseTo(need, 6);
    // ★不変条件: この目標ズームでボスの中心が画面内(右余白の内側)に居る。
    // ボス画面X = プレイヤー位置(0.28W) + dx·z ≤ W − 余白。
    const bossScreenX = BOSS_LEAD_X_PLAYER_EDGE_FRAC * phone.width + 400 * z;
    expect(bossScreenX).toBeLessThanOrEqual(phone.width - BOSS_FRAME_EDGE_MARGIN_X_PX + 1e-6);
  });
  it('横の硬い上限はNEAR境界をまたいでも段差にならない(|dx|の連続関数)', () => {
    // NEAR帯にも同じ上限を掛けるので、境界の内外で目標が飛ばない(=ズームのポンピングが出ない)。
    const phone = { width: 390, height: 844 };
    const inside = bossDistanceZoomTarget('mimir', 180, false, { dxCenter: 420, dyCenter: 0, viewport: phone });
    const outside = bossDistanceZoomTarget('mimir', 181, false, { dxCenter: 420, dyCenter: 0, viewport: phone });
    expect(Math.abs(inside - outside)).toBeLessThan(0.01);
  });
  it('足元で真横に居ない限り横の上限は効かない(2026-12-01〜 足元は等倍で止めず、収まる所=上限 BOSS_ZOOM_IN_MAX まで寄る)', () => {
    const phone = { width: 390, height: 844 };
    const fr = { dxCenter: 120, dyCenter: 0, viewport: phone };
    // 従来の式(fitIn なし)=等倍(v0.25.2947「足元では等倍」の事実)。
    expect(bossDistanceZoomTarget('mimir', 100, false, fr, { ...BOSS_FRAMING_TUNING, fitIn: false })).toBe(1.0);
    // 今の式=収まる所まで寄る(この入力は絵の寸法を持たない=横の上限だけ)。
    expect(bossDistanceZoomTarget('mimir', 100, false, fr)).toBe(BOSS_ZOOM_IN_MAX);
  });
  it('横に遠く離れたボスは引きの床(BOSS_FRAME_PULL_FLOOR)で止まる=それ以上は画面の外へ出てよい(2026-12-03・社長「結構離れても捉えようとするので広大」)', () => {
    // 縦持ち実機相当(390×844)・横800px離れ: 収めるには約0.3まで引く必要があるが、床で止まる(縦と同じ深さ)。
    // 事実: v0.25.3066〜2026-12-02 は体格の床(far=0.40)まで引いて捉えていた。従来の式(帰巣・射程)は今も 0.40 まで。
    const phone = { width: 390, height: 844 };
    // 2026-12-05: 引きの最大(1/1.4)が床(0.62)より浅いので、今はそちらで止まる。
    const deep = bossDistanceZoomTarget('mimir', 700, false, { dxCenter: 800, dyCenter: 0, viewport: phone });
    expect(deep).toBeCloseTo(BOSS_FRAME_PULL_MAX_ZOOM, 6);
    expect(bossDistanceZoomTarget('mimir', 700, false, { dxCenter: 800, dyCenter: 0, viewport: phone }, { ...BOSS_FRAMING_TUNING, pullMaxZoom: 0 })).toBeCloseTo(BOSS_FRAME_PULL_FLOOR, 6);
    const legacy = bossDistanceZoomTarget('mimir', 700, false, { dxCenter: 800, dyCenter: 0, viewport: phone }, BOSS_LEGACY_FRAMING_TUNING);
    expect(legacy).toBeCloseTo(PROFILES2.giant.far, 6);
  });
  it('近距離(足元の等倍帯)ではフレーミング項で引かない(寄りは収まる所まで)', () => {
    // 直接のbossFramingZoomは帯基準で1未満になり得るが、bossDistanceZoomTargetのNEAR帯+ブレンドが守る
    const fr = { dxCenter: 0, dyCenter: 120, viewport: vp };
    expect(bossDistanceZoomTarget('mimir', 100, false, fr, { ...BOSS_FRAMING_TUNING, fitIn: false })).toBe(1.0);
    expect(bossDistanceZoomTarget('mimir', 100, false, fr)).toBeCloseTo(Math.max(1, Math.min(BOSS_ZOOM_IN_MAX, bossFitZoom(fr))), 9);
  });
  it('bossDistanceZoomTargetはフレーミング要求とアンカーの引きが強い方を採り、床(far)を割らない', () => {
    const far = PROFILES2.giant.far; // 2026-12-03: 縦の要求は引きの床(横だけ)より深く引いてよい=床は体格の床のまま
    // 2026-12-05: 引きの最大(BOSS_FRAME_PULL_MAX_ZOOM)を外した合成を見る(上限そのものは別の describe)。
    const bossDistanceZoomTarget = (t: 'mimir', d: number, s = false, f?: BossFramingInput, tu: BossFramingTuning = BOSS_FRAMING_TUNING) =>
      bossDistanceZoomTargetReal(t, d, s, f, { ...tu, pullMaxZoom: 0 });
    // 縦600離れ(gap500相当・w=1): 帯基準の全量要求((135-40)/600? → (270-40)/600=0.383)が
    // アンカー(mid=0.588)より強い→そちら(床farでクランプ)
    const bandHalf2 = (vp.height * BOSS_FRAME_BAND_H_FRAC) / 2;
    const pulled = bossDistanceZoomTarget('mimir', 500, false, { dxCenter: 0, dyCenter: 600, viewport: vp });
    expect(pulled).toBeCloseTo(Math.max(far, (bandHalf2 - BOSS_FRAME_EDGE_MARGIN_PX) / 600), 6);
    // 横600離れ: 横の要求(予算536/600≈0.89)はアンカーより弱い→アンカー(直線カーブ・v0.25.3013)のまま
    const linMid = 1 + (far - 1)
      * ((500 - BOSS_DISTANCE_ZOOM_NEAR_PX) / (BOSS_DISTANCE_ZOOM_FAR_PX - BOSS_DISTANCE_ZOOM_NEAR_PX));
    // (2026-12-01〜 収まる所までの寄り=fitIn は外して、従来の合成だけを見る。fitIn の時は max(これ, 収まる所))
    const noFit = { ...BOSS_FRAMING_TUNING, fitIn: false };
    const pulledX = bossDistanceZoomTarget('mimir', 500, false, { dxCenter: 600, dyCenter: 0, viewport: vp }, noFit);
    expect(pulledX).toBeCloseTo(linMid, 6);
    const frX = { dxCenter: 600, dyCenter: 0, viewport: vp };
    expect(bossDistanceZoomTarget('mimir', 500, false, frX)).toBeCloseTo(Math.max(linMid, Math.min(BOSS_ZOOM_IN_MAX, bossFitZoom(frX))), 9);
    // 超遠距離でも床=farで止まる
    expect(bossDistanceZoomTarget('mimir', 2000, false, { dxCenter: 0, dyCenter: 2200, viewport: vp })).toBe(far);
    // 足元(NEAR以内)は従来の式なら等倍(社長裁定v0.25.2947)。縦に400離れていれば収まる所も1未満=今の式でも等倍
    expect(bossDistanceZoomTarget('mimir', 100, false, { dxCenter: 0, dyCenter: 400, viewport: vp })).toBe(1.0);
    // v0.25.2964: NEAR境界のすぐ外ではフレーミング項がほぼ効かない=境界の段差が無い(連続)
    const nearEdge = bossDistanceZoomTarget('mimir', 181, false, { dxCenter: 0, dyCenter: 480, viewport: vp }, noFit);
    const anchorOnly = bossDistanceZoomTarget('mimir', 181);
    expect(Math.abs(nearEdge - anchorOnly)).toBeLessThan(0.01);
    // framing無し(従来呼び出し)も同じ直線カーブ(v0.25.3013)
    expect(bossDistanceZoomTarget('mimir', 500)).toBeCloseTo(linMid, 6);
  });
});

// §6.37 v6(v0.25.2994): 引き連動のカメラ下げ(上下の地面幅を揃える・社長指示2026-08-07)。
import { zoomCameraDownFrac, CAMERA_HORIZON_FRAC } from './cameraZoom';

describe('zoomCameraDownFrac — 引きで上下の地面幅を揃えるカメラ下げ', () => {
  it('等倍(zoom>=1)では従来の下げ量そのまま=構図不変(恒等)', () => {
    expect(zoomCameraDownFrac(0.08, 1)).toBe(0.08);
    expect(zoomCameraDownFrac(0.16, 1.2)).toBe(0.16);
  });
  it('従来値を下回らない(max合成)=浅い引きで急に構図が変わらない', () => {
    for (const z of [0.99, 0.9, 0.8, 0.6, ZOOM_MIN_ABS]) {
      expect(zoomCameraDownFrac(0.16, z)).toBeGreaterThanOrEqual(0.16);
    }
  });
  it('引きが深いほど単調に増える', () => {
    let prev = 0;
    for (const z of [0.9, 0.8, 0.7, 0.6, 0.5, ZOOM_MIN_ABS]) {
      const v = zoomCameraDownFrac(0.08, z);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
  it('等式: 地平線支点でプレイヤー画面比が(地平線+下端)/2に一致する下げ量になっている', () => {
    // p(z) = (0.5+off)·z + f·(1-z) が (1+f)/2 に一致(off=均衡項が勝つ深さで)。
    for (const z of [0.6, 0.5, ZOOM_MIN_ABS]) {
      const off = zoomCameraDownFrac(0, z); // base=0で均衡項そのもの
      const p = (0.5 + off) * z + CAMERA_HORIZON_FRAC * (1 - z);
      expect(p).toBeCloseTo((1 + CAMERA_HORIZON_FRAC) / 2, 6);
    }
  });
  it('最深(ZOOM_MIN_ABS)より深い値を渡してもそこで頭打ち', () => {
    expect(zoomCameraDownFrac(0.08, 0.1)).toBeCloseTo(zoomCameraDownFrac(0.08, ZOOM_MIN_ABS), 9);
  });
});

// §6.37 v7→v0.25.3002: 縦のボスカメラ先読み。北=「ボスを目標画面高さへ引き込む」方式
// (社長報告「まだボスが上の被写体深度の中にいるのが基準になっちゃってる」対応)。
// v0.25.3022(社長裁定「1」): 南も北と対称の目標ライン方式へ。
import {
  bossCameraLeadY, BOSS_LEAD_TARGET_SCREEN_FRAC,
  BOSS_LEAD_PLAYER_MAX_FRAC, BOSS_LEAD_SOUTH_TARGET_SCREEN_FRAC, BOSS_LEAD_PLAYER_MIN_FRAC,
} from './cameraZoom';

// v0.25.3081(社長指示「この飛んでくる刃は画面内に収めたいので、この技の時は距離に関わらず引きにして」)
import { bossWideShotZoom, BOSS_WIDE_SHOT_ZOOM } from './cameraZoom';

describe('bossWideShotZoom — 技で決まる引き(距離に関わらず)', () => {
  it('刃を撒く技の間だけ引く(スカジの氷刃は溜めから・ラフィの骨刃)', () => {
    expect(bossWideShotZoom('skadi', 'skadi-blade-windup')).toBe(BOSS_WIDE_SHOT_ZOOM);
    expect(bossWideShotZoom('skadi', 'skadi-blade')).toBe(BOSS_WIDE_SHOT_ZOOM);
    expect(bossWideShotZoom('rafi', 'bone')).toBe(BOSS_WIDE_SHOT_ZOOM);
    for (const st of ['firering-retreat', 'firering-orbit', 'firering-recover']) expect(bossWideShotZoom('uri', st)).toBe(BOSS_WIDE_SHOT_ZOOM);
    expect(bossWideShotZoom('uri', 'sweep')).toBeNull();
    // 炎輪の炎が燃えている間は、技が終わっても引いたまま
    expect(bossWideShotZoom('uri', 'chase', true)).toBe(BOSS_WIDE_SHOT_ZOOM);
    expect(bossWideShotZoom('uri', 'chase', false)).toBeNull();
    expect(bossWideShotZoom('miguel', 'chase', true)).toBeNull();
  });
  it('それ以外の技/状態では効かない(通常の距離カーブのまま)', () => {
    expect(bossWideShotZoom('skadi', 'skadi-ice')).toBeNull();
    expect(bossWideShotZoom('skadi', 'chase')).toBeNull();
    expect(bossWideShotZoom('rafi', 'jump-attack')).toBeNull();
    expect(bossWideShotZoom('skadi', undefined)).toBeNull();
  });
  it('★型は違うが同名の状態を持つボスに漏れない(ボスの種類でも絞っている)', () => {
    // 'bone' はラフィ専用の状態名。将来ほかのボスが同名を使っても巻き込まれない。
    expect(bossWideShotZoom('thor', 'bone')).toBeNull();
    expect(bossWideShotZoom('mimir', 'skadi-blade')).toBeNull();
  });
  it('距離カーブより深い引き(=近くても引く)であること', () => {
    expect(BOSS_WIDE_SHOT_ZOOM).toBeLessThan(1);
    expect(BOSS_WIDE_SHOT_ZOOM).toBeGreaterThanOrEqual(ZOOM_MIN_ABS); // 監査済みの床は割らない
  });
});

describe('bossCameraLeadY — ボス方向への縦カメラ先読み(南北とも目標ライン方式)', () => {
  const H = 800;
  const pBal = (1 + CAMERA_HORIZON_FRAC) / 2;
  it('南でもボスが既に目標ラインより上に映る近さなら寄せない(0)、dy=0も0', () => {
    // bossBase = pBal·H + dy·z < 南目標ライン → wantShift>0 → 0にクランプ
    const dySmall = ((BOSS_LEAD_SOUTH_TARGET_SCREEN_FRAC - pBal) * H) * 0.5; // 必要距離の半分
    expect(bossCameraLeadY(dySmall, H, 1)).toBe(0);
    expect(bossCameraLeadY(0, H, 1)).toBeCloseTo(0, 9);
  });
  it('南の中距離ではボスがちょうど南目標ラインに来る負のシフトを返す', () => {
    for (const z of [1, 0.7, ZOOM_MIN_ABS]) {
      const dy = ((BOSS_LEAD_SOUTH_TARGET_SCREEN_FRAC - pBal) * H) * 1.6 / z; // 上限内に収まる遠さ
      const shift = bossCameraLeadY(dy, H, z);
      expect(shift).toBeLessThan(0);
      const bossScreen = pBal * H + dy * z + shift * z;
      const minShift = (BOSS_LEAD_PLAYER_MIN_FRAC - pBal) * H;
      const want = BOSS_LEAD_SOUTH_TARGET_SCREEN_FRAC * H - (pBal * H + dy * z);
      if (want >= minShift) expect(bossScreen).toBeCloseTo(BOSS_LEAD_SOUTH_TARGET_SCREEN_FRAC * H, 4);
    }
  });
  it('南の超遠距離はプレイヤー上限(画面比0.50)でクランプされる', () => {
    for (const z of [1, ZOOM_MIN_ABS]) {
      const minShift = (BOSS_LEAD_PLAYER_MIN_FRAC - pBal) * H; // 負
      expect(bossCameraLeadY(100000, H, z)).toBeCloseTo(minShift / z, 4);
    }
  });
  it('北でもボスが既に目標ラインより下に映る近さなら寄せない(0)', () => {
    // dy·z が目標ラインとの差より小さい: bossBase = pBal·H + dy·z > T·H → S<0 → 0
    const dySmall = -((pBal - BOSS_LEAD_TARGET_SCREEN_FRAC) * H) * 0.5; // 必要距離の半分
    expect(bossCameraLeadY(dySmall, H, 1)).toBe(0);
  });
  it('北の中距離ではボスがちょうど目標画面高さに来るシフトを返す', () => {
    for (const z of [1, 0.7, ZOOM_MIN_ABS]) {
      const dy = -(0.5 * H) / z; // 画面0.5H分の北距離(クランプ内に収まる範囲)
      const lead = bossCameraLeadY(dy, H, z);
      const bossScreen = pBal * H + dy * z + lead * z;
      // クランプに掛からなければ厳密に目標ライン
      const maxShift = (BOSS_LEAD_PLAYER_MAX_FRAC - pBal) * H;
      const want = BOSS_LEAD_TARGET_SCREEN_FRAC * H - (pBal * H + dy * z);
      if (want <= maxShift) expect(bossScreen).toBeCloseTo(BOSS_LEAD_TARGET_SCREEN_FRAC * H, 4);
    }
  });
  it('北の超遠距離はプレイヤー下限(画面高比)でクランプされる', () => {
    for (const z of [1, ZOOM_MIN_ABS]) {
      const maxShift = (BOSS_LEAD_PLAYER_MAX_FRAC - pBal) * H;
      expect(bossCameraLeadY(-100000, H, z)).toBeCloseTo(maxShift / z, 4);
    }
  });
  it('最深より深いzoomを渡してもZOOM_MIN_ABSで頭打ち', () => {
    expect(bossCameraLeadY(-100000, H, 0.1)).toBeCloseTo(
      bossCameraLeadY(-100000, H, ZOOM_MIN_ABS), 6);
  });
});

import { springSmoothZoom, BOSS_DISTANCE_ZOOM_TAU, BOSS_ZOOM_SPRING_OMEGA } from './cameraZoom';

describe('springSmoothZoom — 距離ズームの臨界減衰バネ追従(案2+慣性・v0.25.3019)', () => {
  const stepMany = (z0: number, target: number, seconds: number, dt = 1 / 60) => {
    let z = z0, v = 0;
    for (let t = 0; t < seconds; t += dt) {
      const r = springSmoothZoom(z, v, target, dt);
      z = r.z; v = r.v;
    }
    return { z, v };
  };

  it('静止目標へ収束する', () => {
    const r = stepMany(1.0, 0.4, 2.0);
    expect(r.z).toBeCloseTo(0.4, 3);
    expect(Math.abs(r.v)).toBeLessThan(0.01);
  });

  it('臨界減衰=静止状態からのステップでオーバーシュートしない', () => {
    let z = 1.0, v = 0;
    for (let i = 0; i < 300; i++) {
      const r = springSmoothZoom(z, v, 0.4, 1 / 60);
      z = r.z; v = r.v;
      expect(z).toBeGreaterThanOrEqual(0.4 - 1e-9);
    }
  });

  it('等速で動く目標への定常遅れが1次イージング(τ=0.45s)より小さい=直結寄り', () => {
    // 目標がボス後退相当で毎秒0.2ずつ引き方向へ動くとき、2秒後の追従遅れを比較する。
    const rate = -0.2, dt = 1 / 60;
    let sz = 1.0, sv = 0, fz = 1.0, target = 1.0;
    for (let t = 0; t < 2.0; t += dt) {
      target += rate * dt;
      const r = springSmoothZoom(sz, sv, target, dt);
      sz = r.z; sv = r.v;
      fz += (target - fz) * (1 - Math.exp(-dt / BOSS_DISTANCE_ZOOM_TAU));
    }
    const springLag = Math.abs(sz - target);
    const firstOrderLag = Math.abs(fz - target);
    expect(springLag).toBeLessThan(firstOrderLag * 0.5);
    // 理論値: バネの定常遅れ=2|rate|/ω、1次=τ|rate|。
    expect(springLag).toBeCloseTo(2 * Math.abs(rate) / BOSS_ZOOM_SPRING_OMEGA, 2);
  });

  it('dt=0/不正dtは現状維持', () => {
    expect(springSmoothZoom(0.7, -0.1, 0.4, 0)).toEqual({ z: 0.7, v: -0.1 });
    expect(springSmoothZoom(0.7, -0.1, 0.4, Number.NaN)).toEqual({ z: 0.7, v: -0.1 });
  });

  it('巨大dtでも発散せず目標へ張り付く(厳密解)', () => {
    const r = springSmoothZoom(1.0, 5.0, 0.4, 10);
    expect(r.z).toBeCloseTo(0.4, 6);
    expect(Math.abs(r.v)).toBeLessThan(1e-6);
  });
});

// v0.25.3063(社長裁定「2をまず揃えるべきでは?」): 横のボス先読み=縦と同じ目標ライン式・左右対称。
describe('bossCameraLeadX(横のボス先読み・目標ライン式)', () => {
  const W = 390;
  it('目標ライン(0.76W)より内側のボスには寄せない=0', () => {
    expect(bossCameraLeadX(50, W, 1)).toBe(0); // ボス画面X=245 < 296.4
  });
  it('目標ラインの外のボスはラインまで引き込む東シフト(正)を返す(ズーム1)', () => {
    // dx=150: ボス画面X=345 → 目標296.4 → シフト=48.6(クランプ85.8未満)
    expect(bossCameraLeadX(150, W, 1)).toBeCloseTo((0.5 * W + 150) - BOSS_LEAD_X_TARGET_SCREEN_FRAC * W, 6);
  });
  it('超遠距離はプレイヤー端クランプ(0.5-0.28=0.22W)で頭打ち・ズームで実距離換算(/z)', () => {
    const capPx = (0.5 - BOSS_LEAD_X_PLAYER_EDGE_FRAC) * W;
    expect(bossCameraLeadX(10_000, W, 1)).toBeCloseTo(capPx, 6);
    expect(bossCameraLeadX(10_000, W, 0.5)).toBeCloseTo(capPx / 0.5, 6);
  });
  it('左右対称(鏡映)', () => {
    expect(bossCameraLeadX(-150, W, 1)).toBeCloseTo(-bossCameraLeadX(150, W, 1), 6);
    expect(bossCameraLeadX(-10_000, W, 0.5)).toBeCloseTo(-bossCameraLeadX(10_000, W, 0.5), 6);
  });
});

describe('★横は絵の端まで収める(社長指示2026-10-01「ボスが見切れてる」)', () => {
  const phone = { width: 390, height: 844 };
  it('半幅を渡すと横の可視条件が絵の遠い方の端で効く(半幅0=従来どおり)', () => {
    const base = bossDistanceZoomTarget('mimir', 600, false, { dxCenter: 400, dyCenter: 0, viewport: phone });
    const wide = bossDistanceZoomTarget('mimir', 600, false, { dxCenter: 400, dyCenter: 0, viewport: phone, halfW: 200 });
    expect(wide).toBeLessThan(base);
    expect(bossDistanceZoomTarget('mimir', 600, false, { dxCenter: 400, dyCenter: 0, viewport: phone, halfW: 0 })).toBeCloseTo(base, 9);
  });
  it('横の先読みは、中心を目標ラインへ寄せても端が出る時は端が入るまで寄せる(上限は従来どおり)', () => {
    const z = 0.6;
    const center = bossCameraLeadX(300, phone.width, z);
    const edge = bossCameraLeadX(300, phone.width, z, 150);
    expect(edge).toBeGreaterThan(center);
    expect(edge * z).toBeLessThanOrEqual((0.5 - BOSS_LEAD_X_PLAYER_EDGE_FRAC) * phone.width + 1e-6);
    // 左も鏡映
    expect(bossCameraLeadX(-300, phone.width, z, 150)).toBeCloseTo(-edge, 9);
    // 半幅0=従来どおり
    expect(bossCameraLeadX(300, phone.width, z, 0)).toBeCloseTo(center, 9);
  });
});

describe('★B9 走りのズーム引き runZoomTarget(社長裁定2026-10-16「3秒かけてじわじわ広がる」)', () => {
  it('同じ向きに1秒以上走り、近くに敵が居ない時だけ RUN_ZOOM_MIN。それ以外は等倍', () => {
    expect(runZoomTarget(RUN_ZOOM_START_MS, false)).toBe(RUN_ZOOM_MIN);
    expect(runZoomTarget(RUN_ZOOM_START_MS - 1, false)).toBe(1);
    expect(runZoomTarget(5000, true)).toBe(1);   // 敵が近い=引かない
    expect(runZoomTarget(0, false)).toBe(1);     // 止まった/切り返した
  });
  it('引きは群衆ズームの最大(0.8)より浅い=走りの引きが「敵が多い時の引き」を越えない', () => {
    expect(RUN_ZOOM_MIN).toBeGreaterThan(CONTEXT_ZOOM_MIN);
    expect(RUN_ZOOM_MIN).toBeGreaterThan(ZOOM_MIN_ABS);
  });
});

// 2026-11-26(社長指示「ボス戦のカメラに余裕があり過ぎる。プレイヤーとボスが大きく表示される目一杯の画角に」)。
describe('★ボス戦の画角を詰める(2026-11-26)', () => {
  const phone = { width: 405, height: 878 };
  it('横の引きの要求と横の先読みが同じ範囲(絵の中心+半幅×割合)を収める=要求どおり引いた時、その範囲の端が右余白の内側に来る', () => {
    const dx = 300, halfW = 203; // ミーミル(絵の幅405)
    const z = bossDistanceZoomTarget('mimir', 200, false, { dxCenter: dx, dyCenter: 0, viewport: phone, halfW });
    const framed = bossFramedHalfW({ halfW });
    expect(framed).toBeCloseTo(BOSS_FRAME_FAR_HALF_FRAC * halfW, 9); // 大きいボスは半幅×割合
    const shift = bossCameraLeadX(dx, phone.width, z, framed);
    const farEdgeScreenX = 0.5 * phone.width + (dx - shift) * z + framed * z;
    expect(farEdgeScreenX).toBeLessThanOrEqual(phone.width - BOSS_FRAME_EDGE_MARGIN_X_PX + 1e-6);
    // プレイヤー(画面X=0.5W−shift·z)は端から BOSS_LEAD_X_PLAYER_EDGE_FRAC より内側
    expect(0.5 * phone.width - shift * z).toBeGreaterThanOrEqual(BOSS_LEAD_X_PLAYER_EDGE_FRAC * phone.width - 1e-6);
  });
  it('スマホで真横300pxのミーミルは、旧(絵の端まで全部=約0.50)より寄る(0.7以上)', () => {
    expect(bossDistanceZoomTarget('mimir', 200, false, { dxCenter: 300, dyCenter: 0, viewport: phone, halfW: 203 })).toBeGreaterThan(0.7);
  });
  it('つまみ一式の横の端は先読みの定数と同じ値(片方だけ変えると引きと寄せが食い違う)', () => {
    expect(BOSS_FRAMING_TUNING.edgeFrac).toBe(BOSS_LEAD_X_PLAYER_EDGE_FRAC);
  });
  it('離脱判定のつまみは詰める前の式のまま(画角の調整で逃げ切れる距離を動かさない)', () => {
    // 詰める前の式(2026-11-26 以前)を手で書き下して突き合わせる: PC・真横600px・トール(絵の半幅140)
    const pc = { width: 960, height: 540 };
    const gap = 600 - (140 + 28) / 2;
    const anchor = 1 + (0.44 - 1) * ((gap - 180) / (1200 - 180));
    const hardX = (0.72 * 960 - 40) / (600 + 140);
    const old = Math.max(0.44, Math.min(anchor, hardX)); // 縦0=needY は効かない
    expect(bossDistanceZoomTarget('thor', gap, false, { dxCenter: 600, dyCenter: 0, viewport: pc, halfW: 140 }, BOSS_LEGACY_FRAMING_TUNING)).toBeCloseTo(old, 9);
    // 今の画角(カメラ)はそれより寄る
    expect(bossDistanceZoomTarget('thor', gap, false, { dxCenter: 600, dyCenter: 0, viewport: pc, halfW: 140 })).toBeGreaterThan(old);
  });
  it('小さいボスは全身(半幅まで)・絵の表に無い型は描画の枠の半幅で測る・離脱判定の式は当たり判定の半幅のまま', () => {
    expect(bossFramedHalfW({ halfW: 30, artHalfW: 69 })).toBe(69);           // 城ボス: 絵の枠の半幅を全部
    expect(bossFramedHalfW({ halfW: 140, artHalfW: 140 })).toBe(BOSS_FRAME_FULL_HALF_PX); // トール: 下限80
    expect(bossFramedHalfW({ halfW: 30, artHalfW: 69 }, BOSS_LEGACY_FRAMING_TUNING)).toBe(30);
    expect(bossFramedHalfW({ halfW: 203 }, BOSS_LEGACY_FRAMING_TUNING)).toBe(203);
  });
  it('詰める前の式(帰巣の判定・銃の射程)は寄らない=足元でも等倍が上限', () => {
    expect(bossDistanceZoomTarget('thor', 100, false, { dxCenter: 60, dyCenter: 0, viewport: phone, halfW: 140 }, BOSS_LEGACY_FRAMING_TUNING)).toBe(1);
  });
});

// 2026-12-01(社長指示「ボス全体的にですが、見切れるか見切れないかくらい寄って欲しい。ボスの大きさが伝わらない」)。
describe('★収まる所まで寄る(2026-12-01)', () => {
  const phone = { width: 405, height: 878 };
  const pc = { width: 960, height: 540 };
  // 実寸(world px): ラフィ(判定60×30・絵の半幅60・帯の中心から絵の上端まで約140)/トール(半幅140・上端まで約250)/ミーミル(半幅203・約480)
  const rafi = (dx: number, dy: number, vp = phone) => ({ dxCenter: dx, dyCenter: dy, viewport: vp, halfW: 60, artHalfW: 60, artTopUp: 140 });
  const thor = (dx: number, dy: number, vp = phone) => ({ dxCenter: dx, dyCenter: dy, viewport: vp, halfW: 140, artHalfW: 140, artTopUp: 250 });
  const mimir = (dx: number, dy: number, vp = phone) => ({ dxCenter: dx, dyCenter: dy, viewport: vp, halfW: 203, artHalfW: 203, artTopUp: 480 });

  it('つまみの寄りの上限は BOSS_ZOOM_IN_MAX と同じ値・詰める前の式は寄らない', () => {
    expect(BOSS_FRAMING_TUNING.maxIn).toBe(BOSS_ZOOM_IN_MAX);
    expect(BOSS_FRAMING_TUNING.fitIn).toBe(true);
    expect(BOSS_LEGACY_FRAMING_TUNING.fitIn).toBe(false);
    expect(BOSS_ZOOM_IN_MAX).toBeGreaterThan(1);
  });
  it('足元の小さいボスは等倍を超えて寄る(上限まで)・大きいボスは絵が収まる所で止まる', () => {
    expect(bossDistanceZoomTarget('rafi', 60, false, rafi(104, 0))).toBe(BOSS_ZOOM_IN_MAX);
    const zt = bossDistanceZoomTarget('thor', 60, false, thor(138, 0));
    expect(zt).toBeGreaterThan(1);
    // 2026-12-03(横の余白をすれすれへ): トールの足元(隙間60)は上限まで寄れるようになった。少し離すと絵が収まる所で止まる。
    expect(zt).toBeLessThanOrEqual(BOSS_ZOOM_IN_MAX);
    const zt2 = bossDistanceZoomTarget('thor', 100, false, thor(200, 0));
    expect(zt2).toBeGreaterThan(1);
    expect(zt2).toBeLessThan(BOSS_ZOOM_IN_MAX);
    // ミーミルは絵の上端が先に画面を出る=従来どおり等倍
    expect(bossDistanceZoomTarget('mimir', 60, false, mimir(194, 0))).toBe(1);
  });
  it('従来の式より引くことは無い(格子で全数)・上限と床を守る', () => {
    for (const [type, mk] of [['rafi', rafi], ['thor', thor], ['mimir', mimir]] as const) {
      for (const vp of [phone, pc]) {
        for (let dx = -900; dx <= 900; dx += 75) {
          for (let dy = -700; dy <= 700; dy += 70) {
            const gap = Math.max(0, Math.hypot(dx, dy) - 120);
            const fr = mk(dx, dy, vp);
            const now = bossDistanceZoomTarget(type, gap, false, fr);
            const old = bossDistanceZoomTarget(type, gap, false, fr, { ...BOSS_FRAMING_TUNING, fitIn: false });
            expect(now).toBeGreaterThanOrEqual(old - 1e-12);
            expect(now).toBeLessThanOrEqual(BOSS_ZOOM_IN_MAX + 1e-12);
            expect(now).toBeGreaterThanOrEqual(BOSS_ZOOM_PROFILES[bossZoomClassFor(type)].far - 1e-12);
          }
        }
      }
    }
  });
  it('寄った時、絵の遠い側の端・近い側の端・プレイヤー・絵の上端が画面に入る(横の先読みも同じ倍率で)', () => {
    const m = BOSS_FRAMING_TUNING.marginXPx;
    for (const vp of [phone, pc]) {
      for (const [type, mk] of [['rafi', rafi], ['thor', thor]] as const) {
        for (const dx of [0, 40, 104, 138, 200]) {
          for (const dy of [0, -60, -110, 60]) {
            const fr = mk(dx, dy, vp);
            const z = bossDistanceZoomTarget(type, 60, false, fr);
            if (z <= 1) continue;
            const hw = bossFramedHalfW(fr);
            const shift = bossCameraLeadX(dx, vp.width, z, hw);
            const playerX = 0.5 * vp.width - shift * z;
            const bossX = playerX + dx * z;
            expect(bossX + hw * z).toBeLessThanOrEqual(vp.width - m + 1e-6);        // 遠い側の端(割合)
            expect(bossX - fr.artHalfW * z).toBeGreaterThanOrEqual(m - 1e-6);       // 近い側の端(全部)
            expect(playerX).toBeGreaterThanOrEqual(BOSS_LEAD_X_PLAYER_EDGE_FRAC * vp.width - 1e-6);
            expect((-dy + fr.artTopUp) * z).toBeLessThanOrEqual(vp.height * BOSS_FRAME_TOP_AVAIL_FRAC + 1e-6); // 絵の上端
          }
        }
      }
    }
  });
  it('距離・位置を少しずつ動かしても目標が跳ばない(連続)', () => {
    let prev = bossDistanceZoomTarget('thor', 0, false, thor(80, 0));
    for (let dx = 81; dx <= 1200; dx++) {
      const z = bossDistanceZoomTarget('thor', Math.max(0, dx - 84), false, thor(dx, 0));
      expect(Math.abs(z - prev)).toBeLessThan(0.02);
      prev = z;
    }
    prev = bossDistanceZoomTarget('rafi', 0, false, rafi(0, -40));
    for (let dy = -41; dy >= -900; dy--) {
      const z = bossDistanceZoomTarget('rafi', Math.max(0, -dy - 30), false, rafi(0, dy));
      expect(Math.abs(z - prev)).toBeLessThan(0.02);
      prev = z;
    }
  });
  it('群衆/大型の引きが無い時だけ寄りを通す(引きがあれば引きが勝つ)・上限で止める', () => {
    expect(contextZoomTarget(0, false, 1.3)).toBe(1.3);
    expect(contextZoomTarget(0, false, 9)).toBe(BOSS_ZOOM_IN_MAX);
    expect(contextZoomTarget(CONTEXT_ZOOM_COUNT_CEIL, false, 1.3)).toBe(CONTEXT_ZOOM_MIN);
    expect(contextZoomTarget(0, true, 1.3)).toBe(BOSS_ZOOM_MIN);
    expect(contextZoomTarget(0, false, null)).toBe(1);
  });
  it('寄りの限界(収まる所)の各条件: 横1は bossVisibilityZoomX と同じ・縦1は帯の式と同じ', () => {
    const fr = { dxCenter: 300, dyCenter: 0, viewport: phone, halfW: 140, artHalfW: 140 };
    expect(bossFitZoom(fr)).toBeCloseTo(bossVisibilityZoomX(300 + bossFramedHalfW(fr), phone.width), 9);
    const fy = { dxCenter: 0, dyCenter: 300, viewport: phone };
    expect(bossFitZoom(fy)).toBeCloseTo(((phone.height * BOSS_FRAME_BAND_H_FRAC) / 2 - BOSS_FRAME_EDGE_MARGIN_PX) / 300, 9);
  });
});

// 2026-12-01(湖の主もボス戦のカメラへ): 湖の主は従来の式を持たず、収まる所そのもので決める(足元の等倍で絵がはみ出さない)。
describe('★湖の主は収まる所で決める(2026-12-01)', () => {
  const phone = { width: 405, height: 878 };
  it('近くても絵が収まる所まで引く(従来の「足元=等倍」を使わない)・床は巨大ボスの床', () => {
    const fr = { dxCenter: 0, dyCenter: 300, viewport: phone, halfW: 370, artHalfW: 370, artTopUp: 670 };
    const z = bossDistanceZoomTarget('lake-lord', 60, false, fr);
    // 2026-12-05: 床は引きの最大(1/1.4・巨大ボスの床 0.40 より浅い)。
    expect(z).toBeCloseTo(Math.max(BOSS_FRAME_PULL_MAX_ZOOM, BOSS_ZOOM_PROFILES.giant.far, Math.min(BOSS_ZOOM_IN_MAX, bossFitZoom(fr))), 9);
    expect(z).toBeLessThan(1);
    expect(bossZoomClassFor('lake-lord')).toBe('giant');
  });
  it('近接の段では全体を収めに引かない=等倍以上(2026-12-05 社長「近くても全体を捉えようとしちゃってる」)', () => {
    const fr = { dxCenter: 0, dyCenter: 300, viewport: phone, halfW: 370, artHalfW: 370, artTopUp: 670 };
    expect(bossDistanceZoomTarget('lake-lord', 60, false, fr, undefined, true)).toBeGreaterThanOrEqual(1);
    expect(bossDistanceZoomTarget('lake-lord', 60, false, fr, undefined, false)).toBeLessThan(1);
  });
});

// 2026-12-01(社長「亡霊とアイドルも入れて」): 研究所はアイドルだけボス戦のカメラへ・技の範囲を被写体にする時の下端と遠い側。
import { bossCameraLabExcluded, LAB_BOSS_CAMERA_TYPES, BOSS_FRAME_BOTTOM_AVAIL_FRAC, LAB_BOSS_ZOOM_FLOOR, labBossZoomFloor } from './cameraZoom';
describe('★亡霊とアイドルもボス戦のカメラへ(2026-12-01)', () => {
  const phone = { width: 405, height: 878 };
  it('研究所はアイドルだけ入れる・ほかのステージは型で外さない', () => {
    expect(LAB_BOSS_CAMERA_TYPES.has('idol')).toBe(true);
    expect(bossCameraLabExcluded('lab', 'idol')).toBe(false);
    for (const t of ['giantbat', 'mimir', 'bounty-melee', 'guardian-phantom', 'mutant-wraith', 'mutant-hero', 'lake-lord'] as const) {
      expect(bossCameraLabExcluded('lab', t)).toBe(true);
    }
    for (const theme of ['forest', 'city', 'snow', undefined]) {
      expect(bossCameraLabExcluded(theme, 'giantbat')).toBe(false);
      expect(bossCameraLabExcluded(theme, 'idol')).toBe(false);
    }
  });
  it('研究所の引きの床は群衆の引き(CONTEXT_ZOOM_MIN)と同じ・寄りと研究所の外はそのまま', () => {
    expect(LAB_BOSS_ZOOM_FLOOR).toBe(CONTEXT_ZOOM_MIN);
    expect(labBossZoomFloor('lab', 0.48)).toBe(LAB_BOSS_ZOOM_FLOOR);
    expect(labBossZoomFloor('lab', 0.9)).toBe(0.9);
    expect(labBossZoomFloor('lab', 1.5)).toBe(1.5);
    expect(labBossZoomFloor('forest', 0.48)).toBe(0.48);
    expect(labBossZoomFloor(undefined, 0.48)).toBe(0.48);
  });
  it('アイドル(compact)も足元では等倍を超えて寄る・中距離は従来どおり引く', () => {
    expect(bossZoomClassFor('idol')).toBe('compact');
    expect(bossZoomClassFor('mutant-wraith')).toBe('standard');
    const near = { dxCenter: 8, dyCenter: -84, viewport: phone, halfW: 48, artHalfW: 48, artTopUp: 127 };
    expect(bossDistanceZoomTarget('idol', 60, false, near)).toBe(BOSS_ZOOM_IN_MAX);
    const mid = { dxCenter: 342, dyCenter: 0, viewport: phone, halfW: 48, artHalfW: 48, artTopUp: 127 };
    expect(bossDistanceZoomTarget('idol', 300, false, mid)).toBeLessThan(1);
  });
  it('下端の余りは均衡構図のプレイヤーの画面比の下(CAMERA_HORIZON_FRAC から)', () => {
    expect(BOSS_FRAME_BOTTOM_AVAIL_FRAC).toBeCloseTo(1 - (1 + CAMERA_HORIZON_FRAC) / 2, 12);
  });
  it('下端(artBottomDown)は渡した時だけ効く・被写体の下端が下の余りに収まる', () => {
    const base = { dxCenter: 0, dyCenter: 110, viewport: phone, halfW: 160, artHalfW: 160, artTopUp: 160, fullHalfW: true };
    const z0 = bossFitZoom(base);
    const z1 = bossFitZoom({ ...base, artBottomDown: 160 });
    expect(z1).toBeLessThanOrEqual(z0);
    expect((110 + 160) * z1).toBeLessThanOrEqual(phone.height * BOSS_FRAME_BOTTOM_AVAIL_FRAC - BOSS_FRAME_EDGE_MARGIN_PX + 1e-6);
    // 被写体が上(北)なら下端は効かない
    const north = { ...base, dyCenter: -300 };
    expect(bossFitZoom({ ...north, artBottomDown: 160 })).toBeCloseTo(bossFitZoom(north), 12);
  });
  it('fullHalfW は遠い側を割合で切らない(省略=従来どおり)', () => {
    expect(bossFramedHalfW({ artHalfW: 160 })).toBe(Math.max(BOSS_FRAMING_TUNING.farHalfFrac * 160, BOSS_FRAMING_TUNING.fullHalfPx));
    expect(bossFramedHalfW({ artHalfW: 160, fullHalfW: true })).toBe(160);
    expect(bossFramedHalfW({ artHalfW: 60, fullHalfW: true })).toBe(bossFramedHalfW({ artHalfW: 60 }));
  });
  it('叫びの円(半径160)を被写体にすると、寄った時も円の左右の端が画面に入る(横の先読みも同じ倍率)', () => {
    const m = BOSS_FRAMING_TUNING.marginXPx;
    for (const vp of [phone, { width: 960, height: 540 }]) {
      for (const dx of [-250, -120, -60, 0, 60, 120, 250]) {
        const fr = { dxCenter: dx, dyCenter: 0, viewport: vp, halfW: 160, artHalfW: 160, artTopUp: 160, artBottomDown: 160, fullHalfW: true };
        const z = bossDistanceZoomTarget('mutant-wraith', Math.max(0, Math.abs(dx) - 45), false, fr);
        const hw = bossFramedHalfW(fr);
        expect(hw).toBe(160);
        const shift = bossCameraLeadX(dx, vp.width, z, hw);
        const playerX = 0.5 * vp.width - shift * z;
        const cx = playerX + dx * z;
        expect(cx + 160 * z).toBeLessThanOrEqual(vp.width - m + 1e-6);
        expect(cx - 160 * z).toBeGreaterThanOrEqual(m - 1e-6);
      }
    }
  });
});

// ★2026-12-03(社長「カメラワーク時 縦でも横でも、ボスと上部に余裕がありすぎる」「まず縦に離れた時、広大すぎる」
// 「横に離れた時、お互いカメラすれすれでいい」・近接の段=社長合意)。
import {
  bossVerticalFitZoom, bossVerticalScreen, BOSS_FRAME_TOP_SAFE_PX, BOSS_FRAME_FEET_ALPHA_MIN, BOSS_FRAME_PLAYER_FOOT_MAX_FRAC,
  bossNearTier, BOSS_NEAR_TIER_ENTER_PX, BOSS_NEAR_TIER_EXIT_PX, type BossVertFrame,
} from './cameraZoom';
describe('★縦の収まり・引きの床・近接の段(2026-12-03)', () => {
  // スマホ(論理 405×878)の屋外(ステージ1)の写し方: farH=0.26H・地平線フェードの境目と帯の幅は描画と同じ式の値。
  const H = 878, W = 405;
  const vert: BossVertFrame = { pivotY: 0.26 * H, downBase: 0.08, footLocal: 295.8, fadePx: 120 };
  const castle = (dy: number) => ({ dxCenter: 0, dyCenter: dy, viewport: { width: W, height: H }, halfW: 30, artHalfW: 69, artTopUp: 109, feetDown: 30, vert });

  it('つまみ: 引きの床は 0.62・今の式だけに掛かる(従来の式=帰巣・射程は床なし)・横の余白はすれすれ', () => {
    expect(BOSS_FRAME_PULL_FLOOR).toBe(0.62);
    expect(BOSS_FRAMING_TUNING.pullFloor).toBe(BOSS_FRAME_PULL_FLOOR);
    expect(BOSS_FRAMING_TUNING.vertFit).toBe(true);
    expect(BOSS_LEGACY_FRAMING_TUNING.pullFloor).toBe(0);
    expect(BOSS_LEGACY_FRAMING_TUNING.vertFit).toBe(false);
    expect(BOSS_FRAMING_TUNING.marginXPx).toBe(BOSS_FRAME_EDGE_MARGIN_X_PX);
    expect(BOSS_FRAME_EDGE_MARGIN_X_PX).toBe(8);
  });

  it('上のボス: 解いたズームで絵の上端・足元の濃さ・プレイヤーの位置を全部守り、少し寄るとどれかが破れる', () => {
    for (const dy of [-200, -300, -400, -500, -550]) {
      const z = bossVerticalFitZoom(castle(dy), 1.5);
      const sc = bossVerticalScreen(dy, 109, 30, H, vert, z);
      expect(sc.top, `dy=${dy}`).toBeGreaterThanOrEqual(BOSS_FRAME_TOP_SAFE_PX - 1e-6);
      expect(sc.feetAlpha, `dy=${dy}`).toBeGreaterThanOrEqual(BOSS_FRAME_FEET_ALPHA_MIN - 1e-6);
      const footMax = Math.max(H * BOSS_FRAME_PLAYER_FOOT_MAX_FRAC, bossVerticalScreen(dy, 109, 30, H, vert, 1).playerFoot + 0.5);
      if (z > 1) expect(sc.playerFoot, `dy=${dy}`).toBeLessThanOrEqual(footMax);
      if (z < 1.5) {
        const z2 = z + 0.01;
        const s2 = bossVerticalScreen(dy, 109, 30, H, vert, z2);
        const ok2 = s2.top >= BOSS_FRAME_TOP_SAFE_PX && s2.feetAlpha >= BOSS_FRAME_FEET_ALPHA_MIN && (z2 <= 1 || s2.playerFoot <= footMax);
        expect(ok2, `dy=${dy}`).toBe(false);
      }
    }
  });

  it('上に500離れた城ボス: 旧式(見える帯の式)より寄る', () => {
    const now = bossDistanceZoomTarget('giantbat', 442, false, castle(-500));
    const { vert: _v, ...noVert } = castle(-500);
    void _v;
    const before = bossDistanceZoomTarget('giantbat', 442, false, noVert, { ...BOSS_FRAMING_TUNING, pullFloor: 0, vertFit: false });
    expect(now).toBeGreaterThan(before + 0.1);
  });

  it('引きの床は横の離れだけ: 横に遠いと床で止まる・縦は足元が見える所まで床より深く引いてよい。技の範囲(fullHalfW)は床なし', () => {
    for (const dx of [900, 1200, -1500]) {
      const z = bossDistanceZoomTarget('giantbat', Math.abs(dx), false, { ...castle(0), dxCenter: dx });
      expect(z).toBeCloseTo(Math.max(BOSS_FRAME_PULL_FLOOR, BOSS_FRAME_PULL_MAX_ZOOM), 6); // 2026-12-05: 今は引きの最大(1/1.4)が勝つ
    }
    const far = BOSS_ZOOM_PROFILES[bossZoomClassFor('giantbat')].far;
    for (const [dx, dy] of [[0, -700], [0, -900], [-500, -500], [-900, -900]]) {
      const z = bossDistanceZoomTarget('giantbat', Math.hypot(dx, dy), false, { ...castle(dy), dxCenter: dx });
      expect(z, `${dx},${dy}`).toBeGreaterThanOrEqual(Math.max(far, BOSS_FRAME_PULL_MAX_ZOOM) - 1e-9);
      // 床まで引いても足元が沈むなら床より深く引く(体格の床に当たるまで)=画面の中で消えない
      const sc = bossVerticalScreen(dy, 109, 30, H, vert, z);
      if (z > Math.max(far, BOSS_FRAME_PULL_MAX_ZOOM) + 1e-6) expect(sc.feetAlpha, `${dx},${dy}`).toBeGreaterThanOrEqual(BOSS_FRAME_FEET_ALPHA_MIN - 1e-6);
    }
    // 2026-12-05: 縦の要求は引きの床より深くてよいが、引きの最大(1/1.4)で止まる(上限なしなら床より深い)。
    expect(bossDistanceZoomTarget('giantbat', 650, false, castle(-700))).toBeCloseTo(BOSS_FRAME_PULL_MAX_ZOOM, 9);
    expect(bossDistanceZoomTarget('giantbat', 650, false, castle(-700), { ...BOSS_FRAMING_TUNING, pullMaxZoom: 0 })).toBeLessThan(BOSS_FRAME_PULL_FLOOR);
    const wide = bossDistanceZoomTarget('giantbat', 1200, false, { ...castle(0), dxCenter: 1200, fullHalfW: true });
    expect(wide).toBeLessThan(BOSS_FRAME_PULL_FLOOR);
  });

  it('近接の段: 履歴つき(入る200・抜ける260)', () => {
    expect(bossNearTier(BOSS_NEAR_TIER_ENTER_PX, false)).toBe(true);
    expect(bossNearTier(BOSS_NEAR_TIER_ENTER_PX + 1, false)).toBe(false);
    expect(bossNearTier(BOSS_NEAR_TIER_EXIT_PX - 1, true)).toBe(true);
    expect(bossNearTier(BOSS_NEAR_TIER_EXIT_PX + 1, true)).toBe(false);
  });

  it('近接の段: 大きいボスでも等倍より引かない(絵は切れてよい)・小さいボスの寄り(>1)はそのまま・従来の式は読まない', () => {
    const mimir = { dxCenter: 330, dyCenter: 0, viewport: { width: W, height: H }, halfW: 203, artHalfW: 203, artTopUp: 480, feetDown: 62, vert };
    const off = bossDistanceZoomTarget('mimir', 200, false, mimir);
    expect(off).toBeLessThan(1);
    expect(bossDistanceZoomTarget('mimir', 200, false, mimir, undefined, true)).toBe(1);
    const rafi = { dxCenter: 104, dyCenter: 0, viewport: { width: W, height: H }, halfW: 60, artHalfW: 60, artTopUp: 140, vert };
    expect(bossDistanceZoomTarget('rafi', 60, false, rafi, undefined, true)).toBe(bossDistanceZoomTarget('rafi', 60, false, rafi));
    expect(bossDistanceZoomTarget('mimir', 200, false, mimir, BOSS_LEGACY_FRAMING_TUNING, true))
      .toBe(bossDistanceZoomTarget('mimir', 200, false, mimir, BOSS_LEGACY_FRAMING_TUNING));
  });
});

// ★投影(既定)の縦の写し方(2026-12-03・設計チャット「縦は描画と同じ投影で解く。従来より引かない」)。
import { bossVertFrameFor, bossFramingFor } from './bossFraming';
describe('★縦の収まり(投影の写し方・描画と同じ1本)', () => {
  const rows: [number, number, number, number, number][] = [
    // [論理W, 論理H, dx, dy, 従来の z(2026-12-02 の式・実測の表)]
    [405, 877.8, 0, -300, 0.948], [405, 877.8, 0, -500, 0.447], [405, 877.8, 0, -700, 0.44], [405, 877.8, 0, -900, 0.44], [405, 877.8, -354, -354, 0.619],
    [956.3, 540, 0, -300, 0.918], [956.3, 540, 0, -500, 0.44], [956.3, 540, 0, -700, 0.44], [956.3, 540, 0, -900, 0.44], [956.3, 540, -354, -354, 0.44],
  ];
  it('城ボス: 従来より引かない・足元の濃さと絵の上端を守る(投影の画面位置で)', () => {
    for (const [W, H, dx, dy, old] of rows) {
      const vp = { width: W, height: H };
      const vert = bossVertFrameFor(vp, 0.08, 'forest', 60, true);
      const e = { type: 'giantbat', x: dx - 30, y: dy - 30, width: 60, height: 60 };
      const fr = bossFramingFor(e, 0, 0, vp, vert);
      const gap = aabbGapDistance({ x: -20, y: -28, width: 40, height: 56 }, e);
      const z = bossDistanceZoomTarget('giantbat', gap, false, fr);
      expect(z, `${W}x${H} ${dx},${dy}`).toBeGreaterThanOrEqual(old - 1e-3);
      const sc = vert.screenAt!(fr.dyCenter, fr.artTopUp ?? 0, 30, z);
      if (z <= BOSS_FRAME_PULL_MAX_ZOOM + 1e-6) continue; // 2026-12-05: 引きの最大で止まった遠いボスは画面の外・地平線に沈んでよい(方角マークの受け持ち)
      expect(sc.feetAlpha, `${W}x${H} ${dx},${dy}`).toBeGreaterThanOrEqual(BOSS_FRAME_FEET_ALPHA_MIN - 1e-6);
      expect(sc.top, `${W}x${H} ${dx},${dy}`).toBeGreaterThanOrEqual(BOSS_FRAME_TOP_SAFE_PX - 1e-6);
    }
  });
});

// ★2026-12-05(社長「プレイヤーが上でボスや敵が下の場合、カメラの画角、もう少し上をプレイヤーに詰めれるのでは?」+
// 社長裁定「ボスを捉えるために引く最大は1.4倍。戦闘範囲の考えは変えず、カメラの仕様のみ」)。
import { BOSS_FRAME_SOUTH_FEET_MAX_FRAC, bossVerticalFitZoom as fitV5, bossVerticalNeedZoom as needV, BOSS_LEGACY_FRAMING_TUNING as LEGACY5, BOSS_FRAMING_TUNING as CUR5 } from './cameraZoom';
import { bossVertFrameFor as vff5, bossFramingFor as bff5 } from './bossFraming';
describe('★下のボスは先読み後の位置で解く・ボスのための引きは1.4倍まで(2026-12-05)', () => {
  const sizes: [number, number][] = [[405, 877.8], [956.3, 540]];
  const bosses: [string, number, number][] = [['giantbat', 60, 60], ['mimir', 160, 120], ['thor', 90, 80]];
  const mk = (W: number, H: number, type: string, w: number, h: number, dx: number, dy: number) => {
    const vp = { width: W, height: H };
    const vert = vff5(vp, 0.08, 'forest', 60, true);
    const e = { type, x: dx - w / 2, y: dy - h / 2, width: w, height: h };
    const fr = bff5(e, 0, 0, vp, vert);
    const gap = aabbGapDistance({ x: -20, y: -28, width: 40, height: 56 }, e);
    return { fr, gap, vert };
  };
  const noSouth = (fr: BossFramingInput) => { const { vert: _v, ...rest } = fr; void _v; return rest; };
  it('引きの最大は 1/1.4・ZOOM_MIN_ABS は技の引きのために残す・判定用(LEGACY)には掛けない', () => {
    expect(BOSS_FRAME_PULL_MAX_ZOOM).toBeCloseTo(1 / 1.4, 12);
    expect(CUR5.pullMaxZoom).toBe(BOSS_FRAME_PULL_MAX_ZOOM);
    expect(LEGACY5.pullMaxZoom).toBe(0);
    expect(ZOOM_MIN_ABS).toBeCloseTo(0.4, 9);
  });
  it('ボスのための引きは、上下・横・体格のどれでも 1/1.4 より引かない', () => {
    for (const [W, H] of sizes) for (const [type, w, h] of bosses) {
      for (const [dx, dy] of [[0, 300], [0, 700], [0, 1500], [0, -500], [0, -1500], [900, 0], [-1500, 0], [800, 800], [-700, -900]]) {
        const { fr, gap } = mk(W, H, type, w, h, dx, dy);
        const z = bossDistanceZoomTarget(type as 'mimir', gap, false, fr);
        expect(z, `${W} ${type} ${dx},${dy}`).toBeGreaterThanOrEqual(BOSS_FRAME_PULL_MAX_ZOOM - 1e-9);
        expect(bossDistanceZoomTarget(type as 'mimir', gap, false, fr, undefined, true), 'near').toBeGreaterThanOrEqual(BOSS_FRAME_PULL_MAX_ZOOM - 1e-9);
      }
      // 向きの分からない呼び方(framing 無し)も
      expect(bossDistanceZoomTarget(type as 'mimir', 99999)).toBeCloseTo(BOSS_FRAME_PULL_MAX_ZOOM, 9);
    }
    // 湖の主(収まる所で決める型)も
    const lake = { dxCenter: 0, dyCenter: 900, viewport: { width: 405, height: 878 }, halfW: 370, artHalfW: 370, artTopUp: 670 };
    expect(bossDistanceZoomTarget('lake-lord', 800, false, lake)).toBeCloseTo(BOSS_FRAME_PULL_MAX_ZOOM, 9);
  });
  it('技の範囲を被写体にしている間(fullHalfW=亡霊の叫び・湖の主の釣り上げ)は上限の外=従来どおり深く引ける', () => {
    const vp = { width: 405, height: 878 };
    const fr = { dxCenter: 1200, dyCenter: 0, viewport: vp, halfW: 300, artHalfW: 300, fullHalfW: true };
    const z = bossDistanceZoomTarget('mimir', 1100, false, fr);
    expect(z).toBeLessThan(BOSS_FRAME_PULL_MAX_ZOOM);
    expect(z).toBe(bossDistanceZoomTarget('mimir', 1100, false, fr, { ...CUR5, pullMaxZoom: 0 }));
  });
  it('判定用(LEGACY=帰巣・銃の射程)の値は上限を入れる前と同じ(上限なしの tuning と一致)', () => {
    for (const [W, H] of sizes) for (const [type, w, h] of bosses) {
      for (const [dx, dy] of [[0, 300], [0, 700], [0, -900], [900, 0], [500, 500]]) {
        const { fr, gap } = mk(W, H, type, w, h, dx, dy);
        const legacy = bossDistanceZoomTarget(type as 'mimir', gap, false, fr, LEGACY5);
        expect(legacy).toBe(bossDistanceZoomTarget(type as 'mimir', gap, false, noSouth(fr), LEGACY5));
        expect(legacy).toBe(bossDistanceZoomTarget(type as 'mimir', gap, false, fr, { ...LEGACY5, pullMaxZoom: 0 }));
      }
    }
    // 遠いボスの判定用は従来どおり体格の床まで引いた値(上限 1/1.4 は掛からない)
    expect(bossDistanceZoomTarget('mimir', 2000, false, { dxCenter: 0, dyCenter: 2200, viewport: { width: 405, height: 878 } }, LEGACY5)).toBeCloseTo(BOSS_ZOOM_PROFILES.giant.far, 9);
  });
  it('下のボス: 縦の要求は旧式(先読みを数えない帯の式)以上=引きが浅い。スマホでははっきり浅い', () => {
    let gained = 0;
    for (const [W, H] of sizes) for (const [type, w, h] of bosses) {
      for (const [dx, dy] of [[0, 250], [0, 300], [0, 400], [0, 500], [0, 700], [200, 300], [300, 500]]) {
        const { fr } = mk(W, H, type, w, h, dx, dy);
        const now = needV(fr);
        const band = ((H * CUR5.bandFrac) / 2 - 40) / dy; // 旧式の y1(先読みを数えない見える帯の式)
        const old = Math.min(band, fitV5(fr, CUR5.maxIn));
        expect(now, `${W} ${type} ${dx},${dy}`).toBeGreaterThanOrEqual(old - 1e-9);
        if (W < H && dy >= 300 && dy <= 700 && now > old + 0.1) gained++;
      }
    }
    expect(gained).toBeGreaterThan(5);
  });
  it('下のボス: 先読みを入れた実際の画面で、足元は手前の霧の線(BOSS_FRAME_SOUTH_FEET_MAX_FRAC)より上', () => {
    for (const [type, w, h] of bosses) {
      for (const dy of [400, 500, 700]) {
        const { fr, vert } = mk(405, 877.8, type, w, h, 0, dy);
        const z = needV(fr);
        const band = ((877.8 * CUR5.bandFrac) / 2 - 40) / dy;
        if (z <= band + 1e-9) continue; // 旧式のまま(収まらない)の所は対象外
        const sc = vert.screenAt!(fr.dyCenter, fr.artTopUp ?? 0, fr.feetDown ?? 0, Math.min(z, 1.5));
        expect(sc.feet / 877.8, `${type} ${dy}`).toBeLessThanOrEqual(BOSS_FRAME_SOUTH_FEET_MAX_FRAC + 0.01);
      }
    }
  });
  it('北・横の縦の要求は変えない(南の解を通らない)', () => {
    for (const [W, H] of sizes) for (const [type, w, h] of bosses) {
      for (const [dx, dy] of [[0, -300], [0, -700], [400, 0], [-600, -200]]) {
        const { fr } = mk(W, H, type, w, h, dx, dy);
        const y1raw = ((H * CUR5.bandFrac) / 2 - 40) / Math.max(1, Math.abs(fr.dyCenter));
        const expected = fr.dyCenter < 0 ? fitV5(fr, CUR5.maxIn) : Math.min(y1raw, fitV5(fr, CUR5.maxIn));
        expect(needV(fr), `${W} ${type} ${dx},${dy}`).toBe(expected);
      }
    }
  });
});
