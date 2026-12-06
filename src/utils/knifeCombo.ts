// ★ナイフ(近接)の2連撃(社長指示2026-11-30「ナイフは2連撃までにする」・旧3連撃=社長指示2026-11-26)。旧3段目の役(締め)は2段目へ移した。
//   2連撃にした理由(社長の言葉・2026-11-30):「目的としては、カウンターできないリスクが増えたことと、攻撃力が下がったことで単純に間延びした感じがあります。」
//   設計の意図(社長の言葉・2026-11-30):「カウンターのメリットをすてて1.0倍のダメージを狙いに行くか、0.7で安牌に行くかになります。
//   連撃が増えたから単純にダメージ量アップしたね、ではないです。」=1段目(0.7・カウンター窓あり)で止める安全策か、
//   2段目(1.0・窓なし・締めの隙)まで振る攻めかの選択。2段目に窓を開ける・2段目の後の隙を縮める等、この選択を消す変更をしない。
//   隙 0.7秒・間隔 0.4秒・カウンターのクールダウンの規則は変えない(社長確認済み)。
// 鞭の3連撃(utils/whipCombo)と同じ作り。判定だけを置く純関数。数値は叩き台。
//  - タップ(近接の入力)ごとに 1→2→1… と1段ずつ進む。最後の振りから RESET_MS タップが無ければ1段目へ戻る。
//  - 段と段の間は最短 INTERVAL_MS(それより早いタップは1つだけ先行入力として持ち、間隔が明けたら出す)。2段目(締め)の後は隙(FINISH_RECOVERY_MS)。
//  - カウンター窓は1段目だけ・カウンターのクールダウンは連撃の終わりから(鞭と同じ規則)。
//  - 絵: 1段目=振り上げ(下から上へ斬り上げ) / 2段目(締め)=1段目で振り上げた所からの振り下ろし。どの段も少し踏み込む(2段目は大きく)。
import { comboFinishMoveMult } from './whipCombo';
import { stretchStopMs } from './meleeHitstopTiming';
import { applyHitstopK, knifeComboStageMoveKind } from './hitShake';

/** 段と段の間の最短(ms)。★0.4秒(社長裁定2026-11-27・旧 500)。 */
export const KNIFE_COMBO_INTERVAL_MS = 400;
/** 最後の振りからこれだけタップが無ければ1段目へ戻る(ms)。 */
export const KNIFE_COMBO_RESET_MS = 900;
/** 先行入力を持っておく長さの上限(ms)。 */
export const KNIFE_COMBO_QUEUE_MAX_MS = 600;
/** 2段目(締め)を振ってから次の振り(1段目)が出せるまで(ms)。★0.7秒(社長裁定2026-11-27・旧 1000=鞭と同じ値・その前 600)。鞭(WHIP_COMBO_FINISH_RECOVERY_MS)とは独立。 */
export const KNIFE_COMBO_FINISH_RECOVERY_MS = 700;
/** 2段目(締め)の後の隙の体の姿勢: 振り抜いた所で粘る長さ(ms・隙 1.0秒の時に 120→200。隙 0.7秒でも粘りの後の戻りが残る=そのまま)。 */
export const KNIFE_COMBO_FINISH_HOLD_MS = 200;
/** ★2段目(締め)の後の隙の前半(社長指示2026-11-26「隙の半分は立ち止まっててほしい」・旧3段目の役): 2段目を振った時刻からこの間、歩く速さ 0(ms=隙の半分・鞭と同じ比率)。そこから隙の終わりまでに慣性つきで戻る。 */
export const KNIFE_COMBO_FINISH_STOP_MS = KNIFE_COMBO_FINISH_RECOVERY_MS / 2;
/** 段ごとの踏み込み(体の幅に対する割合)。立ち・歩きの振りでも少し前へ出る(走りの踏み込みの方が大きければそちら)。 */
export const KNIFE_COMBO_STEP_FRAC = 0.3;
/** ★2段目(締め)だけの踏み込み(体の幅に対する割合・社長指示2026-11-26「ナイフは3段目だけもう少し前に出て」=旧3段目の役を2段目へ・叩き台)。尺(MELEE_LUNGE_MS)は他の段と同じ。 */
export const KNIFE_COMBO_FINISH_STEP_FRAC = 0.8;

