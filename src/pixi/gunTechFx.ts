// 武器の技 第2便(research/WEAPON_TECHNIQUES.md §2)の絵。★描くだけ。判定・位置は utils/gunTechRun.ts(getGunTechView)・
// utils/newGunsTick.ts(留まる塊=ブラックホール)・store(signalStrikes の隕石)を読む。
//
// 2分類(CLAUDE.md):
//  - 判定を持つ床・落ちる所(凍結弾の冷気・ブラックホールの引き寄せの範囲・流星と隕石の落ちる所の印)は、判定と同じ半径で描く。
//    ブラックホールの本体だけは塊弾の弾と同じ絵を少し大きく(pixi/newGunsFx.ts・社長指示2026-12-04)。
//    判定は世界の真円(中心からの距離)なので、投影(既定)では頂点ごとに投影する厳密な円(projCircle)、`?proj=0` では真円で描く。
//    落ちる所の印は、落ちる時刻(=当たる時刻)に消える(リストから消えた瞬間に描かなくなる)。プレイヤーの技なので赤い予告・流星の文法は使わない
//    (中の輪は「外→内へ縮む」形を使わず、中から外へ広がって消える脈の形)。
//  - 飛んでいる弾・光弾・隕石・尾・砕け・筋・影・着弾の物(炎の舌・氷片・光柱・岩片・砂埃・焦げ・薬莢)は派手さの絵(判定なし)。
//    投影では、地面の物は寝かせた円(projFlatCircle)/地面の点の投影、宙の物は地面の点を投影して高さを足した点(projLiftPointInto)へ写す。
// 着弾の物は gunTechRun の出来事(fx)から、経過時間の式と id の固定シードで描く(粒の状態を持たない・上限つき)。
// 消え方は物ごと: 炎=縮んで燃え尽きる / 氷=重力で落ちて砕ける / 岩=放物線で落ちて止まる / 焦げ=冷めて薄れる / 光=細って消える。
// 色: 赤(敵の攻撃のカウンター対象)・紫(カウンター不可の敵の攻撃)は使わない。
// 強glow(投影影を落とす光源)は使わない。Graphics の図形は出来事ごとに上限つき(出来事は最大64件)。
import { Container, Graphics, Sprite, Texture, type FillInput, type StrokeStyle } from 'pixi.js';
import { getTexture } from './pixiTextures';
import { projCircle, projFlatCircle, projSimFrom } from './projDraw';
import { projectInto, makeProjPoint, type ProjFrame } from '../utils/perspectiveProjection';
import { projFxScale } from '../utils/projFx';
import { projLiftPointInto, makeProjLiftPoint } from '../utils/projLift';
import { getGunTechView, type GunTechFxEvent } from '../utils/gunTechRun';
import { getNewGunsView } from '../utils/newGunsTick';
import { blobHitRadius, blobLifeMs, BLOB_FADE_MS, BLOB_RADIUS_PX, type BlobShot } from '../utils/blobShot';
import { HOLD_BLOB_DRAW_SCALE } from './newGunsFx';
import { lobPoint } from '../utils/weaponTechniques';
import { WT_LOB_PEAK_PX, WT_METEOR_PEAK_PX, WT_METEOR_HIT_RADIUS_PX, WT_STAY_GOLD_PEAK_PX } from '../data/weaponTechniques';
import type { SignalStrike } from '../utils/signalLauncher';
import type { Player } from '../types/game';

/**
 * `?sgpeak=` STAY GOLD の宙返りの見た目の高さ(px・既定=WT_STAY_GOLD_PEAK_PX・40〜200 にクランプ)。
 * 描画の高さだけに掛ける倍率(移動の距離・時間・判定・着弾の位置は不変)。
 */
export const SG_PEAK_SCALE = ((): number => {
  if (typeof window === 'undefined') return 1;
  const v = new URLSearchParams(window.location.search).get('sgpeak');
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? Math.max(40, Math.min(200, n)) / WT_STAY_GOLD_PEAK_PX : 1;
})();
/** 凝視の時だけの光線の色(白寄りの水色・凍結弾の ICE より白く緑み寄り)。通常のアイレーザーは変えない。 */
export const GAZE_CORE_TINT = 0xeafcff;
export const GAZE_HALO_TINT = 0x7fe3ff;

const ICE = 0xa5e6ff;
const ICE_HI = 0xeefaff;
const FIRE = 0xffa64a;
const FIRE_HI = 0xfff1cf;
const FIRE_DEEP = 0xd9531e;
const GLASS = 0x6b4a22;
/** 衝撃弾の玉(着弾の爆発の輪 rgba(255,214,150)・光 rgba(255,200,120) と同じ色系統)。 */
const IMPACT = 0xffc878;
const IMPACT_HI = 0xfff4dc;
const STAR = 0xffe2a6;
const STAR_HI = 0xfffbf0;
const HOLE_RIM = 0xf4f1ea;
const HOLE_PULL = 0xcfd6dc;
const HOLE_WARM = 0xffb070;
const GOLD = 0xf2c75c;
const GOLD_HI = 0xfff1c4;
const METEOR_HOT = 0xfff3d6;
const METEOR_RIM = 0xffc16b;
const ROCK = 0x3a2a20;
const SCORCH = 0x140d07;
const DUST = 0xd9c9a3;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const easeOut = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
const easeIn = (t: number): number => { const c = clamp01(t); return c * c; };
/** id から 0..1 の決まった値(氷塊の置き方・揺らぎを個体ごとに変える)。 */
const seedOf = (id: string, k = 0): number => {
  let h = 2166136261 ^ k;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
};
/** 出来事の番号 n と k から 0..1 の決まった値。 */
const hash = (n: number, k: number): number => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k + 0x27d4eb2f, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return ((h >>> 0) % 100000) / 100000;
};

const ICE_BLOCKS = 6;
const PP = makeProjPoint();
const PL = makeProjLiftPoint();
/** 画面の点(x,y)・投影の倍率 k・投影のフェード a。 */
interface SP { x: number; y: number; k: number; a: number }
/** ブラックホールが消えた瞬間の弾け(描画の側の出来事)。 */
interface HolePop { x: number; y: number; r: number; at: number; seed: number }
/** 凝視の照射の焦げ跡(地面の線)。 */
interface GazeMark { ax: number; ay: number; bx: number; by: number; at: number }
export interface GazeView { ax: number; ay: number; bx: number; by: number; at: number }

export class GunTechFx {
  private readonly ground = new Graphics();
  private readonly fx = new Graphics();
  private readonly iceLayer = new Container();
  private readonly iceViews = new Map<string, Sprite[]>();
  /** 今フレームの投影の枠(null=`?proj=0` の描き方)。 */
  private pf: ProjFrame | null = null;
  /** 隕石の来る向き(初めて見た時に決める=プレイヤーが動いても軌道が揺れない)。 */
  private readonly meteorDir = new Map<string, number>();
  /** 今いるブラックホール(消えた瞬間を知る)。 */
  private holeSeen = new Map<string, HolePop>();
  private holePops: HolePop[] = [];
  private gazeMarks: GazeMark[] = [];
  private lastTime = -1;

  constructor(groundLayer: Container, effectLayer: Container) {
    groundLayer.addChild(this.ground);
    effectLayer.addChild(this.iceLayer);
    effectLayer.addChild(this.fx);
  }

