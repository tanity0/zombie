// 武器の技 第2便(research/WEAPON_TECHNIQUES.md §2)の絵。★描くだけ。判定・位置は utils/gunTechRun.ts(getGunTechView)・
// utils/newGunsTick.ts(留まる塊=ブラックホール)・store(signalStrikes の隕石)を読む。
//
// 2分類(CLAUDE.md):
//  - 判定を持つ床・落ちる所(凍結弾の冷気・ブラックホールの本体と引き寄せの範囲・流星と隕石の落ちる所の印)は、判定と同じ半径で描く。
//    判定は世界の真円(中心からの距離)なので、投影(既定)では頂点ごとに投影する厳密な円(projCircle)、`?proj=0` では真円で描く。
//    落ちる所の印は、落ちる時刻(=当たる時刻)に消える(リストから消えた瞬間に描かなくなる)。プレイヤーの技なので赤い予告・流星の文法は使わない。
//  - 飛んでいる弾・光弾・隕石・尾・砕け・筋・影・中の輪は派手さの絵(判定なし)。投影では、地面の物は寝かせた円(projFlatCircle)、
//    宙の物は地面の点を投影して高さを足した点(projLiftPointInto)へ写す。
// 色: 赤(敵の攻撃のカウンター対象)・紫(カウンター不可の敵の攻撃)は使わない。冷気=氷の水色/白・ブラックホールは黒い芯と白い縁・星=淡い青白・隕石=白熱の金。
// 強glow(投影影を落とす光源)は使わない。図形は上限つき: 投げ弾≤8・冷気≤4(氷塊は1つに6)・光弾≤24・隕石≤4・塊≤1・筋≤12。
import { Container, Graphics, Sprite, Texture, type FillInput, type StrokeStyle } from 'pixi.js';
import { getTexture } from './pixiTextures';
import { projCircle, projFlatCircle, projFlatArcLine, projSimFrom } from './projDraw';
import { projectInto, makeProjPoint, type ProjFrame } from '../utils/perspectiveProjection';
import { projFxScale } from '../utils/projFx';
import { projLiftPointInto, makeProjLiftPoint } from '../utils/projLift';
import { getGunTechView } from '../utils/gunTechRun';
import { getNewGunsView } from '../utils/newGunsTick';
import { blobHitRadius, blobLifeMs, BLOB_FADE_MS, type BlobShot } from '../utils/blobShot';
import { lobPoint } from '../utils/weaponTechniques';
import { WT_LOB_PEAK_PX, WT_METEOR_PEAK_PX, WT_METEOR_HIT_RADIUS_PX } from '../data/weaponTechniques';
import type { SignalStrike } from '../utils/signalLauncher';
import type { Player } from '../types/game';

const ICE = 0xa5e6ff;
const ICE_HI = 0xeefaff;
const FIRE = 0xffa64a;
const FIRE_HI = 0xfff1cf;
const STAR = 0x9fd8ff;
const STAR_HI = 0xe8f6ff;
const HOLE = 0x07080c;
const HOLE_RIM = 0xf4f1ea;
const HOLE_PULL = 0xcfd6dc;
const GOLD = 0xf2c75c;
const GOLD_HI = 0xfff1c4;
const METEOR_HOT = 0xfff3d6;
const METEOR_RIM = 0xffc16b;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const easeOut = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
const easeIn = (t: number): number => { const c = clamp01(t); return c * c; };
/** id から 0..1 の決まった値(氷塊の置き方・揺らぎを個体ごとに変える)。 */
const seedOf = (id: string, k = 0): number => {
  let h = 2166136261 ^ k;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
};

const ICE_BLOCKS = 6;
const PP = makeProjPoint();
const PL = makeProjLiftPoint();

export class GunTechFx {
  private readonly ground = new Graphics();
  private readonly fx = new Graphics();
  private readonly iceLayer = new Container();
  private readonly iceViews = new Map<string, Sprite[]>();
  /** 今フレームの投影の枠(null=`?proj=0` の描き方)。 */
  private pf: ProjFrame | null = null;

  constructor(groundLayer: Container, effectLayer: Container) {
    groundLayer.addChild(this.ground);
    effectLayer.addChild(this.iceLayer);
    effectLayer.addChild(this.fx);
  }

