// PACING_PUZZLE.md §6.28-8 バッチM57: ラフィ(stage-4 ゲート2)の技選択=純関数。
// レンダラ非依存・store非依存(angelBossTick.ts からのみ import される。giantScript.tsと同じ流儀)。
// 数値の根拠は PACING_PUZZLE.md §6.28-8 を参照。
// ==== v0.25.2609(ボス動き横断監査・バッチ1「死に技の解放」) ====================================
// 旧実装は距離ハードゲート(bone ≤300 / jump >300 / sweep はPhase2かつ≤200)。
// ヘッドレス実走180秒×3ペルソナの実測: **Phase1は bone 100%(jumpは0回)**。
//   - 原因: ラフィの中立はプレイヤーへ接近するので距離が300pxを超えず、jump(>300)が
//     実戦の間合いで一度も適格にならない。ゲート2アリーナの最大分離565pxに対して
//     「300px超でしか跳ばない」は、詰めてくるボスの条件としては成立していなかった。
// 対策: 城ボス裁定(BOSS_RANGE_REWORK.md v0.25.2455)の「ゾーン×重み表」を適用。
import { pickComboFollowup, pickWeightedMove, bossZoneForDistance, type BossMoveWeights } from './bossScript';

// ★v0.25.3592: roll=ロール台本(バックロール→骨刃2連射・社長指示)。
// ★flank=挟み斬り(社長指示「高速でプレイヤーの後ろにジャンプし、骨の切り裂き、さらに反対にジャンプ、骨の切り裂き」)。
export type RafiMove = 'bone' | 'jump' | 'sweep' | 'roll' | 'flank';

export const RAFI_PHASE_HP_THRESHOLD = 0.6;
export const RAFI_COMBO_CHANCE = 0.65; // Phase2は骨刃→跳躍→薙ぎの最大3段。各段で抽選する。

// ==== 3技×距離ゾーンの重み表(v0.25.2609) ====================================================
// 是正の狙い:
//   - jump を全ゾーンで出す(密着15/近25/中45/遠75)。§6.28-8の主題は「骨刃が残る間に本体が
//     跳んでくる=**二正面**」であり、跳ぶこと自体が主題の半分。旧ゲート(>300限定)はその主題を
//     実戦で一度も成立させていなかった。遠ほど重い=追いつき技としての役割は維持(城ボス準拠)。
//   - bone は全ゾーンの主砲として維持(密着45/近45/中40/遠25)。
//   - sweep はPhase2解禁のまま(下の rafiMoveWeight のフェーズ制約)。密着40/近30/中15=密着の答え。
// ※ラフィは技が3つしか無いため、Phase1の密着は bone75% / jump25% の2本立てが上限になる。
//   技数そのものを増やすのは作り込み(バッチ3以降)の仕事なのでここではやらない。
// ★v0.25.3593(社長裁定「近距離はなぎ払いとロール台本で。中距離遠距離がとびかかり、骨刃」):
// 間合いで技を完全に分担する。近=sweep/roll(50:50・叩き台)、中遠=jump/bone(従来比率を維持)。
// ※sweepのPhase2解禁(§6.28-8 #4)は既存裁定のまま=**Phase1の近距離はロール台本のみ**になる
//   (解禁するなら rafiMoveWeight のフェーズ制約を1行外す。事実として併記)。
export const RAFI_MOVE_WEIGHTS: BossMoveWeights<RafiMove> = {
  bone:  { melee: 0, near: 0, mid: 40, far: 25 },
  jump:  { melee: 0, near: 0, mid: 45, far: 75 },
  sweep: { melee: 50, near: 50, mid: 0, far: 0 },
  roll:  { melee: 50, near: 50, mid: 0, far: 0 },
  // ★挟み斬り: 近〜中(設計チャットの決め「近〜中の帯で既存と同程度」)。近=sweep/rollと同じ50、中=bone/jumpの間の40。
  //   密着(≤120)は跳び越える間合いが無いので0(Phase1の密着=ロール台本のみ、は従来どおり)。体力100%から出る(フェーズ制約なし)。
  flank: { melee: 0, near: 50, mid: 40, far: 0 },
};

/** 技×距離×フェーズ→実効重み。sweepはPhase2で解禁(§6.28-8 #4・従来どおり)。 */
export const rafiMoveWeight = (
  move: RafiMove,
  distance: number,
  phase: 1 | 2,
  weights: BossMoveWeights<RafiMove> = RAFI_MOVE_WEIGHTS,
): number => {
  if (move === 'sweep' && phase < 2) return 0;
  return weights[move][bossZoneForDistance(distance)];
};

/** 各技の適格判定=「現在ゾーンの実効重み>0」(旧ハードゲートの後継)。 */
export const rafiMoveEligible = (move: RafiMove, distance: number, phase: 1 | 2): boolean =>
  rafiMoveWeight(move, distance, phase) > 0;

