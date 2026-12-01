// 森の遠景(ステージ1・ステージ7)の地面の絵の上端の延長(utils/horizonForestLine.groundCapTopFor)。
// スマホ(縦持ち)は延長しない(=1pxも変わらない)・PC(横長)は地面が森1の不透明な下端の下まで届くことを固定する。
// 論理の高さ(screenH)は実機相当の実測値(Playwright・__pixiScene.screenH): PC 1280×720 / 1440×900 / 1920×1080 / 1180×820 / 2560×1080 = 540、
// スマホ 430×932 = 877.81…、375×667 = 720.36。
import { describe, expect, it } from 'vitest';
import {
  HORIZON_FOREST_OPAQUE_BOTTOM_FRAC,
  HORIZON_FOREST_UP_BY_STAGE,
  FOREST_GROUND_CAP_STAGES,
  FOREST_GROUND_CAP_TUCK_PX,
  STAGE1_NEAR_FOREST_OPAQUE_TOP_FRAC,
  forestGroundCapStage,
  groundCapTopFor,
  horizonForestVisibleOpaqueBottom,
  horizonForestHeightFor,
  horizonForestYFor,
  type GroundCapInput,
} from './horizonForestLine';

// pixiScene.farBackdropHeight の 'forest' の式(FAR_BACKDROP_HEIGHT_RATIO 0.26 / CAP 0.38 / MIN 168)と、
// layoutNearHorizon の森2の標準式(高さ screenH×0.42・底 farH + screenH×0.10)、地面の上端=farH(groundBase.y・揺れ0・寄せ0)の写し。
const farHFor = (screenH: number) => Math.min(screenH * 0.38, Math.max(168, screenH * 0.26));
// farKey: ステージ1='forest'・ステージ7='stage7'(どちらも森1の高さ・位置の式は既定の枝=同じ)。
const FAR_KEY: Record<string, string> = { 'stage-1': 'forest', 'stage-7': 'stage7' };
const capInputFor = (screenH: number, stageId = 'stage-1'): GroundCapInput => {
  const farH = farHFor(screenH);
  const hi = { screenH, farH, farKey: FAR_KEY[stageId], stage5: false, lab: false, upPx: HORIZON_FOREST_UP_BY_STAGE[stageId] };
  const farHeight = horizonForestHeightFor(hi);
  const nearHeight = screenH * 0.42;
  return {
    farTop: horizonForestYFor(hi, farHeight),
    farHeight,
    farOpaqueBottomFrac: HORIZON_FOREST_OPAQUE_BOTTOM_FRAC,
    // pixiScene.updateHorizonForestFadeMask の非snowの式(HORIZON_FOREST_BOTTOM_FADE_PX 120・MAX_FADE_FRAC 0.12)の写し。
    farBottomFadePx: Math.min(120, farHeight * 0.12),
    nearTop: farH + screenH * 0.10 - nearHeight,
    nearHeight,
    nearOpaqueTopFrac: STAGE1_NEAR_FOREST_OPAQUE_TOP_FRAC,
    groundTop: farH,
    tuckPx: FOREST_GROUND_CAP_TUCK_PX,
  };
};

describe('地面の延長を掛けるステージ', () => {
  it('ステージ1とステージ7だけ', () => {
    expect([...FOREST_GROUND_CAP_STAGES].sort()).toEqual(['stage-1', 'stage-7']);
    expect(forestGroundCapStage('stage-1')).toBe(true);
    expect(forestGroundCapStage('stage-7')).toBe(true);
    for (const id of ['stage-tutorial', 'stage-2', 'stage-3', 'stage-4', 'stage-5', 'stage-6', 'stage-ex1', 'stage-ex2', '', null, undefined]) {
      expect(forestGroundCapStage(id)).toBe(false);
    }
  });
});

describe.each(['stage-1', 'stage-7'])('%s の地面の絵の上端の延長', (stageId) => {
  it.each([
    ['430×932', 877.813953488372],
    ['375×667', 720.36],
  ])('スマホ %s は延長しない(今の地面のまま)', (_name, screenH) => {
    expect(groundCapTopFor(capInputFor(screenH, stageId))).toBeNull();
  });

  it('PC(論理の高さ540)は地面の上端が森1の不透明な下端より潜らせる量だけ上まで伸びる', () => {
    const i = capInputFor(540, stageId);
    const top = groundCapTopFor(i);
    expect(top).not.toBeNull();
    const farOpaqueBottom = horizonForestVisibleOpaqueBottom(i.farTop, i.farHeight, i.farOpaqueBottomFrac, i.farBottomFadePx);
    expect(top!).toBeLessThan(i.groundTop); // 上へ伸びる
    expect(top!).toBeCloseTo(farOpaqueBottom - FOREST_GROUND_CAP_TUCK_PX, 6); // 森1の下に潜る
    expect(FOREST_GROUND_CAP_TUCK_PX).toBeGreaterThanOrEqual(2);
    expect(FOREST_GROUND_CAP_TUCK_PX).toBeLessThanOrEqual(4);
  });

  it('森2が森1の不透明な下端まで覆っている時は延長しない', () => {
    const i = capInputFor(540, stageId);
    const farOpaqueBottom = horizonForestVisibleOpaqueBottom(i.farTop, i.farHeight, i.farOpaqueBottomFrac, i.farBottomFadePx);
    const nearTop = farOpaqueBottom - i.nearHeight * i.nearOpaqueTopFrac; // 不透明な上端=森1の下端ちょうど
    expect(groundCapTopFor({ ...i, nearTop })).toBeNull();
  });
});