export type KnifeComboStage = 1 | 2;
/** 連撃の段の数(2連撃・社長指示2026-11-30)。 */
export const KNIFE_COMBO_STAGES = 2;
/** 締めの段(=最後の段)。この段の後に隙・大きい踏み込み・立ち止まり・締め後のタップを捨てる・窓が開くまで次を出さない。 */
export const KNIFE_COMBO_FINISH_STAGE: KnifeComboStage = 2;
/** 締めの段か。 */
export const isKnifeComboFinish = (stage: number | undefined): boolean => stage === KNIFE_COMBO_FINISH_STAGE;
/** 段か(1..2)。 */
const isKnifeStage = (stage: number | undefined): stage is KnifeComboStage => stage === 1 || stage === 2;

/** ナイフ: 最後に振った段・時刻から、今の歩く速さの倍率(鞭の whipComboFinishMoveMult と同じ形)。締め(2段目)以外は 1。 */
export const knifeComboFinishMoveMult = (stage: number | undefined, comboAt: number | undefined, nowMs: number): number =>
  isKnifeComboFinish(stage) && (comboAt ?? 0) > 0 ? comboFinishMoveMult(nowMs - (comboAt as number), KNIFE_COMBO_FINISH_STOP_MS, KNIFE_COMBO_FINISH_RECOVERY_MS) : 1;

/**
 * 次の段。prev=前の段(0=まだ振っていない)・lastAt=前の振りの時刻・now=今(同じ時計)・counterReadyAt=カウンター窓が開ける時刻(knifeComboCounterPlan の readyAt・省略=見ない)。
 * ★1段目の後(社長指示2026-11-30「ひと振り目はそれに合わせる」=連撃前のナイフのテンポ): タップした時点でカウンター窓が開ける(readyAt に届いた)なら、
 *   連撃を続けず窓つきの1段目として出す=1段目だけを振り続けると、連撃前と同じく「振った時刻+ナイフのカウンターのクールダウン」ごとに窓つきの1段目が出る。
 *   それより前(段の間隔が明けた後〜窓が開ける前)のタップは2段目(連撃の継続・窓なし)。RESET_MS を過ぎたら従来どおり1段目。
 */
export const knifeComboNextStage = (prev: number, lastAt: number, now: number, counterReadyAt?: number): KnifeComboStage => {
  if (!(prev >= 1 && prev <= KNIFE_COMBO_STAGES) || !(now - lastAt <= KNIFE_COMBO_RESET_MS)) return 1;
  if (prev === 1 && counterReadyAt !== undefined && now >= counterReadyAt) return 1;
  return ((prev % KNIFE_COMBO_STAGES) + 1) as KnifeComboStage;
};
/** この段を振った後、次の振りが出せるまで(ms・近接CDの短縮を掛ける前)。 */
export const knifeComboGapMs = (stage: number): number => (isKnifeComboFinish(stage) ? KNIFE_COMBO_FINISH_RECOVERY_MS : KNIFE_COMBO_INTERVAL_MS);
/** タップを今すぐ振るか・予約するか・捨てるか(締め=2段目の前隙中と2段目の後の隙の間は捨てる)。 */
export const knifeComboTapAction = (now: number, cdEnd: number, pending: boolean, prevStage = 0): 'swing' | 'queue' | 'drop' => {
  if (!pending && now >= cdEnd) return 'swing';
  return isKnifeComboFinish(prevStage) ? 'drop' : 'queue';
};
/** 予約を出すか(間隔が明けて前隙中でない・予約が古すぎない)。 */
export const knifeComboQueuedAction = (now: number, queuedAt: number, cdEnd: number, pending: boolean): 'fire' | 'wait' | 'drop' => {
  if (now - queuedAt > KNIFE_COMBO_QUEUE_MAX_MS) return 'drop';
  return !pending && now >= cdEnd ? 'fire' : 'wait';
};
/**
 * 連撃が終わる時刻(この段を最後に止まった場合)。どの段もその振りの時刻(2連撃)。
 * ★1段目で止めた時もその振り=連撃前のナイフのテンポ(社長指示2026-11-30「ひと振り目はそれに合わせる」・旧 1段目=振り+RESET_MS)。
 * 1段目の後に2段目を振れば、2段目の時刻で終わりが付け直される(knifeComboCounterPlan)。
 */