const ALL_MOVES: RafiMove[] = ['bone', 'jump', 'sweep', 'roll', 'flank'];

/**
 * CD明けかつ現在ゾーンの重み>0の技から重み比例で1つ。該当無しはnull。
 * sweepReady: 薙ぎ専用CD(rSweepReadyAt)明けか(骨刃/飛び掛かりは一般行動ゲートのみで足りる)。
 * flankReady: 挟み斬り専用CD(rFlankReadyAt・12秒)明けか。
 */
export const pickRafiMove = (
  distance: number,
  phase: 1 | 2,
  sweepReady: boolean,
  rand: () => number = Math.random,
  flankReady = true,
): RafiMove | null => pickWeightedMove(
  ALL_MOVES,
  m => rafiMoveWeight(m, distance, phase),
  { bone: true, jump: true, sweep: sweepReady, roll: true, flank: flankReady },
  rand,
);

// ==== 挟み斬り(rf-flank)の幾何と段取り(純関数=判定はここ・描画は読むだけ) ======================
interface Pt { x: number; y: number }

/**
 * プレイヤーの「向いている方」(単位ベクトル)。移動中は移動の向き、止まっていれば最後の照準の向き。
 * どちらも無ければ null(呼び出し側が「ラフィから見てプレイヤーの向こう側」で補う)。
 */
export const rafiFlankFacing = (
  p: { vx: number; vy: number; aimX: number; aimY: number },
  moveEps = 5, aimEps = 1e-3,
): Pt | null => {
  const vl = Math.hypot(p.vx, p.vy);
  if (vl > moveEps) return { x: p.vx / vl, y: p.vy / vl };
  const al = Math.hypot(p.aimX, p.aimY);
  if (al > aimEps) return { x: p.aimX / al, y: p.aimY / al };
  return null;
};

/**
 * 1回目の着地点=プレイヤーの後ろ(向いている方の反対側)へ dist。向きが無い時は、
 * ラフィ→プレイヤーの向きの先(=プレイヤーを跳び越えた向こう側)。重なっていれば右へ。
 */
export const rafiFlankBehindPoint = (player: Pt, facing: Pt | null, boss: Pt, dist: number): Pt => {
  let ux: number, uy: number;
  if (facing) { ux = -facing.x; uy = -facing.y; } else {
    const dx = player.x - boss.x, dy = player.y - boss.y;
    const dl = Math.hypot(dx, dy);
    if (dl > 1e-6) { ux = dx / dl; uy = dy / dl; } else { ux = 1; uy = 0; }
  }
  return { x: player.x + ux * dist, y: player.y + uy * dist };
};

/** 2回目の着地点=1回目の着地点の、プレイヤーを中心にした点対称(=プレイヤーの前側)。 */
export const rafiFlankMirrorPoint = (player: Pt, landing: Pt): Pt =>
  ({ x: 2 * player.x - landing.x, y: 2 * player.y - landing.y });

/**
 * 着地点を「行ける帯」(clampPlayable=clampRectToPlayableArea の中心版)と拘束サークル(home 中心・半径 maxR)の
 * 両方に収める。収まらない時は収まる一番近い点。2つのクランプは交互に数回かけて両方を満たす点へ寄せる。
 */
export const rafiFlankClampLanding = (
  pt: Pt, arena: { cx: number; cy: number; maxR: number }, clampPlayable: (p: Pt) => Pt,
): Pt => {
  const inArena = (q: Pt): Pt => {
    const dx = q.x - arena.cx, dy = q.y - arena.cy;
    const dl = Math.hypot(dx, dy);
    if (dl <= arena.maxR || dl < 1e-9) return q;
    return { x: arena.cx + (dx / dl) * arena.maxR, y: arena.cy + (dy / dl) * arena.maxR };
  };
  let q = pt;
  for (let i = 0; i < 4; i++) {
    const a = inArena(clampPlayable(q));
    if (Math.abs(a.x - q.x) < 1e-6 && Math.abs(a.y - q.y) < 1e-6) return a;
    q = a;
  }
  return inArena(q);
};

/**
 * ★着地点の探し方(品質監査(A)「円の縁を背にした時の着地点」)。pref=プレイヤーから見た着地の向き(単位ベクトル)。
 * ① まず pref の向きへ dist の点を帯とサークルへ寄せる(rafiFlankClampLanding)。プレイヤーからの距離が
 *   dist×minFrac 以上残れば、それを使う(普段はここで決まる=寄せても大きく縮まない)。
 * ② 大きく縮む(=縁を背にしている)なら、**プレイヤーを中心に着地の向きを回す**: 5°刻みで pref に近い順に
 *   左右交互に試し、その向きで「帯とサークルの中に収まる一番遠い点(dist まで)」が dist×minFrac 以上取れる
 *   最初の向きを使う。どの向きも足りない時は、一番遠くまで取れた向き。
 * 着地点がプレイヤーに重ならないのは②の下限(dist×minFrac)が持つ。
 */
