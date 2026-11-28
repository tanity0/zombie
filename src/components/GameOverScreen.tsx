import React, { useEffect, useMemo, useRef, useState } from 'react';
import TapWord from './TapWord';
import { GameStats } from '../types/game';
import { formatTime } from '../utils/renderUtils';
import { calculateResultScore, topScoreItem } from '../utils/resultScoring';
import { useGameStore, skillGoldRushMult, enemyDeathLabel } from '../store/gameStore';
import { LOOP1_REPORT_LINES } from '../utils/stage1FirstLoop';
import { enemyArtName } from '../utils/enemyArt';
import { normalizeNamedName } from '../utils/namedEnemy';
import { shallow } from 'zustand/shallow';
import { playSfx } from '../audio/audioManager';
import NoBounceScroller from './NoBounceScroller';
import { equipmentById, equipmentDescription, equipIconName, hasEquipIcon, equipScrapGold } from '../data/equipment';
import { spritePath } from '../utils/spriteLoader';
import { LAB_CRAWLER_BLAST_OWNER } from '../utils/labCrawlerTick'; // ステージ2の這う塊(敵の型を持たない)の名札
import type { EquipSlot } from '../types/game';
import type { BenchmarkResult } from './BenchmarkOverlay';
import { getSelectedStageId, getSelectedMission, submitStageHighScore, getRunCores, pushRunCore, type RunCore } from '../data/progress';
import { getRunPois, isPoiRevealed } from '../world/pois';
import { getStage, stageDateLabel, REVISIT_MISSION } from '../data/campaign';
import { getArchiveRecord, unlockRecordsForStage, markRecordRead, type ArchiveRecord } from '../data/storyArchive';
import { AREA_ZONE_NAMES, AREA_THRESHOLDS, isLabCrawlerProxyType } from '../utils/enemyUtils';
/** ステージ2(研究所)のリザルトで、区域名をすべてこの名前に揃える(社長指示2026-10-20)。 */
const LAB_RESULT_ZONE_NAME = '未確認汚染エリア';
const SHRINE_LABEL_BY_ID: Record<string, string> = { 'shrine-body': '鎧の祠', 'shrine-arms': '小手の祠', 'shrine-accessory': '兜の祠' };
import { clampRank, promotionScore, PROMOTION_BOTTLENECK_LABEL } from '../utils/rankAssessor';
import { isKomaLogEnabled, komaLogSummary, logKomaSummary } from '../utils/komaLog';
import { hasPendingTraitRecords, settlePendingTraits, pendingBossClears, loadPlayerProfile } from '../utils/playerTraits';
import { buildRunTimeline, buildDuoRunTimeline } from '../utils/ghostAlbum';
import { duoClearsThisRun } from '../utils/duoRecords';
import { BossClearCardRow, BossClearStrip, GhostAllyCard } from './GhostRecordCards';
import {
  wallAchievementHeadline, metersToNextWall, rankLabel,
} from '../utils/wallProgress';
import DirectorResult from './DirectorResult';
import { commitMasteryRun, getLastMasteryCommit, type MasteryCommitResult } from '../utils/mastery';
import MasteryResult from './MasteryResult'; // 熟練の棒が貯まる区画(research/MASTERY.md §6-2)
import ResultReach, { ResultReachHeadline } from './ResultReach';
import {
  endGhostOnlineRun, ghostGoldMultiplier, sendGhostFeedback, uploadGhostSlots,
} from '../utils/ghostOnline';

// PACING_PUZZLE.md §5.17 M14: 縦の深度メーターの表示スケール(深層域の余白込み)。表示専用の定数。
const WALL_METER_SCALE_MAX = AREA_THRESHOLDS[AREA_THRESHOLDS.length - 1] + 1000;

// AIディレクター振り返り(緊張曲線+難易度スコア+ランク階段)。v0.25.1374(社長指示)から
// リザルトに常時表示(記録側DIRECTOR_ACTIVEは元々既定ON)。?director=0で記録ごと非表示。
const directorEnabled = typeof window === 'undefined' || new URLSearchParams(window.location.search).get('director') !== '0';

// PACING_PUZZLE.md §5.19 バッチM18: リザルト画面の整理(3層化)。復帰フラグ=?resultclassic=1で
// 旧レイアウト(整理前)を全体表示。安全弁のため旧JSXは削除せずこのフラグの下に残す。
const resultClassicMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('resultclassic') === '1';
// 社長指示2026-09-14「リザルトで装備の持ち越しシステム、一旦非表示にしておいて。複雑になってきたから削る」:
// クリア/撤退時の「持ち帰る装備を1つ選択」の枠を出さない(=未選択と同じ扱い・持ち帰りなし)。仕組み(takeHomeEquipment /
// carriedEquip の台帳・キャラ選択画面の表示)は残してあるので、戻す時はこのフラグ1つ。
const TAKE_HOME_EQUIP_ENABLED = false;
// リザルトのページ送りの尺(index.css の .result-page-out-* / .result-page-in-* と揃える)。
const RESULT_PAGE_OUT_MS = 170;
const RESULT_PAGE_IN_MS = 340;

interface GameOverScreenProps {
  stats: GameStats;
  onReturnToMenu: () => void;
  onPlayAgain: () => void;
  won?: boolean;
  withdraw?: boolean; // 商人「帰還」=任意撤収。死亡ではない(装備ロスト無し)・クリアでもない(ボーナス/進行なし)。
  benchmarkResult?: BenchmarkResult | null;
}

const formatBenchmarkShareText = (result: BenchmarkResult): string => {
  const safeStage = result.stages.filter(stage => stage.grade === 'PASS').at(-1);
  const stopStage = result.stages.find(stage => stage.grade !== 'PASS');
  // Δms = その段の負荷が1フレームに足したms(直前の基準段との差)。**系統・実行順・熱をまたいで
  // 比較できる唯一の量**なので avg より先に読む(v0.25.2690)。sd はばらつき=差が有意かの目安。
  // Δadj = 熱ダレ補正後(検算段で実測した増加量を経過時間で按分して引いたもの)。**まずこれを読む**。
  // Δraw は補正前。段は重→軽の順に走るので、raw は軽い段ほど不当に重く出る(v0.25.2694)。
  const stageLines = result.stages.map(stage =>
    `${stage.id} ${stage.category} ${stage.label}: ${stage.grade} `
    + `Δadj ${stage.deltaAdjMs >= 0 ? '+' : ''}${stage.deltaAdjMs.toFixed(1)}ms (raw ${stage.deltaMs >= 0 ? '+' : ''}${stage.deltaMs.toFixed(1)}) `
    + `avg ${stage.avgFps.toFixed(1)} min ${stage.minFps} sd ${stage.sdMs.toFixed(1)} p95 ${stage.p95Ms.toFixed(1)}ms `
    + `slow ${(stage.drops * 100).toFixed(0)}% n${stage.sampleCount} t${(stage.elapsedAtStartMs / 1000).toFixed(0)}s / ${stage.stress}`
  );
  const canaryLine = result.canaryFps.length
    ? `canary: ${result.canaryFps.map(v => v.toFixed(1)).join(' → ')} (drift ${result.driftMs >= 0 ? '+' : ''}${result.driftMs.toFixed(1)}ms/frame)`
    : 'canary: off';
  // 検算段=最初の段を最後にもう一度。**この1本の中で数字が動いたか**の直接の答え
  // (基準段は軽くて60fpsで頭打ちになり、軽い熱ダレを見逃すため・v0.25.2691)。
  const repeatLine = (() => {
    const rep = result.repeatStage;
    if (!rep) return 'repeat: off';
    const first = result.stages.find(stage => stage.id === rep.id);
    if (!first) return `repeat: ${rep.label} avg ${rep.avgFps.toFixed(1)} Δ${rep.deltaMs >= 0 ? '+' : ''}${rep.deltaMs.toFixed(1)}ms`;
    const shift = rep.deltaMs - first.deltaMs;
    // fx/n も出す: **検算段が本当に同じ負荷を測ったか**の検算(数が違えば熱ダレではなく実装ミス)。
    return `repeat: ${rep.label} ${first.avgFps.toFixed(1)} → ${rep.avgFps.toFixed(1)} `
      + `(Δ${first.deltaMs >= 0 ? '+' : ''}${first.deltaMs.toFixed(1)} → Δ${rep.deltaMs >= 0 ? '+' : ''}${rep.deltaMs.toFixed(1)}ms, `
      + `shift ${shift >= 0 ? '+' : ''}${shift.toFixed(1)}ms) `
      + `fx ${first.maxFx}→${rep.maxFx} enemy ${first.maxEnemies}→${rep.maxEnemies} sd ${first.sdMs.toFixed(1)}→${rep.sdMs.toFixed(1)} n ${first.sampleCount}→${rep.sampleCount}`;
  })();

  // ★計測条件(URLのツマミ)を結果に焼き込む(v0.25.2682)。
  // これが無いと**後から「どの条件で測ったか」が分からない**——実際にそれで判定が止まった
  // (社長のベンチ結果を見て `?glowhalo=` を付けたか分からず、結論を書けなかった)。
  // 「計測結果は、条件が一緒に書かれていて初めて資料になる」。
  const knobs = (() => {
    if (typeof window === 'undefined') return '';
    const q = new URLSearchParams(window.location.search);
    // 描画負荷に効く/計測の解釈に効くものだけを拾う(全部出すと読みにくい)。
    // glowweight/glowstretch/glowsumcap/glowpunch: 影の支配光(Ldom)の量ツマミ(§3-9-B v9・社長裁定S-2/S-4)。
    // glowfade: 影の先端ベクトルが縮む時の補間時定数ms(裁定S-7・既定220)。0=即戻り。
    // footalpha: 絵の「実アルファ内容の下端」を測る際の不透明しきい値(裁定S-6・既定128)。
    const keys = ['glowhalo', 'glowcore', 'refl', 'evshadow', 'benchonly', 'warm', 'canary', 'repeat', 'pool', 'poolr', 'plight', 'res', 'bloom', 's5fire', 'zoomlock', 'dev', 'glowweight', 'glowstretch', 'glowsumcap', 'glowpunch', 'glowfade', 'footalpha',
      // v0.25.2779: 補助光の連動 / 黒い円の立ち上がり / コントラストパンチの置き場所
      'lightyield', 'lightyieldms', 'torchreach', 'torchgain', 'glowlightreach', 'glowlightgain',
      'shaderise', 'punchgrade', 'punchfw', 'punchlight', 'punchgain', 'punchcontrast', 'punchbright', 'torchpunchreach', 'lightdbg', 'hidelayer',
      // v0.25.2817(§3-9-C ★A/★D-2): 半影(内側フェザー)と、素材の空白の切り詰め。
      // penumbra=0 で半影OFF(1パスぼかしへ)/ shadowtrim=0 で切り詰めOFF(空白ごと焼く)。
      'penumbra', 'penumbrahard', 'penumbrasoft', 'penumbrak0', 'penumbrak1', 'penumbrapow', 'shadowtrim'];
    const on = keys.filter(k => q.get(k) !== null).map(k => `${k}=${q.get(k)}`);
    return on.length ? on.join(' ') : 'なし(既定)';
  })();

  return [
    `BENCH v${typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'unknown'}`,
    `knobs: ${knobs}`,
    `grade: ${result.grade === 'PASS' ? 'SAFE' : result.grade}`,
    `summary: avg ${result.avgFps.toFixed(1)} min ${result.minFps} slow ${(result.drops * 100).toFixed(0)}% enemy/fx ${result.maxEnemies}/${result.maxFx}`,
    canaryLine,
    repeatLine,
    // ★凡例(v0.25.2695)。Δが負になるのはバグではない——基準段は vsync 天井(60fps=16.67ms)で
    // 頭打ちしており、端末の素の速さがそれより速いぶんだけ**全段が一律に過小**に出るため。
    // 一律のオフセットなので**段どうしの差は正しい**。この注意書きが無いと必ず誤読される。
    'legend: Δ=基準段(vsync 60fps)からの1フレーム増分ms / adj=熱ダレ補正後・raw=補正前 / '
    + '基準が天井なので絶対値は一律に過小(負もありうる)=**段どうしの差**で読む / t=段の開始時刻',
    `safe: ${safeStage?.safeStress ?? 'not found'}`,
    `stop: ${stopStage ? `${stopStage.label} ${stopStage.grade}` : 'max passed'}`,
    `device: ${result.diagnostics.verdict}`,
    `net: avg ${result.diagnostics.netRttAvg.toFixed(0)}ms max ${result.diagnostics.netRttMax.toFixed(0)}ms n${result.diagnostics.netSamples} fail${result.diagnostics.netFailures}`,
    `main: avg ${result.diagnostics.mainDelayAvg.toFixed(0)}ms max ${result.diagnostics.mainDelayMax.toFixed(0)}ms n${result.diagnostics.mainSamples}`,
    `weak: ${result.bottleneck}`,
    ...result.categorySummary,
    'stages:',
    ...stageLines,
  ].join('\n');
};

