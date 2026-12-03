// 手触りの本編採用分の画面の重ね(描くだけ。値は utils/hitFeel・状態は utils/hitFeelRuntime を読む)。社長採用2026-12-03「推薦の形で採用」。
//  7. 来た向きの赤い縁(画面の4辺のうち、攻撃が来た側だけが赤く滲んで約0.4秒で引く。全画面の赤ではない)
//  9. 低体力(25%未満)で画面の色が抜けていく(画面全体に ColorMatrixFilter 1枚・慣性つきで出入り)
// 負荷: 4枚の絵(被弾の後0.4秒だけ見える・ほかの時は visible=false)+低体力の間だけ全画面フィルタ1パス。
// 手触り実験室でもこれがそのまま効く(実験室の重ね=pixi/feelLabOverlay は連続ヒットの数字だけ)。
import { ColorMatrixFilter, Container, Sprite, Texture, type Filter } from 'pixi.js';
import { hitVignetteAlpha, hitVignetteSides, lowHpDesatAmount } from '../utils/hitFeel';
import { hitFeel } from '../utils/hitFeelRuntime';

/** 端から内へ消える赤(横向き=左が濃い / 縦向き=上が濃い)。 */
const makeEdgeTexture = (horizontal: boolean): Texture => {
  const c = document.createElement('canvas');
  c.width = horizontal ? 256 : 4;
  c.height = horizontal ? 4 : 256;
  const g = c.getContext('2d');
  if (g) {
    const grad = horizontal ? g.createLinearGradient(0, 0, 256, 0) : g.createLinearGradient(0, 0, 0, 256);
    // 縁は濃い血の赤、途中で朱へ寄りながら透ける(一様な減衰にしない)。
    grad.addColorStop(0, 'rgba(150,8,12,0.95)');
    grad.addColorStop(0.22, 'rgba(200,24,20,0.62)');
    grad.addColorStop(0.6, 'rgba(230,50,30,0.16)');
    grad.addColorStop(1, 'rgba(230,50,30,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, c.width, c.height);
  }
  return Texture.from(c);
};

export class HitFeelOverlay {
  private root = new Container();
  private left: Sprite;
  private right: Sprite;
  private top: Sprite;
  private bottom: Sprite;
  private desat: ColorMatrixFilter | null = null;
  private desatCur = 0;
  private lastNow = 0;

  constructor(parent: Container) {
    const h = makeEdgeTexture(true), v = makeEdgeTexture(false);
    this.left = new Sprite(h);
    this.right = new Sprite(h);
    this.top = new Sprite(v);
    this.bottom = new Sprite(v);
    this.root.addChild(this.left, this.right, this.top, this.bottom);
    parent.addChild(this.root);
  }

  sync(now: number, w: number, h: number, hpFrac: number, alive: boolean, stage: Container): void {
    const dt = this.lastNow ? Math.min(0.1, Math.max(0, (now - this.lastNow) / 1000)) : 0;
    this.lastNow = now;

    // ---- 7. 来た向きの赤い縁 ----
    const a = hitVignetteAlpha(now - hitFeel.hurtAt);
    if (a > 0) {
      const sides = hitVignetteSides(hitFeel.hurtDirX, hitFeel.hurtDirY);
      const edge = Math.max(90, Math.min(w, h) * 0.34);
      // 寸法は倍率で直に書く(width 代入は向きの符号を保つので、裏返しの絵に負の幅を渡せない)。絵=横 256×4 / 縦 4×256。
      this.left.position.set(0, 0); this.left.scale.set(edge / 256, h / 4);
      this.right.position.set(w, 0); this.right.scale.set(-edge / 256, h / 4);
      this.top.position.set(0, 0); this.top.scale.set(w / 4, edge / 256);
      this.bottom.position.set(0, h); this.bottom.scale.set(w / 4, -edge / 256);
      this.left.alpha = a * sides.left;
      this.right.alpha = a * sides.right;
      this.top.alpha = a * sides.top;
      this.bottom.alpha = a * sides.bottom;
    }
    this.left.visible = a > 0 && this.left.alpha > 0.002;
    this.right.visible = a > 0 && this.right.alpha > 0.002;
    this.top.visible = a > 0 && this.top.alpha > 0.002;
    this.bottom.visible = a > 0 && this.bottom.alpha > 0.002;

    // ---- 9. 低体力の色抜け(慣性: 目標へ指数で寄る) ----
    const target = alive ? lowHpDesatAmount(hpFrac) : 0;
    if (target === 0 && this.desatCur === 0) { if (this.desat) this.applyDesat(stage); return; }
    this.desatCur += (target - this.desatCur) * Math.min(1, dt * 5);
    if (Math.abs(target - this.desatCur) < 0.002) this.desatCur = target;
    this.applyDesat(stage);
  }

  // stage.filters は深層域のセピア(pixiScene.syncDeepZoneGrade)も触る=その直後に呼び、こちらの1枚だけを足し引きする。
  private applyDesat(stage: Container): void {
    const cur = (stage.filters as Filter[] | null) ?? [];
    const has = this.desat !== null && cur.includes(this.desat);
    if (this.desatCur > 0.003) {
      if (!this.desat) { this.desat = new ColorMatrixFilter(); this.desat.desaturate(); }
      this.desat.alpha = this.desatCur;
      if (!has) stage.filters = [...cur, this.desat];
    } else if (has) {
      stage.filters = cur.filter(f => f !== this.desat);
    }
  }
}
