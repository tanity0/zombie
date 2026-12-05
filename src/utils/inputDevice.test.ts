import { describe, it, expect } from 'vitest';
import { blocksLandscape } from './inputDevice';

// research/PC_SUPPORT.md §13: 横持ちを止めるのはスマホ(タッチが主・短い辺600未満)だけ。
describe('横持ちを止めるか', () => {
  it('スマホ(タッチ・短い辺 360〜430)は止める=従来どおり', () => {
    for (const s of [320, 360, 375, 390, 414, 430]) expect(blocksLandscape(true, s)).toBe(true);
  });
  it('タブレット(タッチ・短い辺 744〜1024)は止めない', () => {
    for (const s of [744, 768, 810, 820, 834, 1024]) expect(blocksLandscape(true, s)).toBe(false);
  });
  it('スマホの実寸(短い辺×長い辺)は止める=細長い', () => {
    for (const [a, b] of [[320, 568], [360, 640], [375, 667], [360, 780], [375, 812], [390, 844], [414, 896], [430, 932], [344, 882]]) {
      expect(blocksLandscape(true, a, b)).toBe(true);
    }
  });
  it('折りたたみを開いた画面(四角に近い)は短い辺が600未満でも止めない', () => {
    expect(blocksLandscape(true, 466, 678)).toBe(false); // 社長の実機・Safari(2026-12-02)
    expect(blocksLandscape(true, 540, 720)).toBe(false);
  });
  it('折りたたみ: 画面は細長く伝えても窓が四角に近ければ止めない', () => {
    expect(blocksLandscape(true, 360, 800, 600, 800)).toBe(false);
    expect(blocksLandscape(true, 344, 882, 540, 720)).toBe(false);
  });
  it('スマホの横持ちは窓も細長いので止める', () => {
    expect(blocksLandscape(true, 430, 932, 430, 932)).toBe(true);
    expect(blocksLandscape(true, 390, 844, 360, 780)).toBe(true); // 0.46 前後
    expect(blocksLandscape(true, 375, 667, 320, 667)).toBe(true);
  });
  it('マウスのある端末は大きさに関係なく止めない', () => {
    expect(blocksLandscape(false, 390)).toBe(false);
    expect(blocksLandscape(false, 1080)).toBe(false);
  });
});