export const knifeComboEndAt = (_stage: number, swingAt: number): number => swingAt;
export interface KnifeComboCounterPlan { open: boolean; comboCounter: boolean; readyAt: number }
/** 振りごとのカウンターの可否とクールダウン(鞭の whipComboCounterPlan と同じ規則)。 */
export const knifeComboCounterPlan = (stage: number, swingAt: number, readyAt: number, comboCounter: boolean, cdMs: number): KnifeComboCounterPlan => {
  const open = stage === 1 && swingAt >= readyAt;
  const inCombo = stage === 1 ? open : comboCounter;
  return { open, comboCounter: inCombo, readyAt: inCombo ? knifeComboEndAt(stage, swingAt) + cdMs : readyAt };
};
/**
 * ★次の振りが出せる時刻(社長指示2026-11-27「ナイフ、動ける様にはなるけど、カウンター窓開くまで振れるようにはしないで。」)。
 * gapMs=この段の間隔(knifeComboGapMs × 近接CDの短縮を掛けた後)・readyAt=この振りの後のカウンターが開ける時刻(knifeComboCounterPlan の readyAt)。
 * 2段目(締め)の後は、体が動けるようになる(隙=gapMs)だけでなくカウンター窓が開ける時刻まで次の1段目を出さない=締めの後の1段目は必ず窓が開く。
 * 1段目は段の間隔のまま(次の段にはもともと窓が無い)。
 */
export const knifeNextSwingAt = (stage: number, swingAt: number, gapMs: number, readyAt: number): number =>
  isKnifeComboFinish(stage) ? Math.max(swingAt + gapMs, readyAt) : swingAt + gapMs;
/**
 * ★段ごとのダメージの倍率: 2連撃にした時に社長が選んだ値(社長指示2026-11-30「0.7 1.0がいいかも」)= 1段目 0.7・2段目(締め)1.0。
 * (旧3連撃の時は 0.55/0.55/0.88=時間あたりを旧の1振りへ揃えた配り方・社長裁定2026-11-27。)
 * 掛けるのはナイフの連撃の通常の当たりだけ(会心・押し・止めは変えない)。段の外(0/未定義)は 1。
 */
export const KNIFE_COMBO_STAGE_DAMAGE_MULT: Readonly<Record<KnifeComboStage, number>> = { 1: 0.7, 2: 1.0 };
/** 段のダメージの倍率(段の外=1)。 */
export const knifeStageDamageMult = (stage: number | undefined): number =>
  isKnifeStage(stage) ? KNIFE_COMBO_STAGE_DAMAGE_MULT[stage] : 1;
/**
 * ★2段目(締め)が空中の敵に当たった時の横への押しの倍率(社長指示2026-11-30「空中の敵に２段目が当たったら、少し多めにノックバックして」・叩き台)。
 * 掛けるのはナイフの通常の押しの速さ(=同じ減速・同じ長さのまま距離が伸びる=慣性は既存のノックバックのまま)。浮きの高さ・拾いは変えない。
 */
export const KNIFE_FINISH_AIR_KNOCKBACK_MULT = 1.5;
/** 押しの倍率: 空中(airborne)×2段目(締め)だけ KNIFE_FINISH_AIR_KNOCKBACK_MULT・それ以外(地上・1段目・段の外)は 1。 */
export const knifeFinishKnockbackMult = (stage: number | undefined, airborne: boolean): number =>
  airborne && isKnifeComboFinish(stage) ? KNIFE_FINISH_AIR_KNOCKBACK_MULT : 1;
/** 振りの向き: +1=振り上げ(1段目) / -1=振り下ろし(2段目=締め)。 */
export const knifeComboSwingDir = (stage: number): 1 | -1 => (stage === 2 ? -1 : 1);
/** 段の踏み込みの距離(px)。runPx=走りの踏み込み(0=立ち・歩き)。2段目(締め)だけ大きく前へ出る(走りの踏み込みの方が大きければそちら)。 */
export const knifeComboStepPx = (bodyWidth: number, runPx: number, stage: number): number =>
  Math.max(runPx, bodyWidth * (isKnifeComboFinish(stage) ? KNIFE_COMBO_FINISH_STEP_FRAC : KNIFE_COMBO_STEP_FRAC));

/**
 * 体の動きの進み具合(描画だけ)。since=振り始めからの ms・windowMs=いつもの振りの表示の長さ。
 * 返り値 t=0..1(いつもの振りの式に渡す進み・0.5=踏み込みの頂点)・active=体の動きを出すか。
 * 1段目=いつもどおり(t=since/windowMs)。2段目(締め)=頂点(t=0.5)まではいつもどおり、そこで粘ってから、隙が明けるまでに減速してゆっくり戻る。
 */