  sync(player: Player, strikes: readonly SignalStrike[], gameTime: number, pf: ProjFrame | null = null, gaze: GazeView | null = null): void {
    this.pf = pf;
    if (gameTime < this.lastTime) { this.meteorDir.clear(); this.holeSeen.clear(); this.holePops = []; this.gazeMarks = []; } // 新しいラン
    this.lastTime = gameTime;
    const g = this.ground, f = this.fx;
    g.clear(); f.clear();
    const v = getGunTechView();
    this.drawFrosts(g, f, v.frosts, gameTime);
    for (const l of v.lobs) this.drawLob(g, f, l, gameTime);
    for (const t of v.stars) this.drawStar(g, f, t, gameTime);
    const liveMeteor = new Set<string>();
    for (const s of strikes) if (s.meteorAt !== undefined && gameTime < s.dueAt) { liveMeteor.add(s.id); this.drawMeteor(g, f, s, player, gameTime); }
    for (const id of this.meteorDir.keys()) if (!liveMeteor.has(id)) this.meteorDir.delete(id);
    const liveHole = new Set<string>();
    for (const b of getNewGunsView().blobs) if (b.hold) { liveHole.add(b.id); this.drawHole(g, f, b, gameTime); }
    for (const [id, h] of this.holeSeen) if (!liveHole.has(id)) { this.holeSeen.delete(id); this.holePops.push({ ...h, at: gameTime }); }
    this.holePops = this.holePops.filter(h => gameTime - h.at < 520);
    for (const h of this.holePops) this.drawHolePop(f, h, gameTime);
    this.drawGaze(g, f, gaze, gameTime);
    for (const t of v.tracers) this.drawTracer(f, t, player, gameTime);
    for (const e of v.fx) this.drawEvent(g, f, e, gameTime);
  }