const copyText = async (text: string): Promise<void> => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!copied) throw new Error('copy failed');
};


/**
 * 死亡時の「倒した相手」(社長指示2026-10-09「死亡時、リザルトにプレイヤーを殺した敵のアイコンと名前を表示。次回出撃時にネームド化」)。
 * ★表示の型(社長指示2026-10-13): 全ての敵・ボスが対象。名前+死因の情報(「噛みつき」等の技の名=社長「死因情報はそのまま」)。
 *   宿敵の説明の文は出さない。この死で宿敵が決まった時だけ「名前 → 宿敵化」。宿敵になるかどうかの規則は今まで通り(decidePromotionOnDeath)。
 *   宿敵本人に倒された時は、その宿敵の名前(ゲーム中の帯で名乗っている名)。
 * 型の分からない被弾(罠・環境)では絵を出さず、死因の名だけ。
 */
const KillerLine: React.FC<{ deathCause: string }> = ({ deathCause }) => {
  const { type, id, far, promo, byNamed, namedName } = useGameStore(s => ({
    type: s.lastDamagerType, id: s.lastDamagerId, far: s.farBackdrop, promo: s.namedFoePromotion,
    byNamed: s.lastDamagerWasNamed, namedName: s.namedFoe ? normalizeNamedName(s.namedFoe.name) : '',
  }), shallow);
  // 絵の候補: 単独の絵 → ドット絵の上書き(atlas-px2/・ステージ1のボス等はここにしか無い)。両方無ければ絵を出さない。
  const [artStep, setArtStep] = useState(0);
  const typeName = type ? enemyDeathLabel(type) : '';
  const promoted = promo?.kind === 'new';
  // 宿敵本人に倒された時(この死で新しく決まったのではない)は宿敵の名、それ以外は敵の名。
  const name = !promoted && byNamed && namedName ? namedName : typeName;
  const artName = type ? enemyArtName(type, id ?? '', far ?? '') : '';
  const artCandidates = artName ? [spritePath(artName), spritePath(`atlas-px2/${artName}`)] : [];
  const art = artCandidates[artStep] ?? '';
  // 死因は「◯◯の△△」形式なので、名乗った直後に名前を繰り返さない=技の名だけ(社長指示2026-10-13「踏み鳴らし だけでいい」)。
  // 型の名で始まればそこを外す。始まらない書き方(「ミーミルのレーザー」「幻影のドッグ」等・名前の表記が型の名と違う)は
  // 最初の「の」までを外す。宿敵本人に倒された時は型の名も添える。
  const move = !typeName || deathCause === typeName ? ''
    : deathCause.startsWith(`${typeName}の`) ? deathCause.slice(typeName.length + 1)
      : deathCause.includes('の') ? deathCause.slice(deathCause.indexOf('の') + 1) : deathCause;
  const sub = [!promoted && byNamed && namedName ? typeName : '', move].filter(Boolean).join('・');
  // ステージ2の這う塊は敵の型を持たない(倒した相手の記録が null になる)ので、死因の名から見分けて名前と絵を出す。
  // 第2版: 叩きつけの持ち主=代理の Enemy(型 'lab-crawler'・絵は無い)なので、記録がその型の時も同じ枝で出す。
  // 絵=歩きシート(4800×130・12コマ×400)の1コマ目を切り出して表示(高さ56)。★素材を差し替えたらこの3つの寸法も直す。
  const crawlerName = enemyDeathLabel(LAB_CRAWLER_BLAST_OWNER);
  if ((!type || isLabCrawlerProxyType(type)) && deathCause.startsWith(`${crawlerName}の`)) {
    const SHEET_W = 4800, SHEET_H = 130, FRAME_W = 400;
    const k = 56 / SHEET_H;
    return (
      <div className="mt-3 border-l-2 border-rose-400/60 bg-rose-950/20 px-3 py-2 text-left">
        <p className="text-[10px] uppercase tracking-widest text-white/45">死因</p>
        <div className="mt-1 flex items-end gap-3">
          <div className="flex shrink-0 flex-col items-center">
            <div style={{
              width: Math.round(FRAME_W * k), height: 56, imageRendering: 'pixelated',
              backgroundImage: `url(${spritePath('lab/lab-crawler-walk')})`, backgroundRepeat: 'no-repeat',
              backgroundSize: `${Math.round(SHEET_W * k)}px 56px`, backgroundPosition: '0 0',
            }} />
            <div className="h-px w-full bg-gradient-to-r from-transparent via-rose-300/40 to-transparent" />
          </div>
          <div className="min-w-0 pb-1">
            <p className="text-[16px] font-semibold leading-tight text-rose-200">{crawlerName}</p>
            <p className="mt-0.5 text-[11px] text-rose-200/70">{deathCause.slice(crawlerName.length + 1)}</p>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-3 border-l-2 border-rose-400/60 bg-rose-950/20 px-3 py-2 text-left">
      <p className="text-[10px] uppercase tracking-widest text-white/45">死因</p>
      <div className="mt-1 flex items-end gap-3">
        {type && art && (
          <div className="flex shrink-0 flex-col items-center">
            <img key={art} src={art} alt="" style={{ height: 56, width: 'auto', imageRendering: 'pixelated' }} onError={() => setArtStep(k => k + 1)} />
            <div className="h-px w-full bg-gradient-to-r from-transparent via-rose-300/40 to-transparent" />
          </div>
        )}
        <div className="min-w-0 pb-1">
          <p className="text-[16px] font-semibold leading-tight text-rose-200">
            {type ? name : deathCause}
            {type && promoted && (
              <span className="type-world ml-1.5 text-amber-300">→ 宿敵化</span>
            )}
          </p>
          {type && sub && <p className="mt-0.5 text-[11px] text-rose-200/70">{sub}</p>}
        </div>
      </div>
    </div>
  );
};

const GameOverScreen: React.FC<GameOverScreenProps> = ({
  stats,
  onReturnToMenu,
  onPlayAgain,
  won = false,
  withdraw = false,
  benchmarkResult = null
}) => {
  const [benchmarkCopyState, setBenchmarkCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [komaCopyState, setKomaCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  // PACING_PUZZLE.md §5.19 M18④: スコア内訳とAIディレクターは別々の開閉(独立トグル2つ・ローカルuseState)。
  const [scoreDetailOpen, setScoreDetailOpen] = useState(false);
  const [directorOpen, setDirectorOpen] = useState(false);
  // 研究所(ラボ)ステージか。speedBonus はラボ勝利のみ。stageTheme は勝利後も保持される
  // (ステージ2は屋外ラボ=indoorMode は false なので theme で判定する)。
  const isLab = useGameStore(s => s.stageTheme === 'lab');
  // 死亡時の「装備ロスト」明示用。装備していたかの派生ブール(静的画面なので再描画コスト無し)。
  const hadEquipment = useGameStore(s => Object.values(s.player.equipment).some(Boolean));
  // 死因(直近の被弾原因)。
  const deathCause = useGameStore(s => s.lastDamageSource);
  // PACING_PUZZLE.md §5.14 M13: 宿敵(ネームド)の登場結果(このランで出現した場合のみ表示)。
  const namedFoeResult = useGameStore(s => s.namedFoeResult);
  // 小烏丸解禁(社長指示): このランでトール初回討伐=小烏丸を永続解禁したか(静的画面なので毎フレ再描画なし)。
  // 解禁したランのリザルトで1回だけ解禁ポップアップを出す(OK/×で閉じる=setKogarasuPopupOpen(false))。
  const kogarasuUnlockedThisRun = useGameStore(s => s.kogarasuUnlockedThisRun);
  const brawlerArtsLearnedThisRun = useGameStore(s => s.brawlerArtsLearnedThisRun); // 格闘技の体得(research/BRAWLER.md §36-2)
  const avatarsEarnedThisRun = useGameStore(s => s.avatarsEarnedThisRun); // 手に入れたアバター(斗戦勝仏の報酬)
  const [kogarasuPopupOpen, setKogarasuPopupOpen] = useState(true);
  // PACING_PUZZLE.md §5.17 M14: 到達譜=二軸の壁(深さ×ランク)。ステージ毎の自己最深/自己最高ランク。
  const wallMeta = useGameStore(s => s.wallMeta);
  // PACING_PUZZLE.md §5.17-追補/§5.19 M18: 昇格度(惜しさ)。直近に完了した「通常」コマのスナップショット
  // (コマ切替の度にしか変わらないので毎フレーム購読ではない・静的画面のReact規律に抵触しない)。
  const lastKomaAssessmentInput = useGameStore(s => s.lastKomaAssessmentInput);
  // クリア時の「装備1個持ち帰り」選択。装備ロードアウト(静的画面なので安定参照)。
  const carriedLoadout = useGameStore(s => s.player.equipment);
  const takeHomeEquipment = useGameStore(s => s.takeHomeEquipment);
  const [carriedPick, setCarriedPick] = useState<string | null>(null); // null=未選択 / '__none__'=持ち帰らない / defId
  const pickCarry = (defId: string | null) => {
    playSfx('ui-select');
    takeHomeEquipment(defId);   // localStorage へ即時保存(持ち帰り確定)
    setCarriedPick(defId ?? '__none__');
  };
  // BOT_AND_GHOST.md §2.7 制約2(G3): このランで守護霊(ゴースト)が発動したか(静的画面なので再描画コスト無し)。
  // 発動していたら totalScore が×0.5 される(掛け算は合流点=calculateResultScore の1箇所。黙って半分にしない
  // ため、下のSCORE欄に「守護霊が共闘: スコア半分」の1行を出す)。ゴールド換金は対象外(誇り=順位だけを差し出す)。
  // BOT_AND_GHOST.md §2.6(保存の保留化・社長裁定v0.25.2476): このランで守護霊プロファイルの保留記録
  // (ボス交戦セッション)が1件以上あるか。モジュールシングルトンをマウント時に1回だけ読む(リザルト
  // 表示中は不変)。チェック状態もローカルstateのみ=毎フレーム変化するstore購読なし(React再描画規律)。
  // ボス交戦なし/守護霊装備/?ghost=1のランは保留が空(そもそも計測されていない)のでチェックは出ない。
  // ★検収是正(重大1・記録ゲート): AI_HUMANIZE.md B1のコマ台帳(moveHabits)も「撃破+リザルト通過」
  // でしか保存されないよう揃えた(playerTraits.foldHabitEpisodesが撃破シグナル[pendingRecords内の
  // kind:'bossStyle']を見て保存を止める)。撃破ランなら必ずbossStyleレコードが積まれているので、
  // このチェックボックスが出るランと「コマが保存されうるラン」は常に一致する(=このチェックが
  // 出ないままコマだけ保存される穴は無い)。
  const [hasPendingTraits] = useState(() => hasPendingTraitRecords());
  const [traitOptOut, setTraitOptOut] = useState(false);
  // BOT_AND_GHOST.md §2.13/§2.16 B: 撃破の年表。**マウント時に1回だけ**読む3つ(保留中の撃破/
  // 反映前の保存プロファイル/同行守護霊)からカードを組み立てる。以後リザルト表示中は不変=
  // 毎フレーム変わるstoreの購読はしない(React再描画規律)。撃破が無いランは空配列=年表を出さない。
  const [runClears] = useState(() => pendingBossClears());
  const [profileBeforeSettle] = useState(() => loadPlayerProfile());
  const timeline = useMemo(
    () => buildRunTimeline(runClears, profileBeforeSettle),
    [runClears, profileBeforeSettle]
  );
  // 「守護霊へ採用」チェック。**既定=全部ON**(叩き台・§2.16 B)。ローカルstateのみ。
  const [adoptedSlots, setAdoptedSlots] = useState<Set<string>>(() => new Set(runClears.map(c => c.slotKey)));
  const toggleAdopt = (slotKey: string, next: boolean) => {
    playSfx('ui-select');
    setAdoptedSlots(prev => {
      const s = new Set(prev);
      if (next) s.add(slotKey); else s.delete(slotKey);
      return s;
    });
  };
  // §2.17(GHOST-DUO-RECORDS): 同行枠の年表。守護霊同行ランの撃破は打刻時に台帳へ確定済みなので、
  // ここは**マウント時に1回だけ**読む表示専用ビュー(以後不変=毎フレーム変わるstore購読なし)。
  // ソロ枠(timeline)とは構造的に排他: 同行ランは計測されない(保留=空)/ソロランは同行台帳に積まれない。
  const [duoClears] = useState(() => duoClearsThisRun());
  const duoTimeline = useMemo(() => buildDuoRunTimeline(duoClears), [duoClears]);
  // §2.15/§2.16 B: このランに同行した守護霊(召喚時に1回だけ書かれる不変の写し=購読しても安定)。
  const ghostAlly = useGameStore(s => s.ghostAlly);
  const ghostSummonedThisRun = useGameStore(s => s.ghostSummonedThisRun);
  const ghostSourceThisRun = useGameStore(s => s.ghostSourceThisRun);
  const ghostFeedbackTargetThisRun = useGameStore(s => s.ghostFeedbackTargetThisRun);
  const [ghostLiked, setGhostLiked] = useState(false);
  const ghostFeedbackSentRef = useRef(false);
  // リザルトの2ページ構成(社長承認2026-11-28)。1ページ目=守護霊(このランの撃破を守護霊に学ばせるかを決める)、
  // 2ページ目=結果(深度・スコア・ゴールド等+同行の年表・同行した守護霊)。
  // 1ページ目を出すのは「討伐年表がある・守護霊を連れていない・保留の記録がある」ランだけ。それ以外はいきなり結果を出す(従来どおり)。
  // 1ページ目の「反映させる/反映させない」は traitOptOut を決めて結果へ進むだけ。確定(settleAnd)は結果の閉じるボタンで今までどおり。
  // 切り替えは「出る側が加速して抜ける → 入る側が減速して止まる」(index.css の result-page-*)。ローカル state のみ=毎フレームの購読なし。
  const hasDecidePage = timeline.length > 0 && !ghostSummonedThisRun && hasPendingTraits;
  const [resultPage, setResultPage] = useState<'ghost' | 'result'>(() => (hasDecidePage ? 'ghost' : 'result'));
  const [traitDecided, setTraitDecided] = useState(false);
  // 結果のページは初めて見せる時に組む(隠したまま組むと、熟練の棒の伸び・音や到達譜の掘り下がりが見えない所で終わってしまう)。
  // 一度組んだら「戻る」で隠すだけ(行き来で演出をやり直さない)。
  const [resultMounted, setResultMounted] = useState(!hasDecidePage);
  const [pageAnim, setPageAnim] = useState<'' | 'out-fwd' | 'in-fwd' | 'out-back' | 'in-back'>('');
  const pageTimersRef = useRef<number[]>([]);
  useEffect(() => () => { pageTimersRef.current.forEach(t => window.clearTimeout(t)); }, []);
  const goResultPage = (to: 'ghost' | 'result') => {
    if (pageAnim || to === resultPage) return;
    playSfx('ui-select');
    const fwd = to === 'result';
    setPageAnim(fwd ? 'out-fwd' : 'out-back');
    pageTimersRef.current.push(window.setTimeout(() => {
      setResultPage(to);
      if (to === 'result') setResultMounted(true);
      setPageAnim(fwd ? 'in-fwd' : 'in-back');
      pageTimersRef.current.push(window.setTimeout(() => setPageAnim(''), RESULT_PAGE_IN_MS));
    }, RESULT_PAGE_OUT_MS));
  };
  // 「反映させる」=traitOptOut false /「反映させない」=true。採用が全部外れたまま「反映させる」は、今までどおり反映なし(adopted 空)。
  const decideTraits = (optOut: boolean) => {
    if (pageAnim) return;
    setTraitOptOut(optOut);
    setTraitDecided(true);
    goResultPage('result');
  };
  // そのページに付けるアニメの class(出ていく間は押せない=キー/パッドの候補からも外れる)。
  const pageAnimClass = (pg: 'ghost' | 'result'): string => {
    if (!pageAnim || resultPage !== pg) return '';
    return ` result-page-${pageAnim}${pageAnim.startsWith('out') ? ' pointer-events-none' : ''}`;
  };
  // リザルトを閉じる3操作(OK/もう一度プレイ/メニューに戻る)の合流点=commit/破棄の唯一の分岐点。
  // チェックなし(既定)=保留をcommit(従来どおりEMA反映・結果は旧実装とビット一致)/
  // チェックあり=全破棄。resetGame(次ラン開始)より前に呼ばれるのでbotTelemetryの分母も生きている。
  // v0.25.2553(§2.16 A): 年表が出ているランは**採用スロットの一覧**を渡す(全不採用=反映しない)。
  // 年表が無いラン(撃破なし)は undefined=従来どおり全採用のまま(既定経路の結果は不変)。
  const settleAnd = (navigate: () => void) => () => {
    const adopted = timeline.length > 0 ? [...adoptedSlots] : undefined;
    settlePendingTraits(traitOptOut, adopted);
    if (!traitOptOut && !ghostSummonedThisRun && adopted && adopted.length > 0) {
      uploadGhostSlots(loadPlayerProfile(), adopted);
    }
    if (!ghostFeedbackSentRef.current && ghostFeedbackTargetThisRun) {
      ghostFeedbackSentRef.current = true;
      void sendGhostFeedback(ghostFeedbackTargetThisRun, ghostLiked);
    }
    endGhostOnlineRun();
    navigate();
  };
  // 育成のスコア補正(そのランの焼き値)。ハイスコアと換金の両方に掛かる(社長裁定2026-08-20)。
  const growthScoreMult = useGameStore(s => s.player.growthScoreMult ?? 1);
  // ステージ難度のスコア補正(同・焼き値)。高難度ステージほどスコア・換金が増える(S6=×1.8)。
  const stageScoreMult = useGameStore(s => s.player.stageScoreMult ?? 1);
  // そのランの終わりに実際に持っているスクラップ(storeのplayerはこのランの状態のまま)。スコアと換金の「残スクラップ」はこれで数える。
  const heldStraps = useGameStore(s => s.player.straps);
  const {
    damageScore,
    finisherScore,
    comboScore,
    treasureScore,
    eliteBossScore,
    scrapScore,
    survivalScore,
    speedBonus,
    clearBonus,
    totalScore,
    goldEarned: goldEarnedBase,
  } = calculateResultScore(stats, won, isLab, growthScoreMult, stageScoreMult, heldStraps);
  // スキル: ゴールドラッシュ(§6.10 M33⑪) = リザルトのラン獲得ゴールド ×1.2/1.35/1.5(Lv・四捨五入)。
  // そのランで装備していた場合に適用(storeのplayerはこのランの状態のまま)。表示と加算で同じ値を使う。
  const goldRushMult = useGameStore(s => skillGoldRushMult(s.player));
  // research/GROWTH.md v4: 永続育成のゴールド倍率(そのランの焼き値)も**この算出行**に掛ける。
  // 倍率を全部掛けてから最後に1回だけ round する(下の addGold は goldEarned+装備換金の合算なので、
  // そちらで掛けると装備換金まで増えてしまう=禁止)。
  const growthGoldMult = useGameStore(s => s.player.growthGoldMult);
  const goldEarned = Math.round(goldEarnedBase * goldRushMult * growthGoldMult * ghostGoldMultiplier(ghostSourceThisRun));
  // このランで得たゴールドを永続財布へ加算(マウント時1回。ベンチマークは加算しない)。
  const isBenchmarkRun = benchmarkResult !== null;
  // サブクエスト(research/SUBQUESTS.md 中10): 件数と付与済み額。プリミティブだけを購読する。
  const subquestCleared = useGameStore(s => s.subquests.filter(r => r.done).length);
  const subquestGold = useGameStore(s => s.subquestGoldEarned);
  const addGold = useGameStore(s => s.addGold);
  const goldBalance = useGameStore(s => s.goldBalance);
  // 死亡時: 失う装備を tier ぶんゴールド換金(各部位ごと。銃は装備外なので対象外)。
  const isDeathRun = !isBenchmarkRun && !won && !withdraw;
  const equipmentGold = isDeathRun
    ? (['body', 'arms', 'accessory'] as EquipSlot[]).reduce((sum, slot) => {
        const id = carriedLoadout[slot];
        const def = id ? equipmentById(id) : null;
        return sum + (def ? equipScrapGold(def) : 0);
      }, 0)
    : 0;
  const creditedRef = useRef(false);
  useEffect(() => {
    if (creditedRef.current || isBenchmarkRun) return;
    const total = goldEarned + equipmentGold;
    if (total <= 0) return;
    creditedRef.current = true;
    addGold(total);
  }, [isBenchmarkRun, goldEarned, equipmentGold, addGold]);

  // 熟練度(research/MASTERY.md v2 §5 / v2.1 A-4): この出撃で貯めた分を保存へ足すのはリザルトへ入る時の1回だけ
  // (creditedRef と同じ形)。勝ち・負け・撤退・EXの終わりとも、ここを通る。ベンチの時は呼ばない。
  // 表示(武器ごとの棒・上がった段階)はバッチBで getLastMasteryCommit() を読む。
  const masteryCommittedRef = useRef(false);
  const [masteryCommit, setMasteryCommit] = useState<MasteryCommitResult | null>(null);
  useEffect(() => {
    if (masteryCommittedRef.current || isBenchmarkRun) return;
    masteryCommittedRef.current = true;
    commitMasteryRun();
    setMasteryCommit(getLastMasteryCommit()); // 結果の読み口(2回目の確定は空を返すため、置いてある結果を読む)
  }, [isBenchmarkRun]);

  // 掘削記録(社長指示v0.25.2333): このランの到達を履歴へ1回だけ追記し、断面図に過去ランの竪坑を並べる。
  // **追記の前の履歴**を state に持つ(そうしないと「今回」が過去側にも重複して立つ)。
  // 表示専用の記録なので、ベンチは記録しない(自己最深/最高ランクの正本は wallMeta のまま=不変)。
  const runEnd: RunCore['end'] = won ? 'won' : withdraw ? 'withdraw' : 'death';
  const [runHistory, setRunHistory] = useState<RunCore[]>([]);
  const [runEndedAt, setRunEndedAt] = useState(0);
  const coreRef = useRef(false);
  useEffect(() => {
    if (coreRef.current || isBenchmarkRun) return;
    coreRef.current = true;
    const sid = getSelectedStageId();
    setRunHistory(getRunCores(sid));            // 追記前=過去だけ
    const now = Date.now();
    setRunEndedAt(now);
    pushRunCore(sid, { dist: Math.max(0, stats.maxDepthDist), rank: clampRank(stats.maxRankReached), at: now, end: runEnd });
  }, [isBenchmarkRun, stats.maxDepthDist, stats.maxRankReached, runEnd]);

  // 断面図の深度計に刺す「世界の目印」。**既存のPOIルールと同じ**=その方角の拠点を解放したものだけ
  // (画面端の方向矢印と出す条件を揃える)。到達していない深さにも刺さる=次に潜る理由になる。
  const baseSites = useGameStore(s => s.baseSites);
  const hiddenBoss = useGameStore(s => s.hiddenBoss);
  // §6.24 M48: hospital/armory/police は resetGame で1度だけ確定する位置(毎フレーム参照は変わらない
  // ので購読して良い=CLAUDE.mdの「毎フレーム変わるオブジェクトは購読しない」規律には抵触しない)。
  // 断面図は「このランに世界として存在したか」を示す(取得済みでも消さない=live矢印とは別の目的)。
  const hospitalPos = useGameStore(s => s.hospital);
  const armoryPos = useGameStore(s => s.armory);
  const policePos = useGameStore(s => s.police);
  const reachPois = useMemo(() => {
    const label: Record<string, string> = { boss: '深層変異体の巣', hospital: '廃病院', armory: '武器庫', police: '警察署', cave: '洞窟', shrine: '武将の祠' };
    return getRunPois(hiddenBoss, [
      { kind: 'hospital', pos: hospitalPos },
      { kind: 'armory', pos: armoryPos },
      { kind: 'police', pos: policePos },
      // 武将の祠は結果画面の到達の断面にも出さない(社長指示2026-11-05「武将の祠はマークに出さない」)。
    ])
      .filter(p => isPoiRevealed(p, baseSites))
      // 祠は3つあるので部位で呼び分ける(どの深さに何があったか読めるように・名前は一覧の key も兼ねる=監査#6)。
      .map(p => ({ dist: Math.hypot(p.x, p.y), label: SHRINE_LABEL_BY_ID[p.id] ?? label[p.kind] ?? p.kind, kind: p.kind }));
  }, [hiddenBoss, hospitalPos, armoryPos, policePos, baseSites]);

  // ハイスコア更新(ベンチ以外。死亡/クリア問わずスコアを記録)。更新できたら HIGH SCORE 表示。
  const [isHighScore, setIsHighScore] = useState(false);
  const hsRef = useRef(false);
  useEffect(() => {
    if (hsRef.current || isBenchmarkRun) return;
    hsRef.current = true;
    if (submitStageHighScore(getSelectedStageId(), totalScore)) setIsHighScore(true);
  }, [isBenchmarkRun, totalScore]);

  // PACING_PUZZLE.md §6.17 M40 / STORY_UI_SPEC.md 5章・7章: 任務報告+回収資料(勝利クリア時のみ)。
  // ステージIDの解決はハイスコア送信と同じ getSelectedStageId()(localStorage・store外の既存正本)。
  // 死亡/撤退/ベンチでは won=false なので mission は undefined のまま=任務報告欄は出ない。
  const stageId = won ? getSelectedStageId() : '';
  // PACING_PUZZLE.md §6.19 M42: clearReport/資料解放は選択したミッションのデータだけを参照する。
  // 洋館［SUB］再訪(selectedMission='revisit')は REVISIT_MISSION を参照=MAINの報告/資料と混同しない。
  const stage = stageId ? getStage(stageId) : undefined;
  // `?masterydbg=1` の時だけ MASTERY 区画の下に出す(出撃の時間・ステージ)。負けでもステージは選んだ物を出す。
  const masteryDebugRun = { seconds: stats.timeAlive, stage: [getSelectedStageId(), getStage(getSelectedStageId())?.locationTitle].filter(Boolean).join(' ') };
  const missionKind = won ? getSelectedMission() : 'main';
  const mission = missionKind === 'revisit' ? REVISIT_MISSION : stage?.main;
  // 統合正本9.4 / 指示書7.3: suppressDebrief=任務報告欄そのものを出さない(debriefフォールバックも抑止)。
  // ステージ1の1周目(STAGE1_FIRST_LOOP.md §7.6 G / §7.7 B7): 任務報告欄に1周目専用の文言(campaign の clearReport/debrief は書き換えない)。
  // 購読はこの出撃が1周目か(boolean)だけ=リザルト表示中に変わらない。
  const firstLoopWon = useGameStore(s => s.stage1Loop !== null) && won;
  const clearReportLines = firstLoopWon
    ? LOOP1_REPORT_LINES
    : mission?.suppressDebrief
    ? []
    : ((mission?.clearReport?.length ? mission.clearReport : mission?.debrief) ?? []);
  const [unlockedRecordIds, setUnlockedRecordIds] = useState<string[]>([]);
  const [openRecordId, setOpenRecordId] = useState<string | null>(null);
  const [archiveListOpen, setArchiveListOpen] = useState(false);
  const archiveUnlockedRef = useRef(false);
  useEffect(() => {
    // クリア確定時に1回だけ呼ぶ(冪等な関数だが、呼び出し自体もrefガードで重複させない)。
    if (archiveUnlockedRef.current || !won || !stageId) return;
    archiveUnlockedRef.current = true;
    // 秘密再訪は資料解放なし(統合正本9.4「軍の任務記録・資料室へ投薬結果を追加しない」)。
    // ステージ1の1周目の勝利は M1 のクリア(城ボス撃破)ではない=M1の資料は2周目のクリアで解放する。
    const recordIds = (missionKind === 'revisit' || firstLoopWon ? [] : mission?.unlockedRecordIds) ?? [];
    if (recordIds.length) setUnlockedRecordIds(unlockRecordsForStage(stageId, recordIds));
  }, [won, stageId, mission, missionKind, firstLoopWon]);
  const unlockedRecords = unlockedRecordIds
    .map(id => getArchiveRecord(id))
    .filter((r): r is ArchiveRecord => !!r);
  const openRecord = openRecordId ? getArchiveRecord(openRecordId) : null;
  const handleOpenRecord = (id: string) => {
    playSfx('ui-select');
    markRecordRead(id);
    setOpenRecordId(id);
  };
  // §5「閉じるとリザルト画面へ戻る」: 一覧/本文どちらの閉じるも、回収資料フロー全体を閉じてリザルトへ戻す。
  const closeArchive = () => {
    playSfx('ui-select');
    setOpenRecordId(null);
    setArchiveListOpen(false);
  };

  const remainingStraps = Math.max(0, Math.floor(heldStraps)); // 実際に持っている数(集計の差ではない・社長報告2026-11-11)
  // PACING_PUZZLE.md §5.17 M14: 到達譜(掛け合わせ見出し+深度メーター+惜しさ)。
  const wallHighestRank = clampRank(stats.maxRankReached);
  // ステージ2(研究所)の深さの表示: 区域名は全部「未確認汚染エリア」、次の深さは「解析不可」(社長指示2026-10-20)。
  const labZoneName = isLab ? LAB_RESULT_ZONE_NAME : null;
  const zoneNameAt = (i: number): string => labZoneName ?? AREA_ZONE_NAMES[i] ?? AREA_ZONE_NAMES[0];
  const wallHeadline = labZoneName
    ? wallAchievementHeadline(stats.maxAreaReached, wallHighestRank).replace(AREA_ZONE_NAMES[stats.maxAreaReached] ?? '', labZoneName)
    : wallAchievementHeadline(stats.maxAreaReached, wallHighestRank);
  const wallSelfBestUpdated = stats.maxDepthDist > 0 && stats.maxDepthDist >= wallMeta.selfDeepestDist;
  const wallMetersToNext = metersToNextWall(stats.maxDepthDist);
  const wallMeterPct = (d: number) => Math.max(0, Math.min(100, (d / WALL_METER_SCALE_MAX) * 100));
  // 社長指示(v0.25.2385): **ステージ7のリザルトでは「深さのレビュー」と「罪の達成」を出さない。**
  // stage-7 は物語の最終戦(グレン)で、深さを掘る回でも大罪の段を上げる回でもない。
  // 「到達譜(深さ5区域×七つの大罪)」も「深度メーター(到達ランク/最深区域/自己最深)」も、
  // その回にやっていないことの成績表になってしまうため、まとめて隠す。
  // ※対象は stage-7 のみ(社長指示どおり)。EXステージ(stage-ex1)は指示が無いので現状維持。
  const hideDepthReview = getSelectedStageId() === 'stage-7';
  // PACING_PUZZLE.md §5.17-追補/§5.19 M18: 昇格度(惜しさ)。死亡時のみ・スナップショットがある時だけ。
  // ★未決事項(PACING_PUZZLE.md参照): 「総合が低い時はランク行を出さない」の閾値が未定義のため、
  // 現状は閾値を設けず常に表示する(暫定)。
  const promotion = (isDeathRun && lastKomaAssessmentInput) ? promotionScore(lastKomaAssessmentInput) : null;
  const statsItems = [
    { label: '生存時間', value: formatTime(stats.timeAlive) },
    { label: '撃破', value: stats.enemiesKilled },
    { label: '与ダメ', value: Math.ceil(stats.damageDealt) },
    { label: 'Lv', value: stats.maxLevel },
    { label: '最大コンボ', value: stats.maxCombo },
    { label: 'トレジャー', value: stats.treasuresCollected },
    // PACING_REDESIGN.mdバッチ2(計測): ラン中の最深到達エリア。挙動には影響しない表示のみ。
    { label: '最深到達', value: zoneNameAt(stats.maxAreaReached) },
    { label: 'スクラップ残', value: remainingStraps },
    { label: 'ゴールド', value: goldEarned },
    ...(isBenchmarkRun ? [] : [{ label: '所持ゴールド', value: goldBalance }]),
  ];
  const scoreItems = [
    { label: 'ダメージスコア', value: damageScore },
    { label: 'KILLスコア', value: finisherScore },
    { label: 'コンボスコア', value: comboScore },
    { label: 'トレジャー', value: treasureScore },
    ...(eliteBossScore > 0 ? [{ label: '強敵撃破', value: eliteBossScore }] : []),
    { label: 'スクラップスコア', value: scrapScore },
    ...(survivalScore > 0 ? [{ label: '被ダメージスコア', value: survivalScore }] : []),
    // 研究所クリア時のみ「残り時間」ボーナスを表示(早いほど高い)。
    ...(speedBonus > 0 ? [{ label: '残り時間', value: speedBonus }] : []),
    ...(clearBonus > 0 ? [{ label: 'クリアボーナス', value: clearBonus }] : [])
  ];
  // PACING_PUZZLE.md §5.19 M18②: 「一番効いた項目」= scoreItems の argmax(同点は先勝ち)。
  const topScoreItemResult = topScoreItem(scoreItems);
  // §5.19 M18③: RESULTグリッドの要点4つ / 詳細▾へ回す残り。
  const resultCoreItems = [
    { label: '生存時間', value: formatTime(stats.timeAlive) },
    { label: '撃破', value: stats.enemiesKilled },
    { label: 'Lv', value: stats.maxLevel },
    { label: '最大コンボ', value: stats.maxCombo },
  ];
  const resultDetailItems = [
    { label: '与ダメ', value: Math.ceil(stats.damageDealt) },
    { label: 'トレジャー', value: stats.treasuresCollected },
    { label: 'スクラップ残', value: remainingStraps },
  ];
  const showLostEquipmentBox = isDeathRun && hadEquipment;
  const isBenchmark = benchmarkResult !== null;
  const safeBenchmarkStage = benchmarkResult?.stages.filter(stage => stage.grade === 'PASS').at(-1);
  const stoppedBenchmarkStage = benchmarkResult?.stages.find(stage => stage.grade !== 'PASS');
  const benchmarkShareText = useMemo(
    () => benchmarkResult ? formatBenchmarkShareText(benchmarkResult) : '',
    [benchmarkResult]
  );

  // v0.25.2374(実機テストチャットの指摘③): `?komalog=1` の時だけ、ランク較正の要約を**画面に出す**。
  // この機能の狙いは「実機で社長が普通に遊んだ1ラン」を測ることなのに、取り出し口が
  // `console.log` と `window.__KOMA_LOG__` の2つしか無く、**スマホには開発者コンソールが無い**ため
  // 実機で読めなかった(=存在しないのと同じだった)。リザルトは死亡/クリア/帰還の3経路すべてが通る唯一の画面。
  const komaText = useMemo(
    () => isKomaLogEnabled() ? JSON.stringify(komaLogSummary()) : '',
    []
  );
  // 指摘②: コンソール出力が「死亡」と「ボットのクリア」の2箇所しか無く、
  // **人間のクリア/帰還では1行も出ていなかった**。ここで3経路すべてを拾う(二重出力は once ガードで防ぐ)。
  useEffect(() => { logKomaSummary(); }, []);

  const handleCopyKoma = async () => {
    if (!komaText) return;
    try {
      await copyText(komaText);
      setKomaCopyState('copied');
      window.setTimeout(() => setKomaCopyState('idle'), 1600);
    } catch {
      setKomaCopyState('failed');
      window.setTimeout(() => setKomaCopyState('idle'), 2200);
    }
  };

  // BOT_AND_GHOST.md §2.13/§2.16 B: 撃破年表(撃破順のアイコン帯+1件ずつのカード)。
  // 撃破が無いラン(timeline空)はセクションごと出さない=従来のリザルトのまま。
  // 文言・並び・見た目は叩き台(実機で社長調整前提)。新規演出(強glow等)は使わない=負荷1/10。
  const ghostTimelineSection = timeline.length > 0 ? (
    <div className="mb-3 rounded-none bg-purple-400/5 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] uppercase tracking-widest text-white/45">討伐年表</span>
      </div>
      <BossClearStrip cards={timeline} />
      <div className="mt-1 space-y-2">
        {timeline.map(card => (
          <BossClearCardRow
            key={card.slotKey}
            card={card}
            checked={adoptedSlots.has(card.slotKey)}
            onToggle={toggleAdopt}
            checkLabel="反映"
          />
        ))}
      </div>
      {adoptedSlots.size === 0 && (
        <p className="mt-2 text-[10px] text-white/45">すべて外すと、今回のプレイは守護霊に反映されない。</p>
      )}
    </div>
  ) : null;

  // §2.17(GHOST-DUO-RECORDS): 同行枠の年表(守護霊同行ランの撃破)。**採用チェック無し**(写し不可)・
  // 評価数値無し(計測しない)。撃破タイム+同行者(名前+クラス絵)+ベスト更新表示のみ。
  // 撃破が無い同行ラン(duoTimeline空)はセクションごと出さない。文言・見た目は叩き台。
  const duoTimelineSection = duoTimeline.length > 0 ? (
    <div className="mb-3 rounded-none bg-sky-400/5 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] uppercase tracking-widest text-white/45">討伐年表（同行）</span>
        <span className="text-[10px] text-white/40">守護霊と共闘した撃破の記録</span>
      </div>
      <BossClearStrip cards={duoTimeline} />
      <div className="mt-1 space-y-2">
        {duoTimeline.map(card => (
          <BossClearCardRow key={`${card.slotKey}:${card.at}`} card={card} duo />
        ))}
      </div>
    </div>
  ) : null;

  // §2.15/§2.16 B: 同行守護霊のフルカード(持ち主名+ビルド+ステータス)。年表とは独立で、
  // 守護霊が召喚されたランなら撃破の有無に関わらず出す。固定AI/オンライン霊に1ラン1回のいいねを付ける。
  const ghostAllySection = ghostAlly ? (
    <div className="mb-3">
      <GhostAllyCard
        ally={ghostAlly}
        sourceLabel={ghostFeedbackTargetThisRun?.kind === 'fixed' ? '先人AI' : ghostFeedbackTargetThisRun?.kind === 'remote' ? 'オンライン' : undefined}
      />
      {ghostFeedbackTargetThisRun && (
        <button
          type="button"
          disabled={ghostLiked}
          onClick={() => { playSfx('ui-select'); setGhostLiked(true); }}
          className={`mt-2 w-full rounded-none px-3 py-2 text-[12px] font-semibold ${
            ghostLiked ? 'bg-pink-400/20 text-pink-100' : 'bg-white/5 text-white/70 active:bg-pink-400/15'
          }`}
        >
          {ghostLiked ? '♥ いいね済み' : '♡ この守護霊にいいね'}
        </button>
      )}
    </div>
  ) : null;

  const handleCopyBenchmark = async () => {
    if (!benchmarkShareText) return;
    try {
      await copyText(benchmarkShareText);
      setBenchmarkCopyState('copied');
      window.setTimeout(() => setBenchmarkCopyState('idle'), 1600);
    } catch {
      setBenchmarkCopyState('failed');
      window.setTimeout(() => setBenchmarkCopyState('idle'), 2200);
    }
  };

  // 結果の名(縦持ち=左の列の頭/横長=2列の上の通しの行。同じ物を2か所に置き、片方だけ見せる)。
  const resultTitleText = isBenchmark ? 'ベンチ結果' : won ? '任務達成' : withdraw ? '帰還' : '任務失敗';
  const resultTitle = (extra: string) => (
    <h2 className={`type-world text-2xl font-normal tracking-tight gt-emboss ${won || withdraw ? 'text-amber-300' : 'text-white'}${extra}`}>
      {resultTitleText}
    </h2>
  );
  // 到達譜(と見出し「〜に到達」)を出す回か。
  const reachShown = !resultClassicMode && !isBenchmark && !hideDepthReview;
  // 1ページ目(守護霊)の見出しの上に置く結末の1行。2ページ目の見出し(結果の名)と「〜に到達」の区域名・到達譜の「今回 ◯m」を縮めただけ(新しい言い回しは作らない)。
  // 到達譜を出さない回は、達成なら副題の場所名、それ以外は結果の名だけ。
  const resultOutcomeLine = [
    resultTitleText,
    reachShown ? (labZoneName ?? AREA_ZONE_NAMES[stats.maxAreaReached]) : (won && stage ? stage.locationTitle : null),
    reachShown ? `${Math.round(stats.maxDepthDist)}m` : null,
  ].filter(Boolean).join('　');
  // 2ページ目の「戻る」の脇に出す、1ページ目で選んだ結果(1語)。チェックが全部外れた「反映させる」は反映されないので「反映しない」。
  const traitChoiceWord = traitOptOut || adoptedSlots.size === 0 ? '反映しない' : `反映する（${adoptedSlots.size}体）`;

  return (
    <div
      // ★社長報告2026-08-26「リザルト画面がボタンのところが切れちゃってる。ギリギリ押せるって感じ」:
      // 旧: 外枠が min-h-screen(=100vh)。モバイルのブラウザUI(URLバー等)ぶん実表示より縦長になり、
      // 中央寄せの結果パネル下端(=ボタン)が画面外へはみ出していた。動的ビューポート(100dvh)へ。
      data-nav-screen="result" // メニュー操作の層(research/MENU_NAV.md)。回収資料/小烏丸の窓は data-nav-modal で手前に重なる
      // 2ページあるランは上詰め(1ページ目と2ページ目のパネルの上端を同じ位置に=切り替えで器が上下に跳ばない)。
      className={`screen-in min-h-[calc(100dvh/var(--hud-s,1))] w-full flex justify-center px-3 ${hasDecidePage ? 'items-start py-3' : 'items-center'}`}
      style={{ background: 'rgba(11, 11, 18, 0.85)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' }}
    >
      {/* 続き下矢印+縁バウンス殺し(UI監査2026-08-29でNoBounceScrollerを展開。リザルトは最長画面) */}
      {resultMounted && (
      <NoBounceScroller nav={{ 'data-nav-scroll': '' }} className={`relative glass-panel command-panel max-h-[calc(100dvh/var(--hud-s,1)-24px)]${hasDecidePage ? ' portrait:min-h-[calc(100dvh/var(--hud-s,1)-24px)]' : ''} w-full max-w-lg landscape:max-w-[880px] overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y no-scrollbar rounded-none pb-[env(safe-area-inset-bottom)]${resultPage === 'result' ? '' : ' hidden'}${pageAnimClass('result')}`}>
        {/* 守護霊のページへ戻る(選び直し)。守護霊のページがあるランだけ。B/Esc もこれ。 */}
        {hasDecidePage && (
          <button
            type="button"
            data-nav-back
            onClick={() => goResultPage('ghost')}
            className="absolute left-0 top-0 z-10 flex min-h-[44px] min-w-[44px] items-center gap-1.5 pl-3.5 pr-3 text-[13px] tracking-wide text-white/75 active:text-white"
          >
            {/* 山括弧は記号文字ではなく枠線で描く(左上の2辺を45度回す) */}
            <span aria-hidden="true" className="block h-[7px] w-[7px] -rotate-45 border-l-[1.5px] border-t-[1.5px] border-current" />
            <span>戻る</span>
            {traitDecided && <span className="ml-1 text-[10px] tracking-normal text-white/45">{traitChoiceWord}</span>}
          </button>
        )}
        {/* PC の横長(research/PC_SUPPORT.md): 1列のままだと 720px の高さで「獲得/所持」の行が下のボタンに隠れていた。
            横長の時だけ: 見出し(結果の名+「〜に到達」)を通しの行に置き、その下を2列に組む=左=到達譜/右=戦績・スコア・詳細・お金・ボタン。
            右のボタンは左の列の下端に揃える(列を同じ高さに伸ばし、ボタンを列の底へ)。縦持ちはこの包みが素通し(今どおりの1列)。 */}
        <div className="landscape:grid landscape:grid-cols-2">
        <div className="hidden landscape:block landscape:col-span-2 px-4 pt-5 pb-4 text-center">
          {resultTitle('')}
          {reachShown && <div className="mt-2.5"><ResultReachHeadline dist={stats.maxDepthDist} rank={wallHighestRank} zoneIdx={stats.maxAreaReached} zoneNameOverride={labZoneName ?? undefined} /></div>}
        </div>
        <div className={`px-4 ${hasDecidePage ? 'pt-11' : 'pt-5'} pb-2 text-center landscape:pt-0 landscape:pb-4`}>
          {resultTitle(' landscape:hidden')}
          {/* PACING_PUZZLE.md §6.19 M42 / STORY_UI_SPEC.md追補1-6: 「任務クリア」の直下に日時/場所名/
              ミッション名を表示(追補1-6の表示順どおり)。勝利時・ステージ情報が引けた時だけ。 */}
          {won && stage && mission && (
            <p className="mt-1 text-[12px] text-purple-200/70 tracking-wide">
              {stageDateLabel(stage)}{'　'}{stage.locationTitle}{'　'}{mission.title}
            </p>
          )}
          {/* 任務報告=日時/場所ヘッダー直下・「〜に到達」の上へ移設(社長指示v0.25.1945・赤ライン位置)。勝利クリア時のみ。text-leftで中央寄せ打ち消し。 */}
          {won && clearReportLines.length > 0 && (
            <div className="mt-3 mb-1 rounded-none bg-amber-400/5 px-3 py-2.5 text-left">
              <div className="mb-1.5 text-[10px] uppercase tracking-widest text-amber-200/70">任務報告</div>
              <div className="space-y-1 text-[12px] leading-relaxed text-white/85">
                {clearReportLines.map((line, i) => <p key={i}>{line}</p>)}
              </div>
              {unlockedRecords.length > 0 && (
                <button
                  type="button"
                  onClick={() => { playSfx('ui-select'); setArchiveListOpen(true); }}
                  className="mt-2.5 w-full rounded-none bg-amber-400/10 px-3 py-2 text-[11px] font-semibold text-amber-100"
                >
                  回収資料を見る（{unlockedRecords.length}）
                </button>
              )}
            </div>
          )}
          {/* 勝利時の「森を生き延びた」は撤去(社長指示v0.25.1671)。ベンチ/撤退の文言のみ残す。 */}
          {(isBenchmark || withdraw) && (
            <p className="text-[13px] text-white/60 mt-1">
              {isBenchmark ? '段階式の描画負荷テストが完了しました' : '装備を持って撤収した'}
            </p>
          )}
          {resultClassicMode ? (
            <>
              {!isBenchmark && !hideDepthReview && (
                <div className="mt-2">
                  <p className="type-world text-[15px] font-semibold tracking-wide">
                    <span className="text-white/95">{wallHeadline}</span>
                  </p>
                  <div className="mx-auto mt-0.5 h-[2px] w-24 rounded-full" style={{ background: 'linear-gradient(90deg, transparent, #ffd700, transparent)' }} />
                  <p className="mt-1 text-[10px] text-white/50">
                    {zoneNameAt(stats.maxAreaReached)} × {rankLabel(wallHighestRank)}
                  </p>
                </div>
              )}
              {!isBenchmark && !won && !withdraw && deathCause && <KillerLine deathCause={deathCause} />}
              {/* PACING_PUZZLE.md §5.17 M14: 惜しさ(死亡時のみ・燃料)。数字だけ1回明滅・派手にしない。 */}
              {/* 「◯◯まであと1昇格」は同語反復(R7以外なら常に真)なので撤去(社長指示v0.25.2342)。距離だけ残す。 */}
              {!isBenchmark && !hideDepthReview && !won && !withdraw && labZoneName && (
                <p className="mt-1 text-[11px] text-white/60">次の深さ 解析不可</p>
              )}
              {!isBenchmark && !hideDepthReview && !won && !withdraw && !labZoneName && wallMetersToNext !== null && (
                <p className="mt-1 text-[11px] text-white/60">
                  次の壁 {AREA_ZONE_NAMES[stats.maxAreaReached + 1]} まで あと約<span className="font-semibold text-white/90" style={{ animation: 'wall-tantalize-flicker 1.6s ease-out 1' }}>{wallMetersToNext}</span>m
                </p>
              )}
              {!isBenchmark && namedFoeResult && (
                <p className="mt-1 text-[12px] font-semibold text-amber-300">
                  宿敵 {namedFoeResult.name}：{namedFoeResult.defeated ? '討伐' : '取り逃がし'}
                </p>
              )}
            </>
          ) : (
            <>
              {/* 到達譜(v0.25.2332 社長指示で全面刷新): 上から下へ掘り下げる2本の縦坑。
                  左=深さ(5区域)・右=七つの大罪(7段を常に全部並べる)。自己最高を金の⚑で残し、
                  最後に「次の一手」を1行だけ出す=次がやりたくなる理由をここに集約する。
                  昇格度(診断寄りの数字)は前面から外して「詳細▾」へ移した。 */}
              {reachShown && (
                <ResultReach
                  splitHeadline
                  dist={stats.maxDepthDist}
                  rank={wallHighestRank}
                  bestRank={wallMeta.selfHighestRank}
                  zoneIdx={stats.maxAreaReached}
                  end={runEnd}
                  at={runEndedAt}
                  history={runHistory}
                  pois={reachPois}
                  namedFoe={namedFoeResult}
                  zoneNameOverride={labZoneName ?? undefined}
                  nextDepthUnknown={!!labZoneName}
                />
              )}
              {!isBenchmark && !won && !withdraw && deathCause && <KillerLine deathCause={deathCause} />}
            </>
          )}
        </div>
        <div className="px-4 pb-4 landscape:flex landscape:flex-col landscape:pb-3">
          {benchmarkResult && (
            <div className={`mb-3 rounded-none border px-3 py-2 ${
              benchmarkResult.grade === 'PASS'
                ? 'bg-emerald-950/50 border-emerald-300/35'
                : benchmarkResult.grade === 'CAUTION'
                  ? 'bg-amber-950/50 border-amber-300/35'
                  : 'bg-rose-950/50 border-rose-300/35'
            }`}>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[10px] uppercase tracking-widest text-white/50">BENCHMARK</div>
                  <div className="text-2xl font-bold text-white">{benchmarkResult.grade === 'PASS' ? 'SAFE' : 'FAIL'}</div>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-right text-[11px] text-white/70 tabular-nums">
                  <span>avg</span><span className="text-white">{benchmarkResult.avgFps.toFixed(1)}</span>
                  <span>min</span><span className="text-white">{benchmarkResult.minFps}</span>
                  <span>slow</span><span className="text-white">{(benchmarkResult.drops * 100).toFixed(0)}%</span>
                  <span>enemy/fx</span><span className="text-white">{benchmarkResult.maxEnemies}/{benchmarkResult.maxFx}</span>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 rounded-none bg-black/20 px-2 py-2 text-[10px] text-white/65 tabular-nums">
                <div className="min-w-0">
                  <span className="block text-white/40">safe</span>
                  <span className="block truncate text-emerald-100/80">{safeBenchmarkStage?.safeStress ?? 'not found'}</span>
                </div>
                <div className="min-w-0 text-right">
                  <span className="block text-white/40">stop</span>
                  <span className="block truncate text-rose-100/80">{stoppedBenchmarkStage ? `${stoppedBenchmarkStage.label} ${stoppedBenchmarkStage.grade}` : 'max passed'}</span>
                </div>
              </div>
              {/* 基準段(canary)= 系統の切れ目ごとに測る固定負荷。ここが下がっていたら
                  「端末が熱で遅くなった」ので、後半の段の絶対値は前半と比べられない(v0.25.2690)。 */}
              <div className="mt-2 rounded-none bg-black/20 px-2 py-2 text-[10px] text-white/65 tabular-nums">
                <div className="grid grid-cols-[44px_1fr] gap-2">
                  <span className="text-white/40">canary</span>
                  <span className="truncate text-sky-100/80">
                    {benchmarkResult.canaryFps.length
                      ? `${benchmarkResult.canaryFps.map(v => v.toFixed(0)).join('→')} (drift ${benchmarkResult.driftMs >= 0 ? '+' : ''}${benchmarkResult.driftMs.toFixed(1)}ms)`
                      : 'off'}
                  </span>
                </div>
                {benchmarkResult.repeatStage && (
                  <div className="mt-0.5 grid grid-cols-[44px_1fr] gap-2">
                    <span className="text-white/40">repeat</span>
                    <span className="truncate text-sky-100/80">
                      {benchmarkResult.repeatStage.label} {benchmarkResult.stages.find(s => s.id === benchmarkResult.repeatStage?.id)?.avgFps.toFixed(1) ?? '-'}
                      {' → '}{benchmarkResult.repeatStage.avgFps.toFixed(1)}
                    </span>
                  </div>
                )}
              </div>
              <div className="mt-2 rounded-none bg-black/20 px-2 py-2 text-[10px] text-white/65 tabular-nums">
                <div className="grid grid-cols-[44px_1fr] gap-2">
                  <span className="text-white/40">device</span>
                  <span className="truncate text-purple-100/80">{benchmarkResult.diagnostics.verdict}</span>
                </div>
                <div className="mt-0.5 grid grid-cols-2 gap-2 text-white/55">
                  <span className="truncate">
                    NET avg {benchmarkResult.diagnostics.netRttAvg.toFixed(0)}ms max {benchmarkResult.diagnostics.netRttMax.toFixed(0)}ms n{benchmarkResult.diagnostics.netSamples}
                    {benchmarkResult.diagnostics.netFailures > 0 ? ` fail${benchmarkResult.diagnostics.netFailures}` : ''}
                  </span>
                  <span className="truncate text-right">
                    MAIN avg {benchmarkResult.diagnostics.mainDelayAvg.toFixed(0)}ms max {benchmarkResult.diagnostics.mainDelayMax.toFixed(0)}ms n{benchmarkResult.diagnostics.mainSamples}
                  </span>
                </div>
              </div>
              <div className="mt-2 rounded-none bg-black/20 px-2 py-2 text-[10px] text-white/65 tabular-nums">
                <div className="grid grid-cols-[44px_1fr] gap-2">
                  <span className="text-white/40">weak</span>
                  <span className="truncate text-rose-100/80">{benchmarkResult.bottleneck}</span>
                </div>
                <div className="mt-1 grid grid-cols-1 gap-0.5">
                  {benchmarkResult.categorySummary.map(line => (
                    <span key={line} className="truncate text-white/55">{line}</span>
                  ))}
                </div>
              </div>
              <div className="mt-2 space-y-1 rounded-none bg-black/20 px-2 py-2">
                {benchmarkResult.stages.map(stage => (
                  <div key={stage.id} className="grid grid-cols-[44px_1fr_42px] items-start gap-2 text-[10px] text-white/65 tabular-nums">
                    <span className="text-white/80">{stage.id}</span>
                    <span className="min-w-0">
                      <span className="block truncate">{stage.category} {stage.label} avg {stage.avgFps.toFixed(1)} min {stage.minFps} drops {stage.drops} n{stage.sampleCount}</span>
                      <span className="block truncate text-white/45">start {stage.stress}</span>
                      <span className={stage.adjusted ? 'block truncate text-amber-100/80' : 'block truncate text-emerald-100/70'}>
                        40+ {stage.safeStress}
                      </span>
                    </span>
                    <span className={
                      stage.grade === 'PASS'
                        ? 'text-emerald-200'
                        : stage.grade === 'CAUTION'
                          ? 'text-amber-200'
                          : 'text-rose-200'
                    }>
                      {stage.grade}
                    </span>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={handleCopyBenchmark}
                className="mt-2 w-full rounded-none bg-purple-400/10 px-3 py-2 text-[11px] font-semibold text-white/85"
              >
                {benchmarkCopyState === 'copied'
                  ? 'コピーしました'
                  : benchmarkCopyState === 'failed'
                    ? 'コピー失敗'
                    : 'ベンチ結果をコピー'}
              </button>
            </div>
          )}
          {komaText && (
            <div className="mb-3 rounded-none border border-sky-400/30 bg-sky-400/5 px-3 py-2">
              <div className="text-[10px] uppercase tracking-widest text-sky-200/70">RANK CALIBRATION</div>
              <div className="mt-1 break-all text-[10px] leading-relaxed text-white/75 tabular-nums">{komaText}</div>
              <button
                type="button"
                onClick={handleCopyKoma}
                className="mt-2 w-full rounded-none bg-sky-400/10 px-3 py-2 text-[11px] font-semibold text-white/85"
              >
                {komaCopyState === 'copied'
                  ? 'コピーしました'
                  : komaCopyState === 'failed'
                    ? 'コピー失敗'
                    : '較正データをコピー'}
              </button>
            </div>
          )}
          {resultClassicMode ? (
            <>
              <div className="grid grid-cols-2 gap-2 mb-3">
                <div className="rounded-none bg-purple-400/5 px-3 py-2">
                  <div className="mb-1.5 text-[10px] uppercase tracking-widest text-white/45">RESULT</div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                    {statsItems.map(item => (
                      <div key={item.label} className="min-w-0">
                        <div className="text-[9px] tracking-wide text-white/45 truncate">{item.label}</div>
                        <div className="text-[15px] font-semibold text-white tabular-nums truncate">{item.value}</div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-none bg-black/25 px-3 py-2">
                  <div className="mb-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] uppercase tracking-widest text-white/45">SCORE</span>
                      {isHighScore && (
                        <span className="text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-full bg-amber-400/25 text-amber-100 animate-pulse">
                          HIGH SCORE
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 text-2xl font-bold text-amber-200 tabular-nums leading-tight">{totalScore}</div>
                    {/* 育成のスコア補正(社長裁定2026-08-20)。黙って下げない=補正が効いている時だけ明記。 */}
                    {growthScoreMult < 1 && (
                      <div className="mt-0.5 text-[10px] text-white/50 tabular-nums">強化補正 ×{growthScoreMult.toFixed(2)}</div>
                    )}
                    {/* ステージ難度のスコア補正(高難度ほど稼げる)。効いている時だけ明記。 */}
                    {stageScoreMult > 1 && (
                      <div className="mt-0.5 text-[10px] text-emerald-200/70 tabular-nums">ステージ補正 ×{stageScoreMult.toFixed(1)}</div>
                    )}
                  </div>
                  <div className="space-y-1 text-[11px] text-white/65 tabular-nums">
                    {scoreItems.map(item => (
                      <div key={item.label} className="flex items-center justify-between gap-2">
                        <span>{item.label}</span>
                        <span className="text-right text-white/80">{item.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <MasteryResult commit={masteryCommit} debugRun={masteryDebugRun} />
              {!hasDecidePage && ghostTimelineSection}
              {duoTimelineSection}
              {ghostAllySection}
              {/* PACING_PUZZLE.md §5.17 M14: 到達譜=縦の深度メーター(壁4本の目盛り+今回バー+自己最深旗)。 */}
              {/* stage-7 は深さも大罪も動かない回なので丸ごと隠す(社長指示v0.25.2385・上の hideDepthReview 参照)。 */}
              {!isBenchmark && !hideDepthReview && (
                <div className="mb-3 rounded-none bg-black/25 px-3 py-2.5 flex items-center gap-3">
                  <div className="relative shrink-0" style={{ width: 14, height: 96 }}>
                    <div className="absolute inset-x-0 bottom-0 top-0 rounded-full bg-white/10" />
                    <div
                      className="absolute inset-x-0 bottom-0 rounded-full bg-gradient-to-t from-sky-300/70 to-amber-200/80"
                      style={{ height: `${wallMeterPct(stats.maxDepthDist)}%` }}
                    />
                    {AREA_THRESHOLDS.map(t => (
                      <div key={t} className="absolute inset-x-[-3px] h-px bg-white/40" style={{ bottom: `${wallMeterPct(t)}%` }} />
                    ))}
                    {wallMeta.selfDeepestDist > 0 && (
                      <div
                        className="absolute inset-x-[-5px] h-[2px] bg-amber-300"
                        style={{ bottom: `${wallMeterPct(wallMeta.selfDeepestDist)}%` }}
                        title="自己最深"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 text-[11px] text-white/70 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-white/50">到達ランク</span>
                      <span className="font-semibold tabular-nums" style={{ color: '#ff6a55' }}>{rankLabel(wallHighestRank)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-white/50">最深区域</span>
                      <span className="font-semibold text-sky-200">{zoneNameAt(stats.maxAreaReached)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-white/50">自己最深</span>
                      <span className="font-semibold tabular-nums" style={{ color: '#ffd700' }}>
                        {Math.round(Math.max(stats.maxDepthDist, wallMeta.selfDeepestDist))}m
                        {wallSelfBestUpdated && <span className="ml-1">⚑更新</span>}
                      </span>
                    </div>
                  </div>
                </div>
              )}
              {directorEnabled && !isBenchmark && <DirectorResult />}
            </>
          ) : (
            <>
              {/* PACING_PUZZLE.md §5.19 M18③: RESULTは要点4つ。総合スコアを主役に、内訳は詳細▾へ。 */}
              <div className="grid grid-cols-2 gap-2 mb-2">
                <div className="rounded-none bg-purple-400/5 px-3 py-2">
                  <div className="mb-1.5 text-[10px] uppercase tracking-widest text-white/45">RESULT</div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                    {resultCoreItems.map(item => (
                      <div key={item.label} className="min-w-0">
                        <div className="text-[9px] tracking-wide text-white/45 truncate">{item.label}</div>
                        <div className="text-[15px] font-semibold text-white tabular-nums truncate">{item.value}</div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-none bg-black/25 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase tracking-widest text-white/45">SCORE</span>
                    {isHighScore && (
                      <span className="text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-full bg-amber-400/25 text-amber-100 animate-pulse">
                        HIGH SCORE
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 text-2xl font-bold text-amber-200 tabular-nums leading-tight">{totalScore}</div>
                  {growthScoreMult < 1 && (
                    <div className="mt-0.5 text-[10px] text-white/50 tabular-nums">強化補正 ×{growthScoreMult.toFixed(2)}</div>
                  )}
                  {stageScoreMult > 1 && (
                    <div className="mt-0.5 text-[10px] text-emerald-200/70 tabular-nums">ステージ補正 ×{stageScoreMult.toFixed(1)}</div>
                  )}
                  {topScoreItemResult && (
                    <div className="mt-0.5 text-[11px] text-white/60 truncate">
                      {topScoreItemResult.label} <span className="font-semibold text-white/85 tabular-nums">{topScoreItemResult.value}</span>
                    </div>
                  )}
                </div>
              </div>
              <MasteryResult commit={masteryCommit} debugRun={masteryDebugRun} />
              {!hasDecidePage && ghostTimelineSection}
              {duoTimelineSection}
              {ghostAllySection}
              {/* PACING_PUZZLE.md §5.19 M18②③: スコア内訳+残りの数字は「詳細▾」で開閉(既定は畳む)。 */}
              <button
                type="button"
                onClick={() => setScoreDetailOpen(v => !v)}
                className="mb-3 w-full flex items-center justify-between rounded-none bg-purple-400/5 px-3 py-1.5 text-[11px] text-white/60"
              >
                <span>詳細</span>
                <span>{scoreDetailOpen ? '▴' : '▾'}</span>
              </button>
              {scoreDetailOpen && (
                <div className="mb-3 rounded-none bg-black/20 px-3 py-2.5 space-y-2.5">
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                    {resultDetailItems.map(item => (
                      <div key={item.label} className="min-w-0">
                        <div className="text-[9px] tracking-wide text-white/45 truncate">{item.label}</div>
                        <div className="text-[13px] font-semibold text-white tabular-nums truncate">{item.value}</div>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1 border-t border-white/10 pt-2 text-[11px] text-white/65 tabular-nums">
                    {scoreItems.map(item => (
                      <div key={item.label} className="flex items-center justify-between gap-2">
                        <span>{item.label}</span>
                        <span className="text-right text-white/80">{item.value}</span>
                      </div>
                    ))}
                  </div>
                  {/* 昇格度(惜しさ)は診断寄りの数字なので前面から降ろした(v0.25.2332)。
                      死亡時のみ・スナップショットがある時だけ。 */}
                  {promotion && (
                    <div className="border-t border-white/10 pt-2 text-[11px] text-white/65">
                      <span className="text-white/45">昇格度</span>{' '}
                      <span className="font-semibold tabular-nums" style={{ color: '#ffd700' }}>{Math.round(promotion.total)}</span>
                      <span className="text-white/40"> 一番低かった項目</span>{' '}
                      <span className="font-semibold text-rose-200">
                        {PROMOTION_BOTTLENECK_LABEL[promotion.bottleneck]}({Math.round(promotion[promotion.bottleneck])})
                      </span>
                    </div>
                  )}
                </div>
              )}
              {/* PACING_PUZZLE.md §5.19 M18④: AIディレクターは既定で畳む(社長指示v0.25.1374を今回の承認で上書き)。 */}
              {directorEnabled && !isBenchmark && (
                <div className="mb-3">
                  <button
                    type="button"
                    onClick={() => setDirectorOpen(v => !v)}
                    className="w-full flex items-center justify-between rounded-none bg-purple-400/5 px-3 py-1.5 text-[11px] text-white/60"
                  >
                    <span>AIディレクター</span>
                    <span>{directorOpen ? '閉じる▴' : '開く▾'}</span>
                  </button>
                  {directorOpen && <div className="mt-2"><DirectorResult /></div>}
                </div>
              )}
              {/* PACING_PUZZLE.md §5.19 M18③: ゴールド/所持ゴールドは「お金の枠」へ移動。
                  死亡+装備ロストがある時は換金額と同居(下のロスト装備ボックス)。それ以外はここで単独表示。 */}
              {!isBenchmark && !showLostEquipmentBox && (
                <div className="mb-3 rounded-none bg-black/20 px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-white/60">
                  <span>獲得 <span className="font-semibold text-amber-200 tabular-nums">+{goldEarned}G</span></span>
                  <span>所持 <span className="font-semibold text-white tabular-nums">{goldBalance}G</span></span>
                </div>
              )}
              {/* サブクエスト(research/SUBQUESTS.md 中10): ラン中に達成した件数と報酬額。
                  ゴールドは**達成の瞬間に付与済み**なので、上の「獲得」とは別行にして二重加算しない。 */}
              {/* 格闘技の体得(research/BRAWLER.md §36-2): 孫悟空を倒して体得した技ごとに1行。 */}
              {!isBenchmark && brawlerArtsLearnedThisRun.map(name => (
                <div key={name} className="mb-3 rounded-none bg-black/20 px-3 py-2 text-[11px] font-semibold text-amber-200">
                  格闘技『{name}』を体得した
                </div>
              ))}
              {!isBenchmark && avatarsEarnedThisRun.map(name => (
                <div key={name} className="mb-3 rounded-none bg-black/20 px-3 py-2 text-[11px] font-semibold text-amber-200">
                  アバター『{name}』を手に入れた
                </div>
              ))}
              {!isBenchmark && subquestCleared > 0 && (
                <div className="mb-3 rounded-none bg-black/20 px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-white/60">
                  <span>サブクエスト達成 <span className="font-semibold text-white tabular-nums">{subquestCleared}件</span></span>
                  <span className="font-semibold text-amber-200 tabular-nums">+{subquestGold}G<span className="text-white/40 font-normal">(獲得済み)</span></span>
                </div>
              )}
            </>
          )}
          {/* 任務報告は上(日時/場所ヘッダー直下)へ移設済み(社長指示v0.25.1945)。ここには出さない。 */}
          {showLostEquipmentBox && (
            <div className="mb-3 rounded-none bg-rose-400/5 px-3 py-2.5">
              {/* PACING_PUZZLE.md §5.19 M18③: ゴールド/所持ゴールドを「お金の枠」(ロスト装備の換金額と
                  同居)へ集約。旧レイアウトは換金額のみだった行を、獲得/所持込みに拡張する。 */}
              <div className="flex items-center justify-between mb-2 gap-2">
                <span className="text-[11px] font-semibold text-rose-200">失った装備</span>
                {resultClassicMode ? (
                  equipmentGold > 0 && (
                    <span className="text-[11px] font-semibold text-amber-200 tabular-nums">換金 +{equipmentGold}G</span>
                  )
                ) : (
                  <span className="text-[10px] text-white/60 tabular-nums truncate">
                    獲得 <span className="font-semibold text-amber-200">+{goldEarned}G</span>
                    {equipmentGold > 0 && <> / 換金 <span className="font-semibold text-amber-200">+{equipmentGold}G</span></>}
                    {' '}/ 所持 <span className="font-semibold text-white">{goldBalance}G</span>
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                {(['body', 'arms', 'accessory'] as EquipSlot[]).map(slot => {
                  const defId = carriedLoadout[slot];
                  if (!defId) return null;
                  const def = equipmentById(defId);
                  if (!def) return null;
                  const isSp = def.special;
                  const iconImg = hasEquipIcon(defId) ? spritePath(equipIconName(defId)) : null;
                  return (
                    <div
                      key={slot}
                      className="text-left p-2 rounded-none bg-purple-400/5 flex items-center gap-2.5 opacity-80"
                    >
                      <div className="w-8 h-8 rounded-none bg-purple-400/10 flex items-center justify-center overflow-hidden shrink-0 text-base grayscale">
                        {iconImg
                          ? <img src={iconImg} alt="" className="w-full h-full object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />
                          : (isSp ? '🏯' : '🛡️')}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-semibold text-white/85 truncate line-through decoration-rose-300/60">{def.name}</span>
                          {isSp
                            ? <span className="text-[9px] px-1 py-0.5 rounded-full bg-amber-400/25 text-amber-100 shrink-0">特殊</span>
                            : <span className="text-[9px] px-1 py-0.5 rounded-full bg-purple-600/25 text-purple-100 shrink-0">R{def.tier}</span>}
                        </div>
                        <div className="text-[10px] text-white/55 leading-snug truncate">{equipmentDescription(def)}</div>
                      </div>
                      <span className="text-[11px] font-semibold text-amber-200 tabular-nums shrink-0">+{equipScrapGold(def)}G</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {TAKE_HOME_EQUIP_ENABLED && (won || withdraw) && hadEquipment && (
            <div className="mb-3 rounded-none bg-amber-400/5 px-3 py-2.5">
              <div className="text-[11px] font-semibold text-amber-200 mb-2">持ち帰る装備を1つ選択（他は破棄）</div>
              <div className="flex flex-col gap-1.5">
                {(['body', 'arms', 'accessory'] as EquipSlot[]).map(slot => {
                  const defId = carriedLoadout[slot];
                  if (!defId) return null;
                  const def = equipmentById(defId);
                  if (!def) return null;
                  const sel = carriedPick === defId;
                  const isSp = def.special;
                  const iconImg = hasEquipIcon(defId) ? spritePath(equipIconName(defId)) : null;
                  return (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => pickCarry(defId)}
                      className={`text-left p-2 rounded-none border flex items-center gap-2.5 transition-colors ${sel ? 'bg-amber-400/25 border-amber-300/70' : isSp ? 'bg-amber-400/10 border-amber-300/40 active:bg-amber-400/20' : 'bg-purple-400/5 border-purple-400/10 active:bg-purple-400/10'}`}
                    >
                      <div className="w-8 h-8 rounded-none bg-purple-400/10 flex items-center justify-center overflow-hidden shrink-0 text-base">
                        {iconImg
                          ? <img src={iconImg} alt="" className="w-full h-full object-contain" style={{ imageRendering: 'pixelated' }} draggable={false} />
                          : (isSp ? '🏯' : '🛡️')}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-semibold text-white truncate">{def.name}</span>
                          {isSp
                            ? <span className="text-[9px] px-1 py-0.5 rounded-full bg-amber-400/30 text-amber-100 shrink-0">特殊</span>
                            : <span className="text-[9px] px-1 py-0.5 rounded-full bg-purple-600/30 text-purple-100 shrink-0">R{def.tier}</span>}
                        </div>
                        <div className="text-[10px] text-white/65 leading-snug truncate">{equipmentDescription(def)}</div>
                      </div>
                      {sel && <span className="text-amber-200 text-sm shrink-0">✓</span>}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => pickCarry(null)}
                  className={`text-left p-2 rounded-none border text-[12px] ${carriedPick === '__none__' ? 'bg-purple-400/15 border-purple-400/40 text-white' : 'bg-purple-400/5 border-purple-400/10 text-white/60 active:bg-purple-400/10'}`}
                >
                  持ち帰らない
                </button>
              </div>
              <div className="mt-1.5 text-[9px] text-white/45">
                {carriedPick && carriedPick !== '__none__'
                  ? '次のランに持ち越されます（死亡で全ロスト）'
                  : carriedPick === '__none__'
                    ? '持ち帰りません'
                    : <><TapWord />で選択。未選択なら持ち帰りなし</>}
              </div>
            </div>
          )}
          {/* 社長指示v0.25.2315: **クリア(任務達成)時だけ**は二択(もう一度プレイ/メニューに戻る)を
              やめて「OK」の一択にする。押した時の遷移は従来の「メニューに戻る」と同じ(=M7クリア後の
              通常エンディング予約もこの経路に乗っているので変えない)。死亡/撤退/ベンチは従来どおり二択。 */}
          {/* ★アクションは sticky bottom で常時見える(UI監査2026-08-29 #5-A「固定するところは固定」。
              長いリザルトでも最下部まで送らずに押せる。下地グラデで流れてくる内容を沈める)。 */}
          <div className="sticky bottom-0 -mx-4 px-4 pt-3 pb-1 landscape:mt-auto" style={{ background: 'linear-gradient(to top, rgba(11,11,18,0.97) 72%, rgba(11,11,18,0))' }}>
          {won ? (
            <button
              data-nav-default
              onClick={settleAnd(onReturnToMenu)}
              className="w-full py-3 rounded-none text-sm font-semibold text-white"
              style={{
                background: 'linear-gradient(180deg, rgba(251, 191, 36, 0.95), rgba(245, 158, 11, 0.95))',
                boxShadow: '0 8px 24px rgba(245, 158, 11, 0.35)'
              }}
            >
              OK
            </button>
          ) : (
            <div data-nav-group="result-actions" data-nav-kind="row" className="grid grid-cols-2 gap-2">
              <button
                data-nav-default
                onClick={settleAnd(onPlayAgain)}
                className="w-full py-3 rounded-none text-sm font-semibold text-white"
                style={{
                  background: 'linear-gradient(180deg, rgba(96, 165, 250, 0.95), rgba(59, 130, 246, 0.95))',
                  boxShadow: '0 8px 24px rgba(59, 130, 246, 0.35)'
                }}
              >
                もう一度プレイ
              </button>
              <button
                onClick={settleAnd(onReturnToMenu)}
                className="w-full py-3 rounded-none text-sm font-semibold text-white/90 bg-purple-400/10"
              >
                メニューに戻る
              </button>
            </div>
          )}
          </div>
        </div>
        </div>
      </NoBounceScroller>
      )}
      {/* 1ページ目: 守護霊。このランの撃破を守護霊に学ばせるかを決める。層を分ける(data-nav-screen を入れ子)=キー/パッドの候補はこのページの中だけ。 */}
      {hasDecidePage && resultPage === 'ghost' && (
        <NoBounceScroller
          nav={{ 'data-nav-scroll': '', 'data-nav-screen': 'result-ghost' }}
          className={`glass-panel command-panel max-h-[calc(100dvh/var(--hud-s,1)-24px)] portrait:h-[calc(100dvh/var(--hud-s,1)-24px)] w-full max-w-lg landscape:max-w-[600px] overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y no-scrollbar rounded-none pb-[env(safe-area-inset-bottom)]${pageAnimClass('ghost')}`}
        >
          <div className="flex min-h-full flex-col px-4 pt-6 pb-4">
            <div className="mb-4 text-center">
              <p className="mb-2 text-[11px] tracking-wide text-white/50">{resultOutcomeLine}</p>
              <h2 className="type-world text-lg font-normal tracking-tight text-white/95 gt-emboss">{/* 幅が足りない時は句の切れ目で折る(「守護/霊」で割らない) */}<span className="inline-block">この撃破を</span><span className="inline-block">守護霊に学ばせるか</span></h2>
              <div className="mx-auto mt-1.5 h-px w-28" style={{ background: 'linear-gradient(90deg, transparent, rgba(196, 160, 255, 0.7), transparent)' }} />
            </div>
            {ghostTimelineSection}
            <div className="sticky bottom-0 -mx-4 mt-auto px-4 pt-3 pb-1" style={{ background: 'linear-gradient(to top, rgba(11,11,18,0.97) 72%, rgba(11,11,18,0))' }}>
              <div data-nav-group="result-ghost-decide" data-nav-kind="row" className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-nav-default
                  onClick={() => decideTraits(false)}
                  className={`relative w-full py-3 rounded-none text-sm font-semibold text-white transition-opacity duration-200 ease-out${traitDecided && traitOptOut ? ' opacity-[0.55]' : ''}`}
                  style={{
                    background: 'linear-gradient(180deg, rgba(167, 139, 250, 0.95), rgba(124, 58, 237, 0.95))',
                    boxShadow: '0 8px 24px rgba(124, 58, 237, 0.35)'
                  }}
                >
                  <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-[3px] bg-[#a78bfa] shadow-[1px_0_0_rgba(11,11,18,0.85)] transition-opacity duration-200 ease-out ${traitDecided && !traitOptOut ? 'opacity-100' : 'opacity-0'}`} />
                  反映させる
                </button>
                <button
                  type="button"
                  onClick={() => decideTraits(true)}
                  className={`relative w-full py-3 rounded-none text-sm font-semibold text-white/90 bg-purple-400/10 transition-opacity duration-200 ease-out${traitDecided && !traitOptOut ? ' opacity-[0.55]' : ''}`}
                >
                  <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-[3px] bg-[#a78bfa] shadow-[1px_0_0_rgba(11,11,18,0.85)] transition-opacity duration-200 ease-out ${traitDecided && traitOptOut ? 'opacity-100' : 'opacity-0'}`} />
                  反映させない
                </button>
              </div>
            </div>
          </div>
        </NoBounceScroller>
      )}
      {/* PACING_PUZZLE.md §6.17 M40 / STORY_UI_SPEC.md 5章: 「回収資料を見る」の一覧→本文モーダル。
          既存リザルトと同じトーン(glass-panel・金色明朝見出し)。強glow等の新規演出は使わない(負荷1/10)。
          一覧/本文どちらの「閉じる」も回収資料フロー全体を閉じてリザルトへ戻す(§5「閉じるとリザルト
          画面へ戻る」)。 */}
      {(archiveListOpen || openRecord) && (
        <div
          data-nav-modal="result-records"
          className="fixed inset-0 z-50 flex items-center justify-center px-3"
          style={{ background: 'rgba(11, 11, 18, 0.85)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' }}
        >
          <NoBounceScroller nav={{ 'data-nav-scroll': '' }} className="glass-panel command-panel max-h-[calc(100dvh/var(--hud-s,1)-24px)] w-full max-w-lg overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y no-scrollbar rounded-none pb-[env(safe-area-inset-bottom)]">
            {openRecord ? (
              <div className="px-4 py-5">
                <div className="mb-1 text-[10px] uppercase tracking-widest text-amber-200/70">回収資料</div>
                <h3 className="type-world mb-3 text-lg font-semibold text-amber-100">
                  {openRecord.title}
                </h3>
                <div className="space-y-2 text-[13px] leading-relaxed text-white/85">
                  {openRecord.body.map((line, i) => <p key={i}>{line}</p>)}
                </div>
                {/* 本文の「閉じる」は一覧へ戻す(設計チャット調整v0.25.1746: 4件連続で読む動線を1タップに。
                    リザルトへ戻るのは一覧側の閉じる=仕様書5章どおり)。 */}
                <button
                  type="button"
                  data-nav-default data-nav-back
                  onClick={() => { playSfx('ui-select'); setOpenRecordId(null); setArchiveListOpen(true); }}
                  className="sticky bottom-2 mt-4 w-full rounded-none bg-[#1a1426]/95 px-3 py-2 text-[12px] font-semibold text-white/85 backdrop-blur-sm"
                >
                  一覧へ戻る
                </button>
              </div>
            ) : (
              <div className="px-4 py-5">
                <div className="mb-3 text-[10px] uppercase tracking-widest text-amber-200/70">回収資料（今回分）</div>
                <div data-nav-group="records" data-nav-kind="list" className="flex flex-col gap-1.5">
                  {unlockedRecords.map(r => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => handleOpenRecord(r.id)}
                      className="text-left p-2.5 rounded-none bg-amber-400/5 active:bg-amber-400/10"
                    >
                      <span className="text-[13px] font-semibold text-amber-100">{r.title}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  data-nav-back
                  onClick={closeArchive}
                  className="sticky bottom-2 mt-4 w-full rounded-none bg-[#1a1426]/95 px-3 py-2 text-[12px] font-semibold text-white/85 backdrop-blur-sm"
                >
                  閉じる
                </button>
              </div>
            )}
          </NoBounceScroller>
        </div>
      )}
      {/* 小烏丸解禁ポップアップ(社長指示): 裏ボス「トール」初回討伐のランのリザルトで1回だけ出す。
          won/lost/withdraw・resultClassicMode を問わず出すため、最外殻コンテナ(回収資料モーダルと同じ層)に置く。
          既存リザルトと同じトーン(暗幕・glass-panel・金色アクセント=WEAPON MERCHANT見出し)。新規演出は無し(負荷1/10)。 */}
      {kogarasuUnlockedThisRun && kogarasuPopupOpen && (
        <div data-nav-modal="kogarasu-unlock" className="fixed inset-0 z-[60] flex items-center justify-center px-3 bg-black/70">
          <div className="glass-panel command-panel w-full max-w-sm rounded-none px-5 py-6 text-center">
            <div className="text-[10px] uppercase tracking-[0.24em] text-amber-200/65">NEW WEAPON UNLOCKED</div>
            <h3 className="type-world mt-2 text-2xl font-bold text-amber-300">
              小烏丸 解放
            </h3>
            <p className="mt-3 text-[13px] leading-relaxed text-white/85">
              深層変異体『トール』討伐報酬。刀をLv3(MAX)まで強化すると武器商人に小烏丸が並ぶ。
            </p>
            <button
              type="button"
              data-nav-default
              onClick={() => { playSfx('ui-select'); setKogarasuPopupOpen(false); }}
              className="mt-5 w-full rounded-none bg-amber-400/15 px-3 py-2.5 text-sm font-bold text-amber-100"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default GameOverScreen;