  sync(player: Player, strikes: readonly SignalStrike[], gameTime: number, pf: ProjFrame | null = null): void {
    this.pf = pf;
    const g = this.ground, f = this.fx;
    g.clear(); f.clear();
    const v = getGunTechView();
    this.drawFrosts(g, f, v.frosts, gameTime);
    for (const l of v.lobs) this.drawLob(g, f, l, gameTime);
    for (const t of v.stars) this.drawStar(g, f, t, gameTime);
    for (const s of strikes) if (s.meteorAt !== undefined && gameTime < s.dueAt) this.drawMeteor(g, f, s, gameTime);
    for (const b of getNewGunsView().blobs) if (b.hold) this.drawHole(g, f, b, gameTime);
    for (const t of v.tracers) this.drawTracer(g, f, t, player, gameTime);
  }

  // ── 描き方の部品(投影の有無で分ける) ──
  /** 判定の円(半径そのもの)。投影では頂点ごとに投影する厳密な円。 */
  private hitCircle(g: Graphics, x: number, y: number, r: number, fill?: FillInput, stroke?: StrokeStyle): void {
    if (this.pf) { projCircle(g, this.pf, x, y, r, fill, stroke, 's'); return; }
    if (fill !== undefined) g.circle(x, y, r).fill(fill);
    if (stroke !== undefined) g.circle(x, y, r).stroke(stroke);
  }
  /** 判定の無い地面の円(影・中の輪)。投影では寝かせた円。 */
  private flatCircle(g: Graphics, x: number, y: number, r: number, fill?: FillInput, stroke?: StrokeStyle): void {
    if (this.pf) { projFlatCircle(g, this.pf, x, y, r, fill, stroke, 'fx'); return; }
    if (fill !== undefined) g.ellipse(x, y, r, r * 0.5).fill(fill);
    if (stroke !== undefined) g.ellipse(x, y, r, r * 0.5).stroke(stroke);
  }
  /** 判定の無い地面の弧(ブラックホールの縁の渦)。 */
  private flatArc(g: Graphics, x: number, y: number, r: number, a0: number, a1: number, stroke: StrokeStyle): void {
    if (this.pf) { projFlatArcLine(g, this.pf, x, y, r, a0, a1, stroke, 'fx'); return; }
    g.arc(x, y, r, a0, a1).stroke(stroke);
  }
  /** 宙の点(地面の点 gx,gy から高さ h)に、半径 r の丸を描く。投影では地面の点を投影して高さを足した所へ写す。 */
  private airDot(g: Graphics, gx: number, gy: number, h: number, r: number, fill: FillInput): void {
    const n0 = this.pf ? g.context.instructions.length : 0;
    g.circle(gx, gy - h, r).fill(fill);
    if (this.pf) {
      const q = projLiftPointInto(this.pf, gx, gy, h, PL);
      const k = projFxScale(q.s);
      projSimFrom(g, n0, gx, gy - h, q.x, q.y, k, k, q.alpha);
    }
  }
  /** 宙の点の画面の位置(投影なしなら world のまま)。 */
  private airPos(gx: number, gy: number, h: number): { x: number; y: number; k: number; a: number } {
    if (!this.pf) return { x: gx, y: gy - h, k: 1, a: 1 };
    const q = projLiftPointInto(this.pf, gx, gy, h, PL);
    return { x: q.x, y: q.y, k: projFxScale(q.s), a: q.alpha };
  }

  /** 焼夷弾・凍結弾の投げた弾: 放物線の弾と、地面の影(落ちるほど締まって濃くなる)。 */
  private drawLob(g: Graphics, f: Graphics, l: ReturnType<typeof getGunTechView>['lobs'][number], gameTime: number): void {
    const u = clamp01((gameTime - l.at) / Math.max(1, l.landAt - l.at));
    const fire = l.tech === 'incendiary';
    const q = lobPoint(l.sx, l.sy, l.tx, l.ty, u, WT_LOB_PEAK_PX);
    this.flatCircle(g, q.x, q.y, 9 - 3 * u, { color: 0x0b0a08, alpha: 0.18 + 0.25 * u });
    // 尾(3つ前の位置ほど小さく薄く)。
    for (let k = 3; k >= 1; k--) {
      const p = lobPoint(l.sx, l.sy, l.tx, l.ty, Math.max(0, u - k * 0.04), WT_LOB_PEAK_PX);
      this.airDot(f, p.x, p.y, p.h, 5 - k, { color: fire ? FIRE : ICE, alpha: 0.5 - k * 0.12 });
    }
    this.airDot(f, q.x, q.y, q.h, 9, { color: fire ? FIRE : ICE, alpha: 0.35 });
    this.airDot(f, q.x, q.y, q.h, 5, { color: fire ? FIRE_HI : ICE_HI, alpha: 0.95 });
  }

