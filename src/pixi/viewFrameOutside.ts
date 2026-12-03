// 試作(research/VIEWPORT_FRAME.md 段階1・`?viewframe=1` の時だけ作られる): 窓の外側(左右/下)を暗く沈める板。
// 外側にも世界の続き(地面・遠景・敵)は描かれる(★物差し②=描画の範囲は実画面)。遊びの上では外側=暗くして情報を出さない(★未決 #2)。
// 境目は edge(論理px)の幅で段々に濃くする(くっきりした枠線にしない)。stage の一番上に置く(DOM の HUD は別)。
// 負荷 1/10: Graphics 1枚・寸法が変わった時だけ描き直す(毎フレームは「一番上に居るか」の確認だけ)。
import { Container, Graphics } from 'pixi.js';
import type { ViewFrame, ViewFrameParams } from '../utils/viewFrame';

const STEPS = 8;

export class ViewFrameOutside {
  readonly g = new Graphics();
  constructor(private readonly stage: Container) {
    this.g.label = 'viewFrameOutside';
    this.g.eventMode = 'none';
    stage.addChild(this.g);
  }
  layout(f: ViewFrame, p: ViewFrameParams): void {
    const g = this.g;
    g.clear();
    if (p.dark <= 0 || f.outside.length === 0) return;
    const { win } = f;
    const e = Math.max(0, p.edge);
    // 本体(境目のぼかしの外側)は一枚で塗る。
    const left = win.x, right = win.x + win.w, bottom = win.y + win.h;
    const hasSides = left > 0.5;
    const hasBottom = f.logicalH - bottom > 0.5;
    if (hasSides) {
      g.rect(-1, -1, Math.max(0, left - e) + 1, f.logicalH + 2).fill({ color: 0x000000, alpha: p.dark });
      g.rect(right + e, -1, Math.max(0, f.logicalW - right - e) + 1, f.logicalH + 2).fill({ color: 0x000000, alpha: p.dark });
    }
    if (hasBottom) g.rect(left, bottom + e, win.w, Math.max(0, f.logicalH - bottom - e) + 1).fill({ color: 0x000000, alpha: p.dark });
    if (e <= 0) return;
    // 境目: 窓の縁から外へ向かって段々に濃く(smoothstep ではなく後ろ寄りに溜める曲線=縁はすぐには暗くならない)。
    const sw = e / STEPS;
    for (let i = 0; i < STEPS; i++) {
      const t = (i + 1) / STEPS;
      const a = p.dark * t * t;
      if (hasSides) {
        g.rect(left - e + (STEPS - 1 - i) * sw, -1, sw, f.logicalH + 2).fill({ color: 0x000000, alpha: a });
        g.rect(right + i * sw, -1, sw, f.logicalH + 2).fill({ color: 0x000000, alpha: a });
      }
      if (hasBottom) g.rect(left, bottom + i * sw, win.w, sw).fill({ color: 0x000000, alpha: a });
    }
  }
  /** stage に後から足された層より上に居続ける。 */
  keepOnTop(): void {
    const st = this.stage;
    if (st.children[st.children.length - 1] !== this.g) st.addChild(this.g);
  }
}
