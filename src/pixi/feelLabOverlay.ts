// FEEL_LAB — 手触り実験室の画面の重ね(描くだけ。値は utils/feelLab・状態は utils/feelLabRuntime を読む)。
//  7. 来た向きの赤い縁(画面の4辺のうち、攻撃が来た側だけが赤く滲んで約0.4秒で引く。全画面の赤ではない)
//  9. 低体力(25%未満)で画面の色が抜けていく(画面全体に ColorMatrixFilter 1枚・慣性つきで出入り)
//  6. 連続ヒットの数字(段 50/100/200 で大きくなり、段が上がった瞬間に膨らむ)
// 負荷: 実験室の外では作られない。中では 4枚の絵+文字1つ(文字の作り直しは数が変わった時だけ)+低体力の間だけ全画面フィルタ1パス。
import { ColorMatrixFilter, Container, Sprite, Text, Texture, type Filter } from 'pixi.js';
import {
  feelVignetteAlpha, feelVignetteSides, feelDesatAmount, feelComboTextScale, FEEL_COMBO_WINDOW_MS,
} from '../utils/feelLab';
import { feelLab } from '../utils/feelLabRuntime';
import { FONT_STACK } from '../config/font';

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

const COMBO_COLORS = [0xf5f5f4, 0xbef264, 0xfbbf24, 0xfff7dc] as const;

export class FeelLabOverlay {
  private root = new Container();
  private left: Sprite;
  private right: Sprite;
  private top: Sprite;
  private bottom: Sprite;
  private combo: Text;
  private comboShown = -1;
  private comboFillTier = -1;
  private desat: ColorMatrixFilter | null = null;
  private desatCur = 0;
  private lastNow = 0;

  constructor(parent: Container) {
    const h = makeEdgeTexture(true), v = makeEdgeTexture(false);
    this.left = new Sprite(h);
    this.right = new Sprite(h);
    this.top = new Sprite(v);
    this.bottom = new Sprite(v);
    this.combo = new Text({
      text: '',
      style: {
        fontFamily: FONT_STACK, fontSize: 28, fontWeight: '900', fill: 0xffffff,
        stroke: { color: 0x0b0b0f, width: 5 }, padding: 6, // 字はゲームの FONT_STACK(汎用の等幅+字間だと最後の字が切れた・実画で確認)
      },
    });
    this.combo.anchor.set(0, 0.5);
    this.root.addChild(this.left, this.right, this.top, this.bottom, this.combo);
    parent.addChild(this.root);
  }

  sync(now: number, w: number, h: number, hpFrac: number, alive: boolean, stage: Container): void {
    const dt = this.lastNow ? Math.min(0.1, Math.max(0, (now - this.lastNow) / 1000)) : 0;
    this.lastNow = now;
    this.root.visible = true;

    // ---- 7. 来た向きの赤い縁 ----
    const a = feelVignetteAlpha(now - feelLab.hurtAt);
    const sides = feelVignetteSides(feelLab.hurtDirX, feelLab.hurtDirY);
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
    this.left.visible = this.left.alpha > 0.002;
    this.right.visible = this.right.alpha > 0.002;
    this.top.visible = this.top.alpha > 0.002;
    this.bottom.visible = this.bottom.alpha > 0.002;

    // ---- 6. 連続ヒットの数字 ----
    const c = feelLab.combo;
    const since = now - c.lastAt;
    if (c.count >= 5 && since < FEEL_COMBO_WINDOW_MS) {
      if (c.count !== this.comboShown) { this.combo.text = `${c.count} HITS`; this.comboShown = c.count; }
      const tier = feelLab.comboTier;
      if (tier !== this.comboFillTier) { this.combo.style.fill = COMBO_COLORS[Math.min(3, tier)]; this.comboFillTier = tier; } // 色の差し替えは文字の作り直しになる=段が変わった時だけ
      this.combo.scale.set(feelComboTextScale(tier, now - feelLab.comboTierAt));
      // 置き場所=左上の既存の COMBO(GameHUD・撃破の連続)の下。数えているものが違う(こちらは当たりの連続)ので並べて別に出す。
      this.combo.position.set(18, Math.min(h * 0.5, 226));
      // 最後の 0.5秒で消えていく(段は窓が切れるまで保つ)。
      this.combo.alpha = since > FEEL_COMBO_WINDOW_MS - 500 ? (FEEL_COMBO_WINDOW_MS - since) / 500 : 1;
      this.combo.visible = true;
    } else {
      this.combo.visible = false;
    }

    // ---- 9. 低体力の色抜け(慣性: 目標へ指数で寄る) ----
    const target = alive ? feelDesatAmount(hpFrac) : 0;
    this.desatCur += (target - this.desatCur) * Math.min(1, dt * 5);
    if (Math.abs(target - this.desatCur) < 0.002) this.desatCur = target;
    this.applyDesat(stage);
  }

  /** 実験室の外へ出た(描画のフレームが回った)時: 全部隠し、色抜けを外す。 */
  hide(stage: Container): void {
    if (!this.root.visible && this.desatCur === 0) return;
    this.root.visible = false;
    this.desatCur = 0;
    this.lastNow = 0;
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