  /** 凍結弾の冷気: 判定と同じ半径の地面の円(出る時は濃さが立ち上がり、終わる時刻に消え切る)+中の氷塊+舞う氷の粒。 */
  private drawFrosts(g: Graphics, f: Graphics, frosts: ReturnType<typeof getGunTechView>['frosts'], gameTime: number): void {
    const seen = new Set<string>();
    const blockTex = getTexture('skadi-ice-block');
    for (const c of frosts) {
      seen.add(c.id);
      const age = gameTime - c.at;
      const life = Math.max(1, c.until - c.at);
      const inK = easeOut(age / 160);
      const outK = 1 - easeIn((age - (life - 360)) / 360); // 最後の 0.36 秒で加速しながら消える=終わる時刻に 0
      const a = inK * outK;
      // 判定の円(半径そのもの)。縁は白く、中は薄い水色。
      if (a > 0.001) {
        this.hitCircle(g, c.x, c.y, c.r, { color: ICE, alpha: 0.16 * a }, { width: 2.5, color: ICE_HI, alpha: 0.7 * a });
        this.flatCircle(g, c.x, c.y, c.r * 0.62, { color: ICE_HI, alpha: 0.07 * a });
        // 漂う冷気の粒(ゆっくり外へ流れて立ち昇り、薄れる・判定なし)。
        for (let i = 0; i < 10; i++) {
          const sd = seedOf(c.id, i);
          const ph = ((age / 1400) + sd) % 1;
          const ang = sd * Math.PI * 2 + age / 2600;
          const rr = c.r * (0.15 + 0.8 * easeOut(ph));
          this.airDot(f, c.x + Math.cos(ang) * rr, c.y + Math.sin(ang) * rr, 10 * ph, 2 + 3 * (1 - ph), { color: ICE_HI, alpha: 0.55 * (1 - ph) * a });
        }
      }
      // 氷塊(氷槍の床と同じ素材)。下端が接地・出る時は下からせり上がる(慣性)・消える時は沈んで薄れる。
      let views = this.iceViews.get(c.id);
      if (!views) {
        views = Array.from({ length: ICE_BLOCKS }, () => { const sp = new Sprite(blockTex ?? Texture.WHITE); sp.anchor.set(0.5, 0.92); this.iceLayer.addChild(sp); return sp; });
        this.iceViews.set(c.id, views);
      }
      for (let i = 0; i < views.length; i++) {
        const sp = views[i];
        if (!blockTex || a <= 0.001) { sp.visible = false; continue; }
        if (sp.texture !== blockTex) sp.texture = blockTex;
        const s1 = seedOf(c.id, 100 + i), s2 = seedOf(c.id, 200 + i);
        const ang = (i / views.length) * Math.PI * 2 + s1 * 0.8;
        const rr = c.r * (0.25 + 0.55 * s2);
        const grow = easeOut((age - i * 40) / 220);
        const size = (18 + 16 * s1) * (0.4 + 0.6 * grow);
        const sc = size / Math.max(1, sp.texture.height);
        const gx = c.x + Math.cos(ang) * rr, gy = c.y + Math.sin(ang) * rr; // 判定の円の中の地面の点(投影なしでも縦は潰さない=判定の円の中)
        const sink = (1 - grow) * 6 + (1 - outK) * 6;
        let k = 1, alphaK = 1, px = gx, py = gy;
        if (this.pf) { const q = projectInto(this.pf, gx, gy, PP); px = q.x; py = q.y; k = projFxScale(q.s); alphaK = q.alpha; }
        sp.scale.set((s2 > 0.5 ? -sc : sc) * k, sc * (0.9 + 0.1 * outK) * k);
        sp.position.set(px, py + sink * k);
        sp.zIndex = py;
        sp.alpha = 0.9 * grow * a * alphaK;
        sp.visible = sp.alpha > 0.02;
      }
    }
    for (const [id, views] of this.iceViews) {
      if (seen.has(id)) continue;
      for (const sp of views) sp.destroy();
      this.iceViews.delete(id);
    }
  }

