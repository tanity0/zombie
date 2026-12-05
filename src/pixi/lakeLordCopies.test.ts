// 湖の主の本体に重ねて描く写し(被弾の白・縁の光・水面の映り)が、本体と同じ位置・大きさ・水面の切り取り・透けで描かれることの網。
// 社長報告2026-12-01「またボスの絵が分離してる」: 裏回りの透け(v0.25.6030)が本体だけに掛かり、被弾の白い影絵が満の濃さで残って
// 「白い塊」として本体から分かれて見えた。描画のコードはユニットテストしない(CLAUDE.md)ので、ソースの形で止める。
// 網の範囲(正直に書く): 文字列の形を見るだけ。実際の画面の一致はヘッドレスの記録(本体と写しの getBounds の比較)で確かめた。
import { describe, it, expect } from 'vitest';

const SOURCES = import.meta.glob(['./pixiScene.ts', './weatherWet.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const src = SOURCES['./pixiScene.ts'];
const wet = SOURCES['./weatherWet.ts'];

describe('湖の主の写し', () => {
  it('裏回りの透けは、本体と被弾の白(hitFlash)の両方に同じ値で掛かる', () => {
    const i = src.indexOf("if (e.type === 'lake-lord' && e.lakeLord && !isCorpse(e) && tex) {");
    expect(i).toBeGreaterThan(0);
    const block = src.slice(i, src.indexOf('\n    }\n', i));
    expect(block).toContain('view.sprite.alpha *= this.lakeLordBehindAlpha');
    expect(block).toContain('view.hitFlash.alpha *= this.lakeLordBehindAlpha');
    // 被弾の白の濃さを決める所(hf.alpha = …)より後で掛ける(先に掛けると上書きされる)。
    const lastHf = src.lastIndexOf('hf.alpha = flashT * ENEMY_HIT_FLASH_STRENGTH * artFade');
    expect(lastHf).toBeGreaterThan(0);
    expect(i).toBeGreaterThan(lastHf);
  });

  it('被弾の白は本体のテクスチャ(水面で切った絵)の白い影絵を、本体と同じ anchor・位置・倍率・傾き・回転で貼る', () => {
    const at = src.indexOf('hf.texture = this.whiteSilhouette(view.sprite.texture) ?? view.sprite.texture;\n        hf.anchor');
    expect(at).toBeGreaterThan(0);
    const seg = src.slice(at, at + 600);
    for (const k of ['hf.anchor.set(view.sprite.anchor.x, view.sprite.anchor.y)', 'hf.position.set(view.sprite.position.x, view.sprite.position.y)',
      'hf.scale.set(view.sprite.scale.x, view.sprite.scale.y)', 'hf.skew.set(view.sprite.skew.x, view.sprite.skew.y)', 'hf.rotation = view.sprite.rotation']) {
      expect(seg).toContain(k);
    }
  });

  it('縁の光は本体のテクスチャから焼き、本体の位置・倍率・濃さを写す', () => {
    expect(src).toContain('const ta = this.rimTexture(sp.texture, ba, shown);');
    expect(src).toContain('s2.position.set(sp.position.x, sp.position.y);');
    expect(src).toContain('s2.scale.set(sp.scale.x / bake.f, sp.scale.y / bake.f);');
    expect(src).toContain('s2.alpha = Math.min(1, sp.alpha * r!.k * w * RIM_GAIN * boost);');
  });

  it('水面の映りは見えている所(trim)の寸法で返し、切り口を足元に合わせる(utils/mirrorPlace)', () => {
    expect(wet).toContain('mirrorBelowFoot(');
    expect(wet).toContain('trim: tex.trim');
    expect(wet).not.toMatch(/r\.scale\.set\(\(a\.w \/ tw\)/);
  });
});