export const knifeComboBodyT = (since: number, windowMs: number, stage: number): { t: number; active: boolean } => {
  if (!(since >= 0) || !(windowMs > 0)) return { t: 0, active: false };
  if (!isKnifeComboFinish(stage)) return since < windowMs ? { t: since / windowMs, active: true } : { t: 1, active: false };
  const peakMs = windowMs / 2;
  if (since < peakMs) return { t: since / windowMs, active: true };
  const total = Math.max(windowMs, KNIFE_COMBO_FINISH_RECOVERY_MS);
  const hold = Math.min(KNIFE_COMBO_FINISH_HOLD_MS, Math.max(0, total - peakMs) / 2);
  if (since < peakMs + hold) return { t: 0.5, active: true };
  const rest = Math.max(1, total - peakMs - hold);
  const u = (since - peakMs - hold) / rest;
  if (u >= 1) return { t: 1, active: false };
  const e = 1 - (1 - u) * (1 - u); // 減速して戻る(慣性)
  return { t: 0.5 + 0.5 * e, active: true };
};

/** 体の振りの姿勢が立ち姿へ戻る時刻(振り始めからの ms・knifeComboBodyT の active が切れる所)。2段目(締め)=隙が明けるまで・1段目=いつもの振りの表示の長さ。 */
export const knifeComboBodyEndMs = (windowMs: number, stage: number): number =>
  isKnifeComboFinish(stage) ? Math.max(windowMs, KNIFE_COMBO_FINISH_RECOVERY_MS) : windowMs;
/** 手のナイフの絵が引く長さ(ms)。体が立ち姿へ戻り切る時刻に消え切る。 */
export const KNIFE_COMBO_WPN_FADE_MS = 80;
/**
 * ★手のナイフの絵の濃さ(社長指示2026-11-26「ナイフは最後まで表示しといて欲しい」・描画だけ)。
 * 体の振りの姿勢が続く間(1段目=振りの表示の終わり・2段目=隙が明けて立ち姿に戻るまで)は 1。終わり際の FADE_MS で加減速つきに 0 へ(パッと消さない)。
 */
export const knifeComboWpnAlpha = (since: number, windowMs: number, stage: number): number => {
  if (!(since >= 0)) return 0;
  const end = knifeComboBodyEndMs(windowMs, stage);
  if (since >= end) return 0;
  const fade = Math.min(KNIFE_COMBO_WPN_FADE_MS, end / 2);
  if (since <= end - fade) return 1;
  const f = (since - (end - fade)) / fade;
  return 1 - f * f * (3 - 2 * f);
};

/**
 * ★段ごとの命中の手応え(社長「ナイフ攻撃のあたり感が弱い。ヒットストップかな」・鞭の WHIP_COMBO_FEEL と同じ作り・数値は叩き台)。
 * 全部同じ強さにしない: 1段目=軽く鋭い・2段目(締め)=一番重い(止め・粒・輪・光・重い音=旧3段目の値・揺れは長さ=旧2段目の90ms・強さ=旧3段目の9=社長指示2026-11-30「ナイフの二段目が当たったとき、少し長めのヒットストップと揺れ」「揺れは長めではなく大きさ」)。プレイヤー本人のナイフ連撃の命中だけ(isKnifeComboMode)。
 * stopMs=当たった敵だけの止め(上乗せ・ms)・selfStopMs=自分の振りの絵(体の姿勢・手のナイフ・手元の弧)を止める長さ(ms・描画だけ=判定・移動・段の間隔・窓・隙は変えない)。
 * shakeMs/shakeMag=画面の揺れ(0=足さない・今の近接の揺れはそのまま)・burst=刃の向きへ散る粒の数・ringR=輪の半径(0=無し)・glow=白い光の段(0..2)。
 * 音: hitRate=今の命中音(slash-damage)の高さの倍率・heavyVol=重い命中音(heavy-impact)を重ねる大きさ(0=重ねない)・heavyRate=その高さ。
 */