  // ── 描き方の部品(投影の有無で分ける) ──
  /** 判定の円(半径そのもの)。投影では頂点ごとに投影する厳密な円。 */
  private hitCircle(g: Graphics, x: number, y: number, r: number, fill?: FillInput, stroke?: StrokeStyle): void {
    if (this.pf) { projCircle(g, this.pf, x, y, r, fill, stroke, 's'); return; }
    if (fill !== undefined) g.circle(x, y, r).fill(fill);
    if (stroke !== undefined) g.circle(x, y, r).stroke(stroke);
  }
  /** 判定の無い地面の円(影・中の輪・焦げ・砂埃)。投影では寝かせた円。 */
  private flatCircle(g: Graphics, x: number, y: number, r: number, fill?: FillInput, stroke?: StrokeStyle): void {
    if (!(r > 0.2)) return;
    if (this.pf) { projFlatCircle(g, this.pf, x, y, r, fill, stroke, 'fx'); return; }
    if (fill !== undefined) g.ellipse(x, y, r, r * 0.5).fill(fill);
    if (stroke !== undefined) g.ellipse(x, y, r, r * 0.5).stroke(stroke);
  }
  /** 宙の点(地面の点 gx,gy から高さ h)に、半径 r の丸を描く。投影では地面の点を投影して高さを足した所へ写す。 */
  private airDot(g: Graphics, gx: number, gy: number, h: number, r: number, fill: FillInput): void {
    if (!(r > 0.1)) return;
    const n0 = this.pf ? g.context.instructions.length : 0;
    g.circle(gx, gy - h, r).fill(fill);
    if (this.pf) {
      const q = projLiftPointInto(this.pf, gx, gy, h, PL);
      const k = projFxScale(q.s);
      projSimFrom(g, n0, gx, gy - h, q.x, q.y, k, k, q.alpha);
    }
  }
  /** 宙の点の画面の位置(投影なしなら world のまま)。h=0 で地面の点。 */
  private airPos(gx: number, gy: number, h: number): SP {
    if (!this.pf) return { x: gx, y: gy - h, k: 1, a: 1 };
    if (h === 0) { const q = projectInto(this.pf, gx, gy, PP); return { x: q.x, y: q.y, k: projFxScale(q.s), a: q.alpha }; }
    const q = projLiftPointInto(this.pf, gx, gy, h, PL);
    return { x: q.x, y: q.y, k: projFxScale(q.s), a: q.alpha };
  }
  /** 宙の2点を結ぶ線(太さは投影の倍率で変わる)。 */
  private airLine(f: Graphics, x0: number, y0: number, h0: number, x1: number, y1: number, h1: number, width: number, color: number, alpha: number): void {
    const a = this.airPos(x0, y0, h0), b = this.airPos(x1, y1, h1);
    const al = alpha * Math.min(a.a, b.a);
    if (al <= 0.01 || width <= 0.05) return;
    f.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: width * (a.k + b.k) * 0.5, color, alpha: al, cap: 'round' });
  }
  /** 画面の点のまわりに回した細長いひし形(氷片・岩片)。 */
  private shard(f: Graphics, p: SP, len: number, wid: number, rot: number, color: number, alpha: number): void {
    if (alpha <= 0.01) return;
    const c = Math.cos(rot), s = Math.sin(rot);
    const L = len * p.k, W = wid * p.k;
    f.poly([p.x + c * L, p.y + s * L, p.x - s * W, p.y + c * W, p.x - c * L * 0.7, p.y - s * L * 0.7, p.x + s * W, p.y - c * W]).fill({ color, alpha: alpha * p.a });
  }
  /** 画面の点のまわりに回した長方形(薬莢・瓶)。 */
  private rect(f: Graphics, p: SP, w: number, h: number, rot: number, color: number, alpha: number): void {
    if (alpha <= 0.01) return;
    const c = Math.cos(rot), s = Math.sin(rot);
    const hw = w * 0.5 * p.k, hh = h * 0.5 * p.k;
    f.poly([
      p.x + c * hw - s * hh, p.y + s * hw + c * hh, p.x - c * hw - s * hh, p.y - s * hw + c * hh,
      p.x - c * hw + s * hh, p.y - s * hw - c * hh, p.x + c * hw + s * hh, p.y + s * hw - c * hh,
    ]).fill({ color, alpha: alpha * p.a });
  }
  /**
   * 重力つきの粒の宙の位置(τ 秒・地面の点から出て、外へ vh・上へ vz・重力 gr)。地面に着いたら止まる(bounce>0 なら1回だけ跳ねる)。
   * 戻り値 landed=止まった後の経過秒(止まる前は -1)。
   */
  private ballistic(x0: number, y0: number, h0: number, dx: number, dy: number, vh: number, vz: number, gr: number, tau: number, bounce = 0):
  { x: number; y: number; h: number; landed: number } {
    const t1 = (vz + Math.sqrt(vz * vz + 2 * gr * Math.max(0, h0))) / gr;
    if (tau <= t1) return { x: x0 + dx * vh * tau, y: y0 + dy * vh * tau, h: Math.max(0, h0 + vz * tau - 0.5 * gr * tau * tau), landed: -1 };
    let d = vh * t1;
    if (bounce > 0) {
      const vz2 = vz * bounce + 0.5 * gr * t1 * bounce; // 着いた時の落ちる速さ×反発
      const t2 = (2 * vz2) / gr;
      const tb = tau - t1;
      if (tb <= t2) { d += vh * 0.5 * tb; return { x: x0 + dx * d, y: y0 + dy * d, h: Math.max(0, vz2 * tb - 0.5 * gr * tb * tb), landed: -1 }; }
      d += vh * 0.5 * t2;
      return { x: x0 + dx * d, y: y0 + dy * d, h: 0, landed: tau - t1 - t2 };
    }
    return { x: x0 + dx * d, y: y0 + dy * d, h: 0, landed: tau - t1 };
  }

  /** 焼夷弾・凍結弾・衝撃弾の投げた弾: 放物線の弾と、地面の影(落ちるほど締まって濃くなる)。焼夷弾=回る瓶+揺れる炎の尾/凍結弾=広がる霜の帯+こぼれる氷の粒/衝撃弾=脈打つ光の玉+短い尾。 */
  private drawLob(g: Graphics, f: Graphics, l: ReturnType<typeof getGunTechView>['lobs'][number], gameTime: number): void {
    const dur = Math.max(1, l.landAt - l.at);
    const age = gameTime - l.at;
    const u = clamp01(age / dur);
    const fire = l.tech === 'incendiary';
    const q = lobPoint(l.sx, l.sy, l.tx, l.ty, u, WT_LOB_PEAK_PX);
    this.flatCircle(g, q.x, q.y, 9 - 3 * u, { color: 0x0b0a08, alpha: 0.18 + 0.25 * u });
    const at = (ms: number) => lobPoint(l.sx, l.sy, l.tx, l.ty, clamp01((age - ms) / dur), WT_LOB_PEAK_PX);
    const sd = seedOf(l.id, 1);
    if (l.tech === 'impact-shot') {
      // 短い尾: 少し前の時刻の位置を3本だけ結ぶ(先が太く濃い・揺れない=炎とも霜とも違う、詰まった1発)。
      let prev: SP = this.airPos(q.x, q.y, q.h);
      for (let j = 1; j <= 3; j++) {
        const back = j * 22;
        if (age - back < 0) break;
        const p = at(back);
        const cur = this.airPos(p.x, p.y, p.h);
        f.moveTo(prev.x, prev.y).lineTo(cur.x, cur.y).stroke({ width: (7 - j * 1.8) * cur.k, color: j === 1 ? IMPACT_HI : IMPACT, alpha: 0.8 * (1 - j / 4) * cur.a, cap: 'round' });
        prev = cur;
      }
      // 玉: 外の光が脈打つ(溜めた力が詰まっている)・芯は白に近い。落ちるほど少し大きく(着弾の手前で膨らむ)。
      const pulse = 0.5 + 0.5 * Math.sin(age / 38 + sd * 6);
      const grow = 1 + 0.25 * u * u;
      this.airDot(f, q.x, q.y, q.h, (11 + pulse * 3) * grow, { color: IMPACT, alpha: 0.22 + 0.12 * pulse });
      this.airDot(f, q.x, q.y, q.h, 6.5 * grow, { color: IMPACT, alpha: 0.9 });
      this.airDot(f, q.x, q.y, q.h, 3.6 * grow, { color: IMPACT_HI, alpha: 1 });
    } else if (fire) {
      // 尾: 少し前の時刻の位置(=間隔は速さに比例)から、炎の粒が上へ揺れながら昇って縮む。
      const n = 5 + Math.floor(sd * 4);
      for (let j = n; j >= 1; j--) {
        const back = j * 26;
        if (age - back < 0) continue;
        const p = at(back);
        const sway = Math.sin(gameTime / 45 + j * 1.7 + sd * 6) * (1.5 + j * 0.9);
        const jj = j / n;
        this.airDot(f, p.x + sway, p.y, p.h + j * 3.2, 5.5 * (1 - jj * 0.75), { color: jj < 0.35 ? FIRE_HI : jj < 0.7 ? FIRE : FIRE_DEEP, alpha: 0.85 * (1 - jj * 0.8) });
      }
      // 瓶: 回りながら飛ぶ短い瓶+口の火。
      const P = this.airPos(q.x, q.y, q.h);
      const rot = age * 0.019 + sd * 6;
      this.rect(f, P, 9, 4.5, rot, GLASS, 0.95);
      this.rect(f, P, 4, 2.4, rot, 0xc9a26a, 0.9);
      const nx = Math.cos(rot) * 5 * P.k, ny = Math.sin(rot) * 5 * P.k;
      f.circle(P.x + nx, P.y + ny, 3.2 * P.k).fill({ color: FIRE_HI, alpha: 0.95 * P.a });
      f.circle(P.x + nx, P.y + ny, 5.5 * P.k).fill({ color: FIRE, alpha: 0.35 * P.a });
    } else {
      // 霜の帯: 少し前の時刻の位置を結び、古いほど太く(広がる)薄い。
      const n = 6;
      let prev: SP | null = this.airPos(q.x, q.y, q.h);
      for (let j = 1; j <= n; j++) {
        const back = j * 28;
        if (age - back < 0) break;
        const p = at(back);
        const cur = this.airPos(p.x, p.y, p.h);
        if (prev) f.moveTo(prev.x, prev.y).lineTo(cur.x, cur.y).stroke({ width: (2 + j * 1.8) * cur.k, color: ICE_HI, alpha: 0.5 * (1 - j / (n + 1)) * cur.a, cap: 'round' });
        prev = cur;
      }
      // こぼれる氷の粒: 少し前に通った所から、重力で落ちていく。
      for (let j = 1; j <= 5; j++) {
        const back = j * 45 + hash(j, Math.floor(sd * 1000)) * 20;
        if (age - back < 0) continue;
        const p = at(back);
        const tau = back / 1000;
        const h = p.h - 0.5 * 700 * tau * tau;
        if (h <= 0) continue;
        this.airDot(f, p.x + (hash(j, 7) - 0.5) * 10, p.y, h, 1.8 + hash(j, 9) * 1.4, { color: ICE_HI, alpha: 0.9 });
      }
      this.airDot(f, q.x, q.y, q.h, 9, { color: ICE, alpha: 0.35 });
      this.airDot(f, q.x, q.y, q.h, 5, { color: ICE_HI, alpha: 0.95 });
    }
  }

  /** 凍結弾の冷気: 判定と同じ半径の地面の円(霜のぎざぎざの縁・中の塗りが中心から広がる)+中の氷塊+舞う氷の粒。 */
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
      if (a > 0.001) {
        // 中の塗り: 中心から外へ 380ms で広がる(判定の半径の内側)。
        this.hitCircle(g, c.x, c.y, Math.max(1, c.r * easeOut(age / 380)), { color: ICE, alpha: 0.2 * a });
        this.flatCircle(g, c.x, c.y, c.r * 0.62, { color: ICE_HI, alpha: 0.08 * a });
        // 縁(判定の半径そのもの): 角度ごとに太さ・濃さを揺らした霜のぎざぎざ。
        const N = 40;
        const s0 = seedOf(c.id, 3) * 10;
        let p0 = this.airPos(c.x + c.r, c.y, 0);
        for (let i = 1; i <= N; i++) {
          const ang = (i / N) * Math.PI * 2;
          const p1 = this.airPos(c.x + Math.cos(ang) * c.r, c.y + Math.sin(ang) * c.r, 0);
          const nz = 0.5 + 0.3 * Math.sin(i * 1.9 + s0) + 0.2 * (hash(i, Math.floor(s0 * 100)) - 0.5) * 2;
          const w = 1.5 + 2.5 * clamp01(nz);
          g.moveTo(p0.x, p0.y).lineTo(p1.x, p1.y).stroke({ width: w * p1.k, color: ICE_HI, alpha: (0.4 + 0.5 * clamp01(1 - nz * 0.8 + 0.2)) * a * p1.a, cap: 'round' });
          p0 = p1;
        }
        // 漂う冷気の粒(ゆっくり外へ流れて立ち昇り、薄れる・判定なし)。
        for (let i = 0; i < 10; i++) {
          const sd = seedOf(c.id, i);
          const ph = ((age / 1400) + sd) % 1;
          const ang = sd * Math.PI * 2 + age / 2600;
          const rr = c.r * (0.15 + 0.8 * easeOut(ph));
          this.airDot(f, c.x + Math.cos(ang) * rr, c.y + Math.sin(ang) * rr, 10 * ph, 2 + 3 * (1 - ph), { color: ICE_HI, alpha: 0.55 * (1 - ph) * a });
        }
      }
      // 氷塊(氷槍の床と同じ素材)。下端が接地・出る時は下からせり上がる(慣性・出る間隔は 20〜90ms で散らす)・最後は砕けて(fx の frost-end)一気に消える。
      let views = this.iceViews.get(c.id);
      if (!views) {
        views = Array.from({ length: ICE_BLOCKS }, () => { const sp = new Sprite(blockTex ?? Texture.WHITE); sp.anchor.set(0.5, 0.92); this.iceLayer.addChild(sp); return sp; });
        this.iceViews.set(c.id, views);
      }
      const breakK = 1 - easeIn((age - (life - 120)) / 120);
      let delay = 0;
      for (let i = 0; i < views.length; i++) {
        const sp = views[i];
        if (i > 0) delay += 20 + 70 * seedOf(c.id, 300 + i);
        if (!blockTex || a <= 0.001) { sp.visible = false; continue; }
        if (sp.texture !== blockTex) sp.texture = blockTex;
        const s1 = seedOf(c.id, 100 + i), s2 = seedOf(c.id, 200 + i);
        const ang = (i / views.length) * Math.PI * 2 + s1 * 0.8;
        const rr = c.r * (0.25 + 0.55 * s2);
        const grow = easeOut((age - delay) / 220);
        const size = (18 + 16 * s1) * (0.4 + 0.6 * grow);
        const sc = size / Math.max(1, sp.texture.height);
        const gx = c.x + Math.cos(ang) * rr, gy = c.y + Math.sin(ang) * rr;
        const sink = (1 - grow) * 6;
        let k = 1, alphaK = 1, px = gx, py = gy;
        if (this.pf) { const q = projectInto(this.pf, gx, gy, PP); px = q.x; py = q.y; k = projFxScale(q.s); alphaK = q.alpha; }
        sp.scale.set((s2 > 0.5 ? -sc : sc) * k, sc * k);
        sp.position.set(px, py + sink * k);
        sp.zIndex = py;
        sp.alpha = 0.9 * grow * inK * breakK * alphaK;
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
   * 光弾は1発ずつ揺らぐ(頂点の高さ・横のふくらみ・打ち上げの見えの遅れ・芯の大きさ)。着地の位置と時刻は変えない。
   */
  private drawStar(g: Graphics, f: Graphics, t: ReturnType<typeof getGunTechView>['stars'][number], gameTime: number): void {
    const dur = Math.max(1, t.landAt - t.at);
    const u = clamp01((gameTime - t.at) / dur);
    const late = easeIn((u - 0.7) / 0.3);
    const R = WT_METEOR_HIT_RADIUS_PX;
    this.hitCircle(g, t.x, t.y, R,
      late > 0.001 ? { color: STAR, alpha: 0.16 * late } : undefined,
      { width: 1.5, color: STAR_HI, alpha: 0.12 + 0.18 * easeIn(u) + 0.4 * late });
    const s1 = seedOf(t.id, 1), s2 = seedOf(t.id, 2), s3 = seedOf(t.id, 3), s4 = seedOf(t.id, 4), s5 = seedOf(t.id, 5);
    const delay = 120 * s1;
    const el = gameTime - t.at - delay;
    if (el < 0) return;
    const uv = clamp01(el / Math.max(1, dur - delay));
    const peak = WT_METEOR_PEAK_PX * (0.75 + 0.55 * s2);
    const bulge = (20 + 20 * s3) * (s4 < 0.5 ? -1 : 1);
    const ddx = t.x - t.fromX, ddy = t.y - t.fromY;
    const dl = Math.hypot(ddx, ddy) || 1;
    const nx = -ddy / dl, ny = ddx / dl;
    const core0 = 0.75 + 0.5 * s5;
    const ud = 1 - Math.pow(1 - uv, 1.25);
    for (let k = 3; k >= 0; k--) {
      const w = Math.max(0, ud - k * 0.03);
      const q = lobPoint(t.fromX, t.fromY, t.x, t.y, w, peak);
      const bz = 4 * w * (1 - w) * bulge;
      const core = (5 + 2.5 * (q.h / peak)) * core0;
      if (k === 0) this.airDot(f, q.x + nx * bz, q.y + ny * bz, q.h, core * 1.7, { color: STAR, alpha: 0.2 });
      this.airDot(f, q.x + nx * bz, q.y + ny * bz, q.h, core * (k === 0 ? 1 : 0.75), { color: STAR_HI, alpha: 0.95 * [1, 0.5, 0.3, 0.15][k] });
    }
  }

  /** 隕石落とし: 落ちる所の印(判定と同じ半径・着弾の時刻に消える)と、プレイヤーの背後の上空から加速して落ちる隕石。 */
  private drawMeteor(g: Graphics, f: Graphics, s: SignalStrike, player: Player, gameTime: number): void {
    const at = s.meteorAt ?? gameTime;
    const total = Math.max(1, s.dueAt - at);
    const u = clamp01((gameTime - at) / total);
    const R = s.radius ?? 130;
    const k = easeIn(u);
    // 印: 判定と同じ半径の縁(地面の影が締まって濃くなる)+中から外へ広がって消える脈(着弾が近いほど速く打つ)。
    this.hitCircle(g, s.x, s.y, R, { color: 0x120c04, alpha: 0.06 + 0.2 * k }, { width: 2.5, color: METEOR_RIM, alpha: 0.35 + 0.5 * k });
    const beat = ((gameTime - at) / 900) * (1 + 0.8 * u);
    for (let i = 0; i < 2; i++) {
      const ph = (beat + i * 0.5) % 1;
      this.flatCircle(g, s.x, s.y, R * (0.12 + 0.86 * easeOut(ph)), undefined, { width: 1 + 2 * (1 - ph), color: METEOR_HOT, alpha: (0.2 + 0.5 * k) * Math.pow(1 - ph, 1.5) });
    }
    // 隕石: 最後の 1.3 秒だけ見える。来る向きは、着弾点からプレイヤーの方(=プレイヤーの背後の上空)を ±35° 揺らした向き。
    let dir = this.meteorDir.get(s.id);
    if (dir === undefined) {
      const px = player.x + player.width / 2 - s.x, py = player.y + player.height - s.y;
      const base = Math.hypot(px, py) > 1 ? Math.atan2(py, px) : Math.PI / 2;
      dir = base + (seedOf(s.id, 1) - 0.5) * (70 * Math.PI / 180);
      this.meteorDir.set(s.id, dir);
    }
    const fallMs = Math.min(1300, total);
    const tf = clamp01((gameTime - (s.dueAt - fallMs)) / fallMs);
    if (tf <= 0) return;
    // 着弾点に落ちてくる影(近づくほど締まって濃い)。
    this.flatCircle(g, s.x, s.y, R * 0.32 * (0.35 + 0.65 * tf), { color: 0x000000, alpha: 0.32 * tf });
    const fall = 1 - tf * tf;
    const H = 380, D = 300; // 投影では高すぎる点は空の絵の裏へ隠れるので、高さを抑えて横から長く落とす
    const cx = Math.cos(dir), cy = Math.sin(dir);
    // 高い所の点は投影の遠景フェードで消えてしまうので、濃さは真下の地面の点の濃さを使う(主役を消さない)。
    const head = { ...this.airPos(s.x + cx * D * fall, s.y + cy * D * fall, H * fall), a: this.airPos(s.x + cx * D * fall, s.y + cy * D * fall, 0).a };
    const fb = Math.min(1.2, fall + 0.08);
    const back = this.airPos(s.x + cx * D * fb, s.y + cy * D * fb, H * fb);
    let tx = back.x - head.x, ty = back.y - head.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const px = -ty, py = tx;
    const s2 = seedOf(s.id, 2), s3 = seedOf(s.id, 3);
    const coreR = (14 + 6 * tf) * (0.9 + 0.2 * s3) * head.k;
    const glowR = (30 + 15 * tf) * head.k;
    const L = (120 + 80 * s2) * head.k;
    // 尾: 太さが波打ちながら細る帯(外=縁の金・中=白熱)。
    const N = 12;
    const band = (wMul: number, color: number, alpha: number) => {
      const left: number[] = [], right: number[] = [];
      for (let i = 0; i <= N; i++) {
        const q = i / N;
        const w = coreR * wMul * Math.pow(1 - q, 1.15) * (1 + 0.28 * Math.sin(q * 9 - gameTime / 38 + s2 * 6));
        const bx = head.x + tx * L * q, by = head.y + ty * L * q;
        left.push(bx + px * w, by + py * w);
        right.push(bx - px * w, by - py * w);
      }
      const pts = [...left];
      for (let i = right.length - 2; i >= 0; i -= 2) pts.push(right[i], right[i + 1]);
      f.poly(pts).fill({ color, alpha: alpha * head.a });
    };
    band(1.25, METEOR_RIM, 0.5);
    band(0.55, METEOR_HOT, 0.85);
    // 尾からこぼれる火の粉。
    for (let i = 0; i < 6; i++) {
      const q = ((gameTime / 260) + hash(i, 11)) % 1;
      const off = (hash(i, 12) - 0.5) * coreR * 2.2;
      f.circle(head.x + tx * L * (0.2 + 0.9 * q) + px * off, head.y + ty * L * (0.2 + 0.9 * q) + py * off, (2.6 - 1.8 * q) * head.k).fill({ color: METEOR_RIM, alpha: 0.8 * (1 - q) * head.a });
    }
    f.circle(head.x, head.y, glowR).fill({ color: METEOR_RIM, alpha: 0.3 * head.a });
    f.circle(head.x, head.y, coreR).fill({ color: METEOR_HOT, alpha: 0.97 * head.a });
    f.circle(head.x - tx * coreR * 0.2, head.y - ty * coreR * 0.2, coreR * 0.55).fill({ color: 0xffffff, alpha: 0.95 * head.a });
  }

  /**
   * ブラックホール: 本体は通常の塊弾と同じ絵を HOLD_BLOB_DRAW_SCALE 倍で pixi/newGunsFx.ts が描く(最後の BLOB_FADE_MS で加速しながら縮む)。
   * ここは本体の周り: 引き寄せの範囲(半径そのもの)・本体の縁から外へ脈打つ輪・外から本体へ吸い込まれる渦の粒。
   * 回りは最初の 350ms で 0→最高へ加速、最後の BLOB_FADE_MS で範囲・脈・粒が薄れる。
   */
  private drawHole(g: Graphics, f: Graphics, b: BlobShot, gameTime: number): void {
    const hd = b.hold;
    if (!hd) return;
    const age = gameTime - b.bornAt;
    const life = blobLifeMs(b);
    const fk = clamp01((age - (life - BLOB_FADE_MS)) / BLOB_FADE_MS);
    const suck = easeIn(fk);
    const inK = easeOut(age / 220);
    const a = inK;
    if (a <= 0.001) return;
    const R = blobHitRadius(b, gameTime);
    const Rb = Math.max(R, 6) * HOLD_BLOB_DRAW_SCALE; // 本体の絵の半径(塊弾の絵の当たり相当×倍率)
    const P = hd.pullRadius;
    const seed = seedOf(b.id, 0);
    this.holeSeen.set(b.id, { x: b.x, y: b.y, r: BLOB_RADIUS_PX * HOLD_BLOB_DRAW_SCALE, at: gameTime, seed });
    // 回りの時計(最初の 350ms は角速度が 0→最高へ easeIn で上がる=その積分)。
    const T = 350;
    const ramp = easeIn(age / T);
    const keep = 1 - suck;
    // 引き寄せの範囲(判定と同じ半径)。
    this.hitCircle(g, b.x, b.y, P, { color: HOLE_PULL, alpha: 0.12 * a * keep }, { width: 2, color: HOLE_PULL, alpha: 0.45 * a * keep });
    // 脈: 本体の縁から外へ広がって消える輪(周期 700〜1100ms・太さ 1〜3px)。
    for (let i = 0; i < 3; i++) {
      const per = 700 + 400 * seedOf(b.id, 20 + i);
      const ph = ((age + seedOf(b.id, 30 + i) * per) % per) / per;
      this.flatCircle(g, b.x, b.y, Rb + (P - Rb) * easeOut(ph), undefined, { width: 1 + 2 * seedOf(b.id, 40 + i), color: HOLE_RIM, alpha: 0.4 * Math.pow(1 - ph, 1.5) * a * keep });
    }
    // 渦の粒: 外から中へ寄りながら回り(内ほど速い)、本体の縁へ吸い込まれる。
    // 尾=同じ軌道の式で少し前(最大 55ms 前)の点までの短い弧(折れ線)。内ほど速い=尾が長いが、画面で TAIL_MAX px に頭打ち。
    // 本体の縁より内へ入った粒は尾を描かず、縁から内へ向けて薄れて消える(本体の上に線を重ねない)。
    const TAIL_MS = 55, TAIL_N = 6, TAIL_MAX = 14;
    const rIn = Rb * 0.7;
    const nS = 14 + Math.floor(seed * 7);
    for (let i = 0; i < nS; i++) {
      const sd = seedOf(b.id, 100 + i);
      const cyc = 900 + 500 * sd;
      const tt = age + sd * cyc;
      const ph = (tt % cyc) / cyc;
      const idx = Math.floor(tt / cyc);
      const radAt = (w: number) => P * 0.95 - (P * 0.95 - rIn) * easeIn(w);
      const pos = (w: number) => {
        const rr = radAt(w);
        const ang = sd * Math.PI * 2 + idx * 2.1 + ramp * w * cyc * 0.0042 * (1 + 2.5 * w * w);
        return this.airPos(b.x + Math.cos(ang) * rr, b.y + Math.sin(ang) * rr, 0);
      };
      const rNow = radAt(ph);
      const inside = clamp01((rNow - rIn) / Math.max(1, Rb - rIn)); // 縁=1 → 内=0
      const al = 0.8 * Math.pow(ph, 0.7) * (1 - easeIn((ph - 0.85) / 0.15)) * a * keep * inside * inside;
      if (al <= 0.01) continue;
      const p0 = pos(ph);
      const size = 2 + 2 * seedOf(b.id, 200 + i);
      if (rNow >= Rb) {
        // 尾の弧: 今の点から過去へ遡り、画面の長さが TAIL_MAX を超えた所で切る(遡るのは同じ周回の中だけ)。
        const back = Math.min(TAIL_MS / cyc, ph);
        const pts: number[] = [p0.x, p0.y];
        let len = 0, px = p0.x, py = p0.y;
        const cap = TAIL_MAX * p0.k;
        for (let j = 1; j <= TAIL_N; j++) {
          const q = pos(ph - (back * j) / TAIL_N);
          const d = Math.hypot(q.x - px, q.y - py);
          if (len + d >= cap) {
            const u = d > 0 ? (cap - len) / d : 0;
            pts.push(px + (q.x - px) * u, py + (q.y - py) * u);
            break;
          }
          len += d; px = q.x; py = q.y; pts.push(q.x, q.y);
        }
        if (pts.length >= 4) f.poly(pts, false).stroke({ width: size * 0.7 * p0.k, color: HOLE_RIM, alpha: al * 0.6 * p0.a, cap: 'round', join: 'round' });
      }
      f.circle(p0.x, p0.y, size * 0.5 * p0.k).fill({ color: HOLE_RIM, alpha: al * p0.a });
    }
  }

  /** ブラックホールが消えた瞬間: 縮み切った本体の所から白い輪が外へ1つ(180ms)+粒が弾ける。 */
  private drawHolePop(f: Graphics, h: HolePop, gameTime: number): void {
    const t = gameTime - h.at;
    const C = this.airPos(h.x, h.y, 0);
    if (t < 180) {
      const k = t / 180;
      const r = h.r * (0.4 + (1.1 + 0.5 * h.seed) * easeOut(k)) * C.k;
      f.ellipse(C.x, C.y, r, r * 0.55).stroke({ width: (4 - 3 * k) * C.k, color: 0xffffff, alpha: 0.95 * (1 - k) * C.a });
    }
    const n = 12 + Math.floor(h.seed * 9);
    for (let i = 0; i < n; i++) {
      const life = 300 + 200 * hash(i, 77);
      if (t > life) continue;
      const q = t / life;
      const ang = (i / n) * Math.PI * 2 + hash(i, 78);
      const d = (40 + 50 * hash(i, 79)) * easeOut(q) * C.k;
      f.circle(C.x + Math.cos(ang) * d, C.y + Math.sin(ang) * d * 0.6 - 10 * q * C.k, (2.6 * (1 - q) + 0.4) * C.k).fill({ color: i % 3 === 0 ? HOLE_WARM : HOLE_RIM, alpha: 0.9 * (1 - q) * C.a });
    }
  }

  /** 凝視: 出だしの根元の閃光(100ms)と、光線に沿って地面に残る焦げの線(1.2秒で冷めて消える)。 */
  private drawGaze(g: Graphics, f: Graphics, gz: GazeView | null, gameTime: number): void {
    if (gz) {
      const last = this.gazeMarks[this.gazeMarks.length - 1];
      if (last && Math.hypot(last.ax - gz.ax, last.ay - gz.ay) < 8 && Math.hypot(last.bx - gz.bx, last.by - gz.by) < 10) last.at = gameTime;
      else if (!last || gameTime - last.at >= 50) { this.gazeMarks.push({ ...gz, at: gameTime }); if (this.gazeMarks.length > 24) this.gazeMarks.shift(); }
      const t = gameTime - gz.at;
      if (t >= 0 && t < 100) {
        const k = t / 100;
        const P = this.airPos(gz.ax, gz.ay, 0);
        const r = (30 + 20 * easeOut(k)) * P.k;
        f.circle(P.x, P.y, r).fill({ color: GAZE_HALO_TINT, alpha: 0.45 * Math.pow(1 - k, 1.5) * P.a });
        f.circle(P.x, P.y, r * 0.55).fill({ color: GAZE_CORE_TINT, alpha: 0.95 * Math.pow(1 - k, 1.5) * P.a });
      }
    }
    this.gazeMarks = this.gazeMarks.filter(m => gameTime - m.at < 1200);
    for (const m of this.gazeMarks) {
      const q = (gameTime - m.at) / 1200;
      const hot = 1 - clamp01((gameTime - m.at) / 300);
      const dx = m.bx - m.ax, dy = m.by - m.ay;
      const len = Math.hypot(dx, dy) || 1;
      const s0 = Math.min(0.5, 24 / len);
      const pts: SP[] = [];
      for (let i = 0; i <= 4; i++) { const w = s0 + (1 - s0) * (i / 4); pts.push(this.airPos(m.ax + dx * w, m.ay + dy * w, 0)); }
      for (let i = 0; i < 4; i++) {
        const a = pts[i], b = pts[i + 1];
        g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: 5 * b.k, color: SCORCH, alpha: 0.4 * (1 - q * q) * b.a, cap: 'round' });
        if (hot > 0.01) g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: 1.8 * b.k, color: 0xff8a3a, alpha: 0.55 * hot * b.a, cap: 'round' });
      }
    }
  }

  /** STAY GOLD の1発: 宙の体から真下の地面へ走る筋(1発ごとに太さ ±30%・最後の1発は太く長く)と、下向きの銃口の閃光。 */
  private drawTracer(f: Graphics, t: ReturnType<typeof getGunTechView>['tracers'][number], player: Player, gameTime: number): void {
    const age = gameTime - t.at;
    const life = t.last ? 260 : 160;
    const k = clamp01(age / life);
    if (k >= 1) return;
    const H0 = t.h * SG_PEAK_SCALE + player.height * 0.5;
    const top = this.airPos(t.x, t.y, H0);
    const bot = this.airPos(t.x, t.y, 0);
    const sw = (1 + (hash(t.seq, 5) - 0.5) * 0.6) * (t.last ? 1.6 : 1);
    const w = 4 * sw * (1 - easeOut(k)) * bot.k;
    f.moveTo(top.x, top.y).lineTo(bot.x, bot.y).stroke({ width: w + 4 * sw * bot.k, color: GOLD, alpha: 0.35 * (1 - k) * bot.a });
    f.moveTo(top.x, top.y).lineTo(bot.x, bot.y).stroke({ width: Math.max(0.5, w), color: GOLD_HI, alpha: 0.95 * (1 - k) * bot.a });
    // 銃口の閃光(下向き・60ms・長さ 24〜36px)。
    if (age < 60) {
      const q = age / 60;
      const L = (24 + 12 * hash(t.seq, 6)) * (t.last ? 1.3 : 1) * (1 - 0.4 * q);
      const tip = this.airPos(t.x, t.y, Math.max(0, H0 - L));
      const bw = 8 * top.k * (1 - 0.5 * q) * (t.last ? 1.4 : 1);
      f.poly([top.x - bw, top.y, top.x + bw, top.y, tip.x, tip.y]).fill({ color: GOLD, alpha: 0.85 * (1 - q) * top.a });
      f.poly([top.x - bw * 0.45, top.y, top.x + bw * 0.45, top.y, tip.x, (tip.y + top.y * 1) / 2 + (tip.y - top.y) * 0.25]).fill({ color: 0xffffff, alpha: 0.95 * (1 - q) * top.a });
    }
  }

  // ── 着弾・踏み込みの出来事(経過時間の式で描く) ──
  private drawEvent(g: Graphics, f: Graphics, e: GunTechFxEvent, gameTime: number): void {
    const t = gameTime - e.at;
    if (t < 0) return;
    switch (e.kind) {
      case 'incendiary': this.fxIncendiary(g, f, e, t); break;
      case 'frost': this.fxFrost(g, f, e, t); break;
      case 'frost-end': this.fxFrostEnd(f, e, t); break;
      case 'star': this.fxStar(g, f, e, t); break;
      case 'gold': this.fxGold(g, f, e, t); break;
      case 'meteor': this.fxMeteor(g, f, e, t); break;
      case 'step-kick': this.fxDust(f, e, t, -1, 5, 46); break;
      case 'step-land': this.fxDust(f, e, t, 1, 6, 56); this.fxSkid(g, e, t); break;
    }
  }

  /** 焼夷弾の着弾: 炎の舌 6〜10本(立ち上がって揺れ、縮んで燃え尽きる)+火の粉 20〜30粒(昇って縮む)+太い短い輪(200ms)。 */
  private fxIncendiary(g: Graphics, f: Graphics, e: GunTechFxEvent, t: number): void {
    if (t > 1100) return;
    const R = e.r || 90;
    const nT = 6 + Math.floor(hash(e.id, 1) * 5);
    for (let i = 0; i < nT; i++) {
      const s1 = hash(e.id, 10 + i), s2 = hash(e.id, 30 + i), s3 = hash(e.id, 50 + i);
      const ang = (i / nT) * Math.PI * 2 + s1 * 0.9;
      const rr = R * (0.1 + 0.5 * s2);
      const gx = e.x + Math.cos(ang) * rr, gy = e.y + Math.sin(ang) * rr;
      const delay = s3 * 90, dur = 420 + 300 * s1;
      const tt = t - delay;
      if (tt < 0 || tt > dur) continue;
      const rise = easeOut(tt / 110);
      const burn = clamp01((tt - dur * 0.4) / (dur * 0.6));
      const Ht = (30 + 30 * s2) * rise * (1 - 0.9 * burn * burn);
      const sway = Math.sin(tt / 55 + s1 * 6) * (4 + 4 * s2) * rise;
      // 舌: 根元が太く、上ほど細く、揺れは上ほど大きい(S字にくねる)。外=深い橙・中=橙・芯=白熱(根元寄り)。
      const B = this.airPos(gx, gy, 0);
      const w = (7 + 4 * s3) * (1 - 0.6 * burn) * B.k;
      const al = B.a * (1 - burn * 0.5);
      const tongue = (wMul: number, hMul: number, color: number, alpha: number) => {
        const L: number[] = [], Rr: number[] = [];
        const M = 5;
        for (let j = 0; j <= M; j++) {
          const q = j / M;
          const sw = sway * Math.pow(q, 1.4) + Math.sin(tt / 40 + q * 4 + s1 * 9) * 2.5 * q;
          const P = this.airPos(gx + sw, gy, Ht * hMul * q);
          const ww = w * wMul * (1 - q) * (1 - 0.35 * Math.sin(q * Math.PI));
          if (j === M) { L.push(P.x, P.y); break; }
          L.push(P.x - ww, P.y); Rr.push(P.x + ww, P.y);
        }
        for (let j = Rr.length - 2; j >= 0; j -= 2) L.push(Rr[j], Rr[j + 1]);
        f.poly(L).fill({ color, alpha: alpha * al });
      };
      tongue(1.15, 1, burn > 0.5 ? 0xb8470f : FIRE_DEEP, 0.8);
      tongue(0.75, 0.8, FIRE, 0.9);
      tongue(0.35, 0.45 * (1 - burn), FIRE_HI, 0.95);
    }
    const nE = 20 + Math.floor(hash(e.id, 2) * 11);
    for (let i = 0; i < nE; i++) {
      const s1 = hash(e.id, 100 + i), s2 = hash(e.id, 140 + i), s3 = hash(e.id, 180 + i);
      const delay = s1 * 140, life = 500 + 450 * s2;
      const tt = t - delay;
      if (tt < 0 || tt > life) continue;
      const q = tt / life, sec = tt / 1000;
      const ang = s3 * Math.PI * 2;
      const r0 = R * 0.35 * s1;
      const vh = 40 + 90 * s2;
      const x = e.x + Math.cos(ang) * (r0 + vh * sec) + Math.sin(tt / 70 + i) * 4;
      const y = e.y + Math.sin(ang) * (r0 + vh * sec);
      const h = (140 + 140 * s3) * sec * (1 - 0.35 * q);
      const flick = 0.65 + 0.35 * Math.sin(tt / 28 + i * 2.3);
      this.airDot(f, x, y, h, (1.6 + 1.4 * s3) * (1 - q * 0.85), { color: q < 0.4 ? FIRE_HI : FIRE, alpha: 0.95 * flick });
    }
    if (t < 200) {
      const k = t / 200;
      this.flatCircle(g, e.x, e.y, R * (0.35 + 0.85 * easeOut(k)), undefined, { width: 6 - 3 * k, color: FIRE, alpha: 0.75 * (1 - k) });
    }
  }

  /** 凍結弾の着弾: 白い閃光の円盤(120ms)+氷片 8〜12個(重力つき・地面で砕けて消える)+細い輪(280ms)。 */
  private fxFrost(g: Graphics, f: Graphics, e: GunTechFxEvent, t: number): void {
    if (t > 900) return;
    const R = e.r || 90;
    if (t < 120) {
      const k = t / 120;
      this.flatCircle(f, e.x, e.y, R * (0.5 + 0.6 * easeOut(k)), { color: ICE_HI, alpha: 0.85 * Math.pow(1 - k, 2) });
    }
    if (t < 280) {
      const k = t / 280;
      this.flatCircle(g, e.x, e.y, R * (0.6 + 0.5 * easeOut(k)), undefined, { width: 2.5 * (1 - k) + 0.5, color: ICE_HI, alpha: 0.7 * (1 - k) });
    }
    const n = 8 + Math.floor(hash(e.id, 1) * 5);
    for (let i = 0; i < n; i++) {
      const s1 = hash(e.id, 10 + i), s2 = hash(e.id, 30 + i), s3 = hash(e.id, 50 + i);
      const ang = (i / n) * Math.PI * 2 + s1;
      const b = this.ballistic(e.x, e.y, 8, Math.cos(ang), Math.sin(ang), 110 + 140 * s2, 150 + 150 * s3, 1100, t / 1000);
      const fade = b.landed < 0 ? 1 : 1 - clamp01(b.landed / 0.22);
      if (fade <= 0) continue;
      const P = this.airPos(b.x, b.y, b.h);
      const rot = s1 * 6 + (b.landed < 0 ? t / 1000 : 0) * (8 + 8 * s2);
      const sz = (3 + 3 * s3) * (b.landed < 0 ? 1 : 0.6 + 0.4 * fade);
      this.shard(f, P, sz * 1.5, sz * 0.55, rot, i % 3 === 0 ? ICE : ICE_HI, 0.95 * fade);
    }
  }

  /** 冷気の終わり: 氷が砕けて 6〜10個の氷片が跳ね、粉が舞う。 */
  private fxFrostEnd(f: Graphics, e: GunTechFxEvent, t: number): void {
    if (t > 700) return;
    const R = e.r || 90;
    const n = 6 + Math.floor(hash(e.id, 1) * 5);
    for (let i = 0; i < n; i++) {
      const s1 = hash(e.id, 10 + i), s2 = hash(e.id, 30 + i), s3 = hash(e.id, 50 + i);
      const ang = s1 * Math.PI * 2;
      const r0 = R * (0.25 + 0.55 * s2);
      const b = this.ballistic(e.x + Math.cos(ang) * r0, e.y + Math.sin(ang) * r0, 10, Math.cos(ang), Math.sin(ang), 50 + 80 * s3, 90 + 90 * s2, 900, t / 1000);
      const fade = b.landed < 0 ? 1 : 1 - clamp01(b.landed / 0.18);
      if (fade <= 0) continue;
      this.shard(f, this.airPos(b.x, b.y, b.h), (4 + 3 * s3) * 1.4, (4 + 3 * s3) * 0.5, s2 * 6 + t / 90, ICE_HI, 0.9 * fade);
    }
    for (let i = 0; i < 8; i++) {
      const q = t / 600;
      if (q >= 1) break;
      const ang = hash(e.id, 90 + i) * Math.PI * 2;
      const rr = R * (0.3 + 0.6 * hash(e.id, 100 + i)) + 14 * q;
      this.airDot(f, e.x + Math.cos(ang) * rr, e.y + Math.sin(ang) * rr, 6 + 18 * easeOut(q), 2.2 * (1 - q), { color: ICE_HI, alpha: 0.6 * (1 - q) });
    }
  }

  /** 流星の着弾: 短い縦の光柱(高さ 40〜70px・90ms・細って消える)+足元の閃き+細い輪(240ms)+火花 4〜5粒。 */
  private fxStar(g: Graphics, f: Graphics, e: GunTechFxEvent, t: number): void {
    if (t > 600) return;
    const R = e.r || WT_METEOR_HIT_RADIUS_PX;
    const s1 = hash(e.id, 1);
    if (t < 90) {
      const k = t / 90;
      const H = (40 + 30 * s1) * easeOut(t / 35);
      this.airLine(f, e.x, e.y, 0, e.x, e.y, H, 9 * (1 - k) + 1, STAR, 0.5 * (1 - k));
      this.airLine(f, e.x, e.y, 0, e.x, e.y, H * 0.9, 3 * (1 - k) + 0.6, STAR_HI, 0.95 * (1 - k * k));
    }
    if (t < 140) { const k = t / 140; this.flatCircle(f, e.x, e.y, R * 0.45 * (0.6 + 0.4 * easeOut(k)), { color: STAR_HI, alpha: 0.55 * Math.pow(1 - k, 2) }); }
    if (t < 240) { const k = t / 240; this.flatCircle(g, e.x, e.y, R * (0.6 + 0.75 * easeOut(k)), undefined, { width: 3 * (1 - k) + 0.5, color: STAR, alpha: 0.75 * (1 - k) }); }
    const n = 4 + Math.floor(hash(e.id, 2) * 2);
    for (let i = 0; i < n; i++) {
      const s2 = hash(e.id, 10 + i), s3 = hash(e.id, 20 + i);
      const ang = s2 * Math.PI * 2;
      const b = this.ballistic(e.x, e.y, 2, Math.cos(ang), Math.sin(ang), 60 + 80 * s3, 100 + 100 * s2, 900, t / 1000);
      if (b.landed >= 0) continue;
      this.airDot(f, b.x, b.y, b.h, 1.4 + s3, { color: s3 > 0.5 ? STAR_HI : STAR, alpha: 0.95 });
    }
  }

  /** STAY GOLD の1発の着弾: 寝かせた焦げ(冷めて薄れる)+跳ねる火の粉 3〜5粒+銃から外へ回りながら落ちる金の薬莢 1〜2個。 */
  private fxGold(g: Graphics, f: Graphics, e: GunTechFxEvent, t: number): void {
    if (t > 1300) return;
    const big = e.last ? 1.5 : 1;
    const r = (9 + 5 * hash(e.id, 1)) * big;
    this.flatCircle(g, e.x, e.y, r, { color: SCORCH, alpha: 0.4 * (t < 300 ? 1 : 1 - clamp01((t - 300) / 1000)) });
    if (t < 220) { const k = t / 220; this.flatCircle(g, e.x, e.y, r * (0.8 + 0.3 * k), undefined, { width: 2.5 * (1 - k), color: GOLD, alpha: 0.85 * (1 - k) }); }
    const nS = 3 + Math.floor(hash(e.id, 2) * 3);
    for (let i = 0; i < nS; i++) {
      const s1 = hash(e.id, 10 + i), s2 = hash(e.id, 20 + i);
      const ang = s1 * Math.PI * 2;
      const b = this.ballistic(e.x, e.y, 1, Math.cos(ang), Math.sin(ang), 50 + 60 * s2, 90 + 80 * s1, 1000, t / 1000, 0.35);
      const fade = b.landed < 0 ? 1 : 1 - clamp01(b.landed / 0.12);
      if (fade <= 0) continue;
      this.airDot(f, b.x, b.y, b.h, 1.5 + s2, { color: s2 > 0.5 ? GOLD_HI : GOLD, alpha: 0.95 * fade });
    }
    // 薬莢: 撃った宙の位置(体の高さ)から、跳ぶ向きの横へ出て回りながら落ち、1回跳ねて止まり、しばらくして消える。
    const nC = 1 + (hash(e.id, 3) > 0.5 ? 1 : 0);
    const h0 = e.h * SG_PEAK_SCALE;
    for (let i = 0; i < nC; i++) {
      const s1 = hash(e.id, 30 + i), s2 = hash(e.id, 40 + i);
      const side = (i === 0) === (s1 > 0.5) ? 1 : -1;
      const ex = -e.dy * side + e.dx * (s2 - 0.5) * 0.6, ey = e.dx * side + e.dy * (s2 - 0.5) * 0.6;
      const el = Math.hypot(ex, ey) || 1;
      const b = this.ballistic(e.x, e.y, h0, ex / el, ey / el, 60 + 50 * s2, 60 + 60 * s1, 900, t / 1000, 0.3);
      const fade = b.landed < 0 ? 1 : 1 - clamp01((b.landed - 0.35) / 0.3);
      if (fade <= 0) continue;
      const P = this.airPos(b.x, b.y, b.h);
      const rot = s1 * 6 + (b.landed < 0 ? (t / 1000) * (14 + 8 * s2) * side : 0) + (b.landed >= 0 ? 0.4 : 0);
      this.rect(f, P, 5.5, 2.6, rot, GOLD, 0.95 * fade);
      this.rect(f, P, 2.6, 1.2, rot, GOLD_HI, 0.95 * fade);
    }
  }

  /** 隕石落としの着弾: 白い閃光の円盤(100ms)+岩片 10〜16個(放物線・300〜600ms)+焦げ跡の床(半径0.6倍・2.5秒で冷めて消える)。 */
  private fxMeteor(g: Graphics, f: Graphics, e: GunTechFxEvent, t: number): void {
    if (t > 2500) return;
    const R = e.r || 130;
    // 焦げ跡: すぐ黒く焼けて、縁と割れ目が赤熱から冷め、最後の 1 秒で薄れる。
    const sr = R * 0.6;
    const sa = 0.55 * easeOut(t / 120) * (1 - easeIn((t - 1500) / 1000));
    this.flatCircle(g, e.x, e.y, sr, { color: SCORCH, alpha: sa });
    this.flatCircle(g, e.x, e.y, sr * 0.6, { color: 0x000000, alpha: sa * 0.5 });
    const hot = Math.pow(1 - clamp01(t / 900), 2);
    if (hot > 0.01) {
      this.flatCircle(g, e.x, e.y, sr, undefined, { width: 3, color: METEOR_RIM, alpha: 0.75 * hot });
      for (let i = 0; i < 5; i++) {
        const ang = (i / 5) * Math.PI * 2 + hash(e.id, 60 + i);
        const a0 = this.airPos(e.x + Math.cos(ang) * sr * 0.15, e.y + Math.sin(ang) * sr * 0.15, 0);
        const a1 = this.airPos(e.x + Math.cos(ang + 0.2) * sr * 0.95, e.y + Math.sin(ang + 0.2) * sr * 0.95, 0);
        g.moveTo(a0.x, a0.y).lineTo(a1.x, a1.y).stroke({ width: 2 * a1.k, color: METEOR_RIM, alpha: 0.7 * hot * a1.a, cap: 'round' });
      }
    }
    if (t < 100) {
      const k = t / 100;
      this.flatCircle(f, e.x, e.y, R * (1 + 0.3 * easeOut(k)), { color: METEOR_HOT, alpha: 0.9 * Math.pow(1 - k, 1.5) });
    }
    const n = 10 + Math.floor(hash(e.id, 1) * 7);
    for (let i = 0; i < n; i++) {
      const s1 = hash(e.id, 10 + i), s2 = hash(e.id, 30 + i), s3 = hash(e.id, 50 + i);
      const life = 0.3 + 0.3 * s2;
      const vz = 220 + 200 * s3;
      const gr = (2 * vz) / life;
      const ang = s1 * Math.PI * 2;
      const b = this.ballistic(e.x, e.y, 4, Math.cos(ang), Math.sin(ang), 120 + 200 * s2, vz, gr, t / 1000);
      const fade = b.landed < 0 ? 1 : 1 - clamp01(b.landed / 0.15);
      if (fade <= 0) continue;
      const P = this.airPos(b.x, b.y, b.h);
      const sz = 3 + 4 * s3;
      const rot = s1 * 6 + (b.landed < 0 ? t / 1000 : life) * (6 + 6 * s2);
      this.shard(f, P, sz * 1.2, sz * 0.8, rot, ROCK, 0.95 * fade);
      if (t < 260) this.shard(f, P, sz * 0.6, sz * 0.4, rot, METEOR_RIM, 0.9 * (1 - t / 260) * fade);
    }
  }

  /** ステップ撃ちの踏み出し(side=-1: 後ろへ)/着地(side=1: 進む向きへ)の砂埃(幅 40〜60px)。広がりながら少し昇り、薄くなって消える。 */
  private fxDust(f: Graphics, e: GunTechFxEvent, t: number, side: number, n: number, width: number): void {
    const life = 420;
    if (t > life) return;
    const k = t / life;
    const px = -e.dy, py = e.dx;
    for (let i = 0; i < n; i++) {
      const s1 = hash(e.id, 10 + i), s2 = hash(e.id, 20 + i);
      const across = ((i / Math.max(1, n - 1)) - 0.5) * width;
      const push = (8 + 18 * s1) * easeOut(k) * side;
      const x = e.x + px * across + e.dx * push, y = e.y + py * across * 0.6 + e.dy * push;
      const r = (6 + 6 * s2) * (0.6 + 0.9 * easeOut(k));
      const P = this.airPos(x, y, 4 + 8 * easeOut(k));
      f.ellipse(P.x, P.y, r * P.k, r * 0.6 * P.k).fill({ color: DUST, alpha: 0.42 * Math.pow(1 - k, 1.6) * P.a });
    }
  }

  /** ステップ撃ちの着いた所: 横すべりの跡の短い弧(地面・ゆっくり薄れる)。 */
  private fxSkid(g: Graphics, e: GunTechFxEvent, t: number): void {
    const life = 900;
    if (t > life) return;
    const q = t / life;
    const px = -e.dy, py = e.dx;
    const curv = (hash(e.id, 3) - 0.5) * 16;
    let prev: SP | null = null;
    for (let i = 0; i <= 6; i++) {
      const s = i / 6;
      const x = e.x - e.dx * 38 * s + px * curv * s * s, y = e.y - e.dy * 38 * s + py * curv * s * s;
      const P = this.airPos(x, y, 0);
      if (prev) g.moveTo(prev.x, prev.y).lineTo(P.x, P.y).stroke({ width: (4.2 - 3 * s) * P.k, color: 0x2b2217, alpha: 0.5 * (1 - q * q) * P.a, cap: 'round' });
      prev = P;
    }
  }
}

