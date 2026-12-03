// FEEL_LAB — 手触り実験室の画面の重ね(描くだけ。値は utils/feelLab・状態は utils/feelLabRuntime を読む)。
//  6. 連続ヒットの数字(段 50/100/200 で大きくなり、段が上がった瞬間に膨らむ)
// (7. 来た向きの赤い縁・9. 低体力の色抜けは本編へ採用=pixi/hitFeelOverlay が実験室でもそのまま描く。)
// 負荷: 実験室の外では作られない。中では文字1つ(文字の作り直しは数が変わった時だけ)。
import { Container, Text } from 'pixi.js';
import { feelComboTextScale, FEEL_COMBO_WINDOW_MS } from '../utils/feelLab';
import { feelLab } from '../utils/feelLabRuntime';
import { FONT_STACK } from '../config/font';
import { FEEL_ROLL, degToRad, rollEnv } from '../utils/feelLabCamera';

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

// ---- カメラワーク C 傾き(実験室だけ・値と式は utils/feelLabCamera)。A 漂い/B 見せ場/D ピント送りは本編へ採用=pixi/battleCamRig。 ----
/** 今フレームの傾き(満の強さでの回転 rad)。実験室の外では呼ばれない(pixiScene が isFeelLabRun で分ける)。 */
export const feelLabRollTheta = (now: number): number =>
  degToRad(FEEL_ROLL.rollPeakDeg) * rollEnv(now - feelLab.rollAt) * feelLab.rollSign;