export interface KnifeComboFeel {
  stopMs: number; selfStopMs: number; shakeMs: number; shakeMag: number; burst: number; ringR: number; glow: 0 | 1 | 2;
  hitRate: number; heavyVol: number; heavyRate: number;
}
export const KNIFE_COMBO_FEEL: Readonly<Record<KnifeComboStage, KnifeComboFeel>> = {
  1: { stopMs: 60, selfStopMs: 45, shakeMs: 0, shakeMag: 0, burst: 6, ringR: 0, glow: 0, hitRate: 1.14, heavyVol: 0, heavyRate: 1 },
  2: { stopMs: 140, selfStopMs: 110, shakeMs: 90, shakeMag: 9, burst: 20, ringR: 100, glow: 2, hitRate: 0.86, heavyVol: 0.85, heavyRate: 0.9 },
};
/** 会心の上乗せ: 敵の止め +ms・自分の振りの止め +ms・揺れ +ms/+強さ(金の光と輪を足す)。 */
export const KNIFE_COMBO_CRIT_STOP_MS = 40;
export const KNIFE_COMBO_CRIT_SELF_STOP_MS = 30;
export const KNIFE_COMBO_CRIT_SHAKE_MS = 70;
export const KNIFE_COMBO_CRIT_SHAKE_MAG = 3;
/** 段の手応え(段の外は1段目)。 */
export const knifeComboFeel = (stage: number): KnifeComboFeel => KNIFE_COMBO_FEEL[isKnifeStage(stage) ? stage : 1];
/**
 * 当たった敵の止め(ms)・自分の振りの止め(ms)・揺れ(ms/強さ)。会心の上乗せ込み。
 * ★止めの長さは段の値 ×MELEE_HITSTOP_STRETCH(社長指示2026-11-27「もう少し止めてもいい気がする」・叩き台・旧 ×1)。会心の上乗せは今のまま足す。
 */
export const knifeComboHitStop = (stage: number, crit: boolean): { enemyMs: number; selfMs: number; shakeMs: number; shakeMag: number } => {
  const f = knifeComboFeel(stage);
  const shakeMs = f.shakeMs + (crit ? KNIFE_COMBO_CRIT_SHAKE_MS : 0), shakeMag = f.shakeMag + (crit ? KNIFE_COMBO_CRIT_SHAKE_MAG : 0);
  return {
    // ★技の係数(research/HITSTOP.md §2-5・§6): ×MELEE_HITSTOP_STRETCH の後に段の係数(1段目=軽い / 2段目=締め・旧3段目の係数)。会心の上乗せはその後。
    enemyMs: applyHitstopK(stretchStopMs(f.stopMs), knifeComboStageMoveKind(stage), crit ? KNIFE_COMBO_CRIT_STOP_MS : 0),
    selfMs: applyHitstopK(stretchStopMs(f.selfStopMs), knifeComboStageMoveKind(stage), crit ? KNIFE_COMBO_CRIT_SELF_STOP_MS : 0),
    shakeMs, shakeMag,
  };
};
/** 連打で同じ音が機械的に並ばないよう高さを揺らす幅(±割合)。 */
export const KNIFE_COMBO_PITCH_JITTER = 0.04;
/** 段の命中音の重ね(meleeHitSfxLayers の出力)の高さを段で変える。stage=0/未定義(ナイフの連撃以外)はそのまま返す。r=0..1 の乱数。 */
export const knifeComboSfxLayers = <T extends { rate: number }>(layers: readonly T[], stage: number | undefined, r: number): T[] => {
  if (!isKnifeStage(stage)) return layers.slice();
  const k = knifeComboFeel(stage).hitRate * (1 + KNIFE_COMBO_PITCH_JITTER * (2 * r - 1));
  return layers.map(l => ({ ...l, rate: l.rate * k }));
};

/**
 * ★自分の振りの止め(ヒットストップの本体・描画だけ)。振りの絵の時計(振り始めからの ms)を、当たった所で selfMs だけ止める。
 * rawSince=振り始めからの実の経過・hitSince=当たった瞬間の経過(振り始め→命中・負=この振りの命中ではない)・selfMs=止める長さ・
 * minAt=止め始める経過の下限(前隙の絵が振り抜きに届く所。前隙なしの直呼びで振り始めと同時に当たった時も、刃が出た所で止める)。
 * 止めの入り・明けで値は連続(時計を止めるだけ)=絵は瞬間移動しない。止めた分だけ、それより後の振りの絵(戻り・隙の姿勢)も後ろへずれる。
 */
export const knifeSwingDrawSince = (rawSince: number, hitSince: number, selfMs: number, minAt = 0): number => {
  if (!(hitSince >= 0) || !(selfMs > 0) || !(rawSince >= 0)) return rawSince;
  const at = Math.max(hitSince, minAt);
  if (rawSince <= at) return rawSince;
  return rawSince - Math.min(rawSince - at, selfMs);
};
