// FEEL_LAB — 手触り実験室の画面の重ね(描くだけ。値は utils/feelLab・状態は utils/feelLabRuntime を読む)。
//  6. 連続ヒットの数字(段 50/100/200 で大きくなり、段が上がった瞬間に膨らむ)
// (7. 来た向きの赤い縁・9. 低体力の色抜けは本編へ採用=pixi/hitFeelOverlay が実験室でもそのまま描く。)
// 負荷: 実験室の外では作られない。中では文字1つ(文字の作り直しは数が変わった時だけ)。
import { Container, Text } from 'pixi.js';
import { feelComboTextScale, FEEL_COMBO_WINDOW_MS } from '../utils/feelLab';
import { feelLab } from '../utils/feelLabRuntime';
import { FONT_STACK } from '../config/font';
import {
  FEEL_CAM, POST_IDENTITY, type CamPost, buildCamPost, composeContainer, driftPost, fitStrength, focusEnv, focusPullY,
  rollEnv, showcaseEnv, smooth01, stepDriftPhase,
} from '../utils/feelLabCamera';

const COMBO_COLORS = [0xf5f5f4, 0xbef264, 0xfbbf24, 0xfff7dc] as const;

export class FeelLabOverlay {
  private root = new Container();
  private combo: Text;
  private comboShown = -1;
  private comboFillTier = -1;

  constructor(parent: Container) {
    this.combo = new Text({
      text: '',
      style: {
        fontFamily: FONT_STACK, fontSize: 28, fontWeight: '900', fill: 0xffffff,
        stroke: { color: 0x0b0b0f, width: 5 }, padding: 6, // 字はゲームの FONT_STACK(汎用の等幅+字間だと最後の字が切れた・実画で確認)
      },
    });
    this.combo.anchor.set(0, 0.5);
    this.root.addChild(this.combo);
    parent.addChild(this.root);
  }

  sync(now: number, h: number): void {
    this.root.visible = true;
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
  }

  /** 実験室の外へ出た時: 全部隠す。 */
  hide(): void {
    this.root.visible = false;
  }
}

// ---- カメラワーク(A 漂い / B 見せ場 / C 傾き / D ピント送り・値と式は utils/feelLabCamera) ----
// 描くだけ: worldGroup の拡縮・回転・位置を、本編のカメラが決めた値の「後掛け」として上書きする(判定・座標は不変)。
// 負荷: 毎フレーム数十回のスカラー演算(安全の当て込みの二分探索 10回×点6つ)。フィルタ・テクスチャは足さない。

export class FeelLabCamRig {
  private driftPhase = 0;
  private suppress = 0;
  private lastNow = 0;
  /** 今フレームの後掛け(回転があるか=zwarp を止めるか・フィルタ枠/間引きの矩形を回転込みにするか)。 */
  post: CamPost = POST_IDENTITY;

  /**
   * 本編のカメラが worldGroup に入れた値(scale=z・position・回転0)の上に後掛けを合成する。
   * world=world.position(カメラのずらし)。toDisp=世界座標→world の中の表示座標(投影が無ければそのまま)。
   * player は世界座標。punchActive=自分の寄り演出/アテンションの最中。
   * slackX=横に画面の外まで描いてある幅(画面px)。戻り値=後掛けを入れたか。
   */
  apply(wg: Container, now: number, W: number, H: number, world: { x: number; y: number },
    toDisp: (x: number, y: number) => { x: number; y: number },
    player: { x: number; y: number }, punchActive: boolean, slackX: number): boolean {
    const dt = this.lastNow ? Math.min(100, Math.max(0, now - this.lastNow)) : 0;
    this.lastNow = now;
    this.driftPhase = stepDriftPhase(this.driftPhase, feelLab.camCombat && !punchActive, dt);
    // 自分の KILL/カウンターの寄りが始まったら見せ場を引っ込める(既存の演出が勝つ)。1次遅れ=パッと消えない。
    this.suppress += ((punchActive ? 1 : 0) - this.suppress) * (dt > 0 ? 1 - Math.exp(-dt / FEEL_CAM.suppressTauMs) : 0);
    const z = wg.scale.x || 1, px = wg.position.x, py = wg.position.y;
    const toScreen = (x: number, y: number) => { const d = toDisp(x, y); return { x: (world.x + d.x) * z + px, y: (world.y + d.y) * z + py }; };
    const drift = driftPost(now, smooth01(this.driftPhase), W);
    const show = showcaseEnv(now - feelLab.showAt) * (1 - this.suppress);
    const roll = rollEnv(now - feelLab.rollAt) * feelLab.rollSign;
    const e = toScreen(feelLab.showX, feelLab.showY);
    const pl = toScreen(player.x, player.y);
    const build = (t: number) => buildCamPost({ W, H, drift, show, enemyX: e.x, enemyY: e.y, roll, t, slackX });
    // 守る点: 自機・(見せ場の間は)相手と、相手→自機の先(予告は大抵この線の上に出る)。
    const pts = show > 0.001
      ? [pl, e, { x: pl.x + (pl.x - e.x) * 0.25, y: pl.y + (pl.y - e.y) * 0.25 }]
      : [pl];
    const t = show > 0.001 || roll !== 0 ? fitStrength(pts, W, H, build) : 1;
    const post = build(t);
    this.post = post;
    if (post.k === 1 && post.theta === 0 && post.dx === 0 && post.dy === 0) { wg.rotation = 0; return false; }
    const c = composeContainer(post, W, H, z, px, py);
    wg.scale.set(c.scale);
    wg.rotation = c.rotation;
    wg.position.set(c.x, c.y);
    return true;
  }

  /** D: ピント帯の焦点Y(表示座標)。送り先(世界)は dispY で表示座標へ写す。送りが無ければそのまま。 */
  focusY(baseDispY: number, now: number, dispY: (worldY: number) => number): number {
    const w = focusEnv(now - feelLab.focusAt);
    return w > 0 ? focusPullY(baseDispY, dispY(feelLab.focusY), w) : baseDispY;
  }

  /** 実験室の外へ出た時: 回転を戻して状態を空にする。 */
  reset(wg: Container): void {
    if (wg.rotation !== 0) wg.rotation = 0;
    this.driftPhase = 0; this.suppress = 0; this.lastNow = 0; this.post = POST_IDENTITY;
  }
}
