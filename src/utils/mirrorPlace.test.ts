import { describe, it, expect } from 'vitest';
import { mirrorBelowFoot } from './mirrorPlace';

// 映りの Sprite(anchor 0.5,1)が pose のとき、コマの行 r(上から)が描かれる画面の y。
const rowY = (p: { y: number; sy: number }, origH: number, r: number) => p.y + (r - origH) * p.sy;

describe('mirrorBelowFoot(水面の逆さの映り)', () => {
  it('切っていない絵は従来の置き方と同じ(足元・箱の幅と高さ・0.85 の潰し)', () => {
    const p = mirrorBelowFoot({ x: 100, foot: 300, w: 60, h: 90, flip: false, origW: 40, origH: 60 }, 0.85);
    expect(p).toEqual({ x: 100, y: 300, sx: 60 / 40, sy: -(90 / 60) * 0.85 });
    const f = mirrorBelowFoot({ x: 100, foot: 300, w: 60, h: 90, flip: true, origW: 40, origH: 60, trim: null }, 0.85);
    expect(f.sx).toBe(-60 / 40);
    expect(f.x).toBe(100);
  });

  it('湖の主(下を切った絵): 映りは本体と同じ倍率で、切り口(水面)が足元に来る', () => {
    // コマ 162×152 の下 52 行を切った絵(trim 0,0,162,100)を 3倍で描いた=箱は 486×300。
    const k = 3, origW = 162, origH = 152, cut = 52;
    const trim = { x: 0, y: 0, width: origW, height: origH - cut };
    const a = { x: 500, foot: 700, w: origW * k, h: (origH - cut) * k, flip: false, origW, origH, trim };
    const p = mirrorBelowFoot(a, 0.85);
    expect(p.sx).toBeCloseTo(k);                  // 横の倍率=本体と同じ
    expect(-p.sy).toBeCloseTo(k * 0.85);          // 縦=本体と同じ倍率×潰し(切った分で縮まない)
    expect(rowY(p, origH, origH - cut)).toBeCloseTo(700); // 切り口の行=水面=足元
    expect(rowY(p, origH, 0)).toBeCloseTo(700 + (origH - cut) * k * 0.85); // 頭は足元から見えている高さ×潰しだけ下
  });

  it('切り口に依らず、映りの長さは見えている高さに比例(浮上の途中も本体と同じ倍率)', () => {
    for (const cut of [0, 10, 60, 120]) {
      const trim = cut ? { x: 0, y: 0, width: 162, height: 152 - cut } : null;
      const p = mirrorBelowFoot({ x: 0, foot: 0, w: 162 * 2, h: (152 - cut) * 2, flip: false, origW: 162, origH: 152, trim }, 0.85);
      expect(-p.sy).toBeCloseTo(2 * 0.85);
      expect(rowY(p, 152, 152 - cut)).toBeCloseTo(0);
    }
  });

  it('横に寄った trim(アトラスの切り詰め)でも、見えている所の中心が箱の中心に来る(反転しても)', () => {
    const trim = { x: 10, y: 5, width: 20, height: 40 };
    for (const flip of [false, true]) {
      const p = mirrorBelowFoot({ x: 200, foot: 400, w: 40, h: 80, flip, origW: 40, origH: 50, trim }, 1);
      const cx = p.x + ((trim.x + trim.width / 2) - 20) * p.sx; // 見えている所の中心の画面 x
      expect(cx).toBeCloseTo(200);
      expect(rowY(p, 50, trim.y + trim.height)).toBeCloseTo(400);
    }
  });
});