export const rafiFlankPickLanding = (
  player: Pt, pref: Pt, dist: number,
  arena: { cx: number; cy: number; maxR: number }, clampPlayable: (p: Pt) => Pt,
  minFrac = 0.75,
): Pt => {
  const pl = Math.hypot(pref.x, pref.y) || 1;
  const ux0 = pref.x / pl, uy0 = pref.y / pl;
  const first = rafiFlankClampLanding({ x: player.x + ux0 * dist, y: player.y + uy0 * dist }, arena, clampPlayable);
  const need = dist * minFrac;
  if (Math.hypot(first.x - player.x, first.y - player.y) >= need) return first;
  const ok = (q: Pt): boolean => {
    if (Math.hypot(q.x - arena.cx, q.y - arena.cy) > arena.maxR + 1e-6) return false;
    const c = clampPlayable(q);
    return Math.abs(c.x - q.x) < 0.5 && Math.abs(c.y - q.y) < 0.5;
  };
  /** その向きで収まる一番遠い距離(dist から 4px 刻みで近づけて最初に収まった所。収まらなければ0)。 */
  const reach = (ux: number, uy: number): number => {
    for (let t = dist; t > 0; t -= 4) if (ok({ x: player.x + ux * t, y: player.y + uy * t })) return t;
    return 0;
  };
  const a0 = Math.atan2(uy0, ux0);
  let best: { t: number; ux: number; uy: number } | null = null;
  for (let k = 1; k <= 36; k++) {
    for (const sgn of [1, -1]) {
      const a = a0 + sgn * k * (Math.PI / 36);
      const ux = Math.cos(a), uy = Math.sin(a);
      const t = reach(ux, uy);
      if (t >= need) return { x: player.x + ux * t, y: player.y + uy * t };
      if (!best || t > best.t) best = { t, ux, uy };
    }
  }
  if (best && best.t > 0) return { x: player.x + best.ux * best.t, y: player.y + best.uy * best.t };
  return first;
};

/** 切り裂きの段数。体力が thirdHpFrac 以下なら3回目(少し遅れて来る一撃)が付く。 */
export const rafiFlankSlashCount = (healthFrac: number, thirdHpFrac: number): 2 | 3 =>
  (healthFrac <= thirdHpFrac ? 3 : 2);

/** 段ごとの溜め(ms)。1・2回目=薙ぎの溜めそのもの、3回目だけ +extraMs(タイミングをずらしてくる一撃)。 */
export const rafiFlankSlashWindupMs = (step: number, sweepWindupMs: number, thirdExtraMs: number): number =>
  (step >= 3 ? sweepWindupMs + thirdExtraMs : sweepWindupMs);

/**
 * 赤い予告(薙ぎの帯)の流星の進み 0..1。**判定(angelBossTick)と描画(pixiScene)が同じこの1本を読む**:
 * 溜めの開始(until − windupMs)で0=出る、当たる瞬間(until=判定が積まれる時刻)で1=消え切る。
 */
export const rafiSweepTelegraphProg = (bossStateUntil: number, gameTime: number, windupMs: number): number =>
  (windupMs > 0 ? Math.max(0, Math.min(1, 1 - (bossStateUntil - gameTime) / windupMs)) : 1);

// 再構築: Phase2は骨刃→飛び掛かり→薙ぎの最大3段。各リンク65%で、薙ぎ後は必ず終わる。
export const RAFI_COMBO_FOLLOWUP: Partial<Record<RafiMove, RafiMove>> = { bone: 'jump', jump: 'sweep' };

// 連携時の飛び掛かりは、通常抽選の間合いゲート(>300px)を適用しない(★未決事項に記録)。
// 骨刃は≤300pxで発生するため、通常ゲートのままだと「骨刃の直後に距離が開いていない限り連携が
// 出ない」=設計意図(「骨刃が残る間に本体が跳んでくる=二正面」)とほぼ両立しなくなる。骨刃終了直後は
// 常に連携対象として扱う(気絶/プレイヤー死亡等の停止条件は呼び出し側=angelBossTick.tsが別途見る)。
export const pickRafiCombo = (
  justFinished: RafiMove,
  phase: 1 | 2,
  rand: () => number = Math.random,
): RafiMove | null => {
  if (phase !== 2) return null;
  return pickComboFollowup(justFinished, RAFI_COMBO_FOLLOWUP, RAFI_COMBO_CHANCE, () => true, rand);
};
