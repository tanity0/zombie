// 戦闘カメラの後掛け(A 漂い / B 見せ場 / D ピント送り・値と式は utils/battleCamera・合図は utils/battleCameraTick)。
// 描くだけ: worldGroup の拡縮・(実験室の傾きの間だけ)回転・位置を、本編のカメラが決めた値の「後掛け」として上書きする。
// 判定・座標・湧き/回収の可視域(useGameLoop の推定・runZoomTarget・文脈ズーム)は1つも変えない=それらを決めた後に掛かる。
// 負荷: 毎フレーム数十回のスカラー演算(見せ場の間だけ安全の当て込みの二分探索 10回×点3つ)。フィルタ・テクスチャは足さない。
import type { Container } from 'pixi.js';
import {
  BATTLE_CAM, POST_IDENTITY, type CamPost, buildCamPost, composeContainer, driftPost, driftWanted, fitStrength, focusEnv,
  focusPullY, showcaseEnv, smooth01, stepDriftPhase,
} from '../utils/battleCamera';
import { battleCam } from '../utils/battleCameraTick';

export class BattleCamRig {
  private driftPhase = 0;
  private suppress = 0;
  private lastNow = 0;
  /** 今フレームの後掛け(回転があるか=zwarp を止めるか・フィルタ枠/間引きの矩形を回転込みにするか。本編は回転 0)。 */
  post: CamPost = POST_IDENTITY;

  /**
   * 本編のカメラが worldGroup に入れた値(scale=z・position・回転0)の上に後掛けを合成する。
   * world=world.position(カメラのずらし)。toDisp=世界座標→world の中の表示座標(投影が無ければそのまま)。
   * player は世界座標。hold=自分の寄り演出/アテンションの最中(既存の演出が勝つ=漂いと見せ場を引っ込める)。
   * slackX=横に画面の外まで描いてある幅(画面px)。runPulling=走りの引きが始まっている(漂いを抜く)。
   * excluded=出さない場面(battleCamExcluded・漂いと見せ場を引っ込める)。theta=傾き(rad・実験室だけ・本編は 0)。
   * 戻り値=後掛けを入れたか。
   */
  apply(wg: Container, now: number, W: number, H: number, world: { x: number; y: number },
    toDisp: (x: number, y: number) => { x: number; y: number },
    player: { x: number; y: number }, hold: boolean, slackX: number,
    runPulling: boolean, excluded: boolean, theta: number, horizonY?: number): boolean {
    const dt = this.lastNow ? Math.min(100, Math.max(0, now - this.lastNow)) : 0;
    this.lastNow = now;
    this.driftPhase = stepDriftPhase(this.driftPhase, driftWanted(battleCam.combat, hold, runPulling, excluded), dt);
    // 自分の KILL/カウンターの寄りが始まったら見せ場を引っ込める(既存の演出が勝つ)。1次遅れ=パッと消えない。
    const sup = hold || excluded ? 1 : 0;
    this.suppress += (sup - this.suppress) * (dt > 0 ? 1 - Math.exp(-dt / BATTLE_CAM.suppressTauMs) : 0);
    const show = showcaseEnv(now - battleCam.showAt) * (1 - this.suppress);
    if (this.driftPhase === 0 && show <= 0 && theta === 0) { // 何も掛けない(本編のほとんどのフレーム)
      if (wg.rotation !== 0) wg.rotation = 0;
      this.post = POST_IDENTITY;
      return false;
    }
    const z = wg.scale.x || 1, px = wg.position.x, py = wg.position.y;
    const toScreen = (x: number, y: number) => { const d = toDisp(x, y); return { x: (world.x + d.x) * z + px, y: (world.y + d.y) * z + py }; };
    const drift = driftPost(now, smooth01(this.driftPhase), W);
    const e = toScreen(battleCam.showX, battleCam.showY);
    const pl = toScreen(player.x, player.y);
    const build = (t: number) => buildCamPost({ W, H, drift, show, enemyX: e.x, enemyY: e.y, theta, t, slackX, horizonY });
    // 守る点: 自機・(見せ場の間は)相手と、相手→自機の先(予告は大抵この線の上に出る)。
    const pts = show > 0.001
      ? [pl, e, { x: pl.x + (pl.x - e.x) * 0.25, y: pl.y + (pl.y - e.y) * 0.25 }]
      : [pl];
    const t = show > 0.001 || theta !== 0 ? fitStrength(pts, W, H, build) : 1;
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
    const w = battleCam.excluded ? 0 : focusEnv(now - battleCam.focusAt);
    return w > 0 ? focusPullY(baseDispY, dispY(battleCam.focusY), w) : baseDispY;
  }
}