  /**
   * 流星: 落ちる所の印(判定と同じ半径・着弾で消える)と、放物線で上がって落ちる光弾。
   * 印は縁だけで始め、落ちる直前(最後の 3 割)にだけ薄い塗りが締まって濃くなる(12個並んでも地面が霞まない)。
   */
  private drawStar(g: Graphics, f: Graphics, t: ReturnType<typeof getGunTechView>['stars'][number], gameTime: number): void {
    const u = clamp01((gameTime - t.at) / Math.max(1, t.landAt - t.at));
    const late = easeIn((u - 0.7) / 0.3);
    const R = WT_METEOR_HIT_RADIUS_PX;
    this.hitCircle(g, t.x, t.y, R,
      late > 0.001 ? { color: STAR, alpha: 0.16 * late } : undefined,
      { width: 1.5, color: STAR_HI, alpha: 0.12 + 0.18 * easeIn(u) + 0.4 * late });
    // 光弾: 上がりは速く降りは緩む見え(着地の時刻は変えない)。尾を3つ。
    const ud = 1 - Math.pow(1 - u, 1.25);
    for (let k = 3; k >= 0; k--) {
      const q = lobPoint(t.fromX, t.fromY, t.x, t.y, Math.max(0, ud - k * 0.03), WT_METEOR_PEAK_PX);
      const core = 5 + 2.5 * (q.h / WT_METEOR_PEAK_PX);
      if (k === 0) this.airDot(f, q.x, q.y, q.h, core * 1.6, { color: STAR, alpha: 0.18 }); // 外の光は小さく薄く(12発並んでも霞まない)
      this.airDot(f, q.x, q.y, q.h, core * (k === 0 ? 1 : 0.75), { color: STAR_HI, alpha: 0.95 * [1, 0.5, 0.3, 0.15][k] });
    }
  }

  /** 隕石落とし: 落ちる所の印(判定と同じ半径・着弾の時刻に消える)と、上空から加速して落ちる隕石。 */
  private drawMeteor(g: Graphics, f: Graphics, s: SignalStrike, gameTime: number): void {
    const at = s.meteorAt ?? gameTime;
    const u = clamp01((gameTime - at) / Math.max(1, s.dueAt - at));
    const R = s.radius ?? 130;
    const k = easeIn(u);
    // 印: 判定と同じ半径の縁(地面の影が締まって濃くなる)+中へ寄る輪(派手さ)。
    this.hitCircle(g, s.x, s.y, R, { color: 0x120c04, alpha: 0.06 + 0.2 * k }, { width: 2.5, color: METEOR_RIM, alpha: 0.35 + 0.5 * k });
    this.flatCircle(g, s.x, s.y, R * (1 - 0.85 * k), undefined, { width: 1.5, color: METEOR_HOT, alpha: 0.25 + 0.5 * k });
    // 隕石: 最後の 0.9 秒だけ見える(上空から加速して落ちる・斜めに尾を引く)。地面の点は着弾点へ斜めに寄り、高さは重力で縮む。
    const fallMs = 900;
    const tf = clamp01((gameTime - (s.dueAt - fallMs)) / fallMs);
    if (tf <= 0) return;
    const fall = 1 - tf * tf;
    const H = 520;
    const gx = s.x + 160 * fall, gy = s.y, h = H * fall;
    for (let i = 6; i >= 1; i--) {
      // 尾: 少し前の位置(高い・外側)の点。
      const fb = Math.min(1, fall + i * 0.035);
      this.airDot(f, s.x + 160 * fb, gy, H * fb, 14 - i * 1.6, { color: METEOR_RIM, alpha: 0.45 - i * 0.06 });
    }
    this.airDot(f, gx, gy, h, 26, { color: METEOR_RIM, alpha: 0.35 });
    this.airDot(f, gx, gy, h, 15, { color: METEOR_HOT, alpha: 0.95 });
  }

  /** ブラックホール: 黒い芯(触れて削られる当たりと同じ半径)と白い縁の渦・引き寄せの範囲(半径そのもの)と、中へ吸われる輪。 */
  private drawHole(g: Graphics, f: Graphics, b: BlobShot, gameTime: number): void {
    const h = b.hold;
    if (!h) return;
    const age = gameTime - b.bornAt;
    const life = blobLifeMs(b);
    const fadeK = 1 - easeIn((age - (life - BLOB_FADE_MS)) / BLOB_FADE_MS);
    const inK = easeOut(age / 220);
    const a = fadeK * inK;
    if (a <= 0.001) return;
    const R = blobHitRadius(b, gameTime);
    const P = h.pullRadius;
    // 引き寄せの範囲(判定と同じ半径)と、外から中へ加速しながら縮む輪(吸い込み・派手さ)。
    this.hitCircle(g, b.x, b.y, P, { color: HOLE_PULL, alpha: 0.05 * a }, { width: 2, color: HOLE_PULL, alpha: 0.45 * a });
    for (let i = 0; i < 3; i++) {
      const ph = ((age / 900) + i / 3) % 1;
      const rr = R + (P - R) * (1 - easeIn(ph));
      this.flatCircle(g, b.x, b.y, rr, undefined, { width: 1.5, color: HOLE_RIM, alpha: 0.35 * ph * a });
    }
    // 渦の筋(外ほど遅く回る・中へ寄る)。地面の点。
    for (let i = 0; i < 8; i++) {
      const sd = seedOf(b.id, i);
      const ph = ((age / 700) + sd) % 1;
      const rr = R * 1.1 + (P * 0.7 - R) * (1 - easeIn(ph));
      const ang = sd * Math.PI * 2 + age / (180 + 220 * (rr / P));
      this.airDot(f, b.x + Math.cos(ang) * rr, b.y + Math.sin(ang) * rr, 0, 1.5 + 2 * ph, { color: HOLE_RIM, alpha: 0.7 * ph * a });
    }
    // 本体: 白い縁の輪(回る弧)と黒い芯=当たりの半径。
    this.flatCircle(f, b.x, b.y, R * 1.25, { color: HOLE_RIM, alpha: 0.18 * a });
    const spin = age / 160;
    this.flatArc(f, b.x, b.y, R * 1.08, spin, spin + Math.PI * 1.2, { width: 3, color: HOLE_RIM, alpha: 0.85 * a });
    this.flatArc(f, b.x, b.y, R * 1.08, spin + Math.PI * 1.45, spin + Math.PI * 1.85, { width: 2, color: HOLE_RIM, alpha: 0.6 * a });
    this.hitCircle(f, b.x, b.y, R, { color: HOLE, alpha: 0.92 * a });
  }

  /** STAY GOLD の1発: 宙の体から真下の地面へ走る筋(撃った瞬間が一番明るく、減速しながら細って消える)と着弾の地面の光。 */
  private drawTracer(g: Graphics, f: Graphics, t: ReturnType<typeof getGunTechView>['tracers'][number], player: Player, gameTime: number): void {
    const age = gameTime - t.at;
    const k = clamp01(age / 160);
    if (k >= 1) return;
    const top = this.airPos(t.x, t.y, t.h + player.height * 0.5);
    const bot = this.airPos(t.x, t.y, 0);
    const w = 4 * (1 - easeOut(k)) * bot.k;
    f.moveTo(top.x, top.y).lineTo(bot.x, bot.y).stroke({ width: w + 4 * bot.k, color: GOLD, alpha: 0.35 * (1 - k) * bot.a });
    f.moveTo(top.x, top.y).lineTo(bot.x, bot.y).stroke({ width: Math.max(0.5, w), color: GOLD_HI, alpha: 0.95 * (1 - k) * bot.a });
    this.flatCircle(g, t.x, t.y, 10 * (1 - k) + 4, { color: GOLD_HI, alpha: 0.6 * (1 - k) });
  }
}
