import React, { useState, useRef, useMemo, useEffect } from 'react';
import { usePlayDevice } from '../utils/inputDevice';
import { prevBeatText } from '../utils/crashWatch'; // 前回の最後の状態(落ちた直後にここで読む・v0.25.4351)
import { assetUrl } from '../config/assetUrl';
import { playSfx } from '../audio/audioManager';
import { Ff7rButton } from './ff7r';
import NoBounceScroller from './NoBounceScroller';
import { getLastHeartbeat } from '../utils/crashDiagnostics';
import { reportTestScreen } from '../utils/testBridge';
import { CHANGELOG } from '../data/changelog';
import { loadChronicle, getChronicleStartAt, type ChronicleEntry } from '../data/progress';
import { chronicleProgress } from '../data/chronicleCatalog';
import { bossIconSrc } from '../utils/bossIcon';
import { getLoadProgress, subscribeLoadProgress } from '../utils/loadProgress';
import { normalizeNamedNamesInText } from '../utils/namedEnemy';
import { parseBossTestMode, BOSS_TEST_ENTRIES } from '../utils/bossTest';
import { enemyDeathLabel } from '../store/gameStore';
import { bossCutinName } from '../data/bossCutin';
import { titleIntroWanted, markTitleIntroPlayed } from '../utils/titleIntro'; // 描き上げは起動して最初の1回だけ
import { useCaptureMode } from '../utils/captureMode';

// 現在モード(社長指示2026-07-31「いまどのモード(通常含めて)になってるか出しといて」)。
// 強制出現フラグはモジュールロード時定数なので、**読込時のURL**をモジュールロード時に1回だけ写して
// 判定する(後からURLが書き換わっても、このセッションの実効モードは読込時の値のまま=それを表示する)。
const LOADED_MODE = parseBossTestMode(typeof window !== 'undefined' ? window.location.search : '');
const loadedModeLabel = (): string => {
  if (!LOADED_MODE.active) return 'モード: 通常';
  const entry = BOSS_TEST_ENTRIES.find(e =>
    LOADED_MODE.params.includes(e.param) && (LOADED_MODE.stageId === null || e.stageId === LOADED_MODE.stageId));
  // ★v0.25.3166(社長報告「討伐した時のボスの名前が間違えてる。全部同じかも」):
  // `enemyDeathLabel` は**敵の種類**から引くが、城ボスはステージ1〜5もグレンも全部 'giantbat' なので
  // **全員が同じ名前('変異体(飛行型)')になる**。ステージ別の呼び名は bossCutin.ts の台帳が正本。
  const boss = entry
    ? (bossCutinName(entry.boss, entry.stageId) ?? enemyDeathLabel(entry.boss))
    : LOADED_MODE.params.join('+') || 'クイックスタート';
  const ghostLabel = LOADED_MODE.ghostMode === 'random' ? '守護霊(有志)'
    : LOADED_MODE.ghostMode === 'top' ? '守護霊(猛者)'
      : LOADED_MODE.ghostMode === 'own' ? '守護霊' : null;
  return `モード: テスト(${boss}${ghostLabel ? `・${ghostLabel}` : ''})`;
};

// 前回セッション末尾の状態(クラッシュ診断・社長報告のスマホ真っ白現象の手がかり用)。タイトル表示のたび
// 読み直しても軽い(localStorageの読み取り1回)ので、レンダー内で直接読む(state化するほどでもない)。
// 社長指示v0.25.1778: 通常は非表示(世界観に合わない)。クラッシュ調査時だけ ?hb=1 で表示する。
const SHOW_HEARTBEAT: boolean = (() => {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('hb') === '1';
})();
const formatHeartbeat = (): string | null => {
  const h = getLastHeartbeat();
  if (!h) return null;
  const mm = Math.floor(h.gameTimeSec / 60);
  const ss = String(h.gameTimeSec % 60).padStart(2, '0');
  const heap = h.heapMB != null ? ` heap${h.heapMB}MB` : '';
  return `前回終了: 敵${h.enemies} 弾${h.projectiles} FX${h.effects} 拾${h.pickups} 設置${h.breakableProps} / ${mm}:${ss}${heap}`;
};

// 更新情報バッジ(クリエイティブ監査第2回・第2手A-7): 同じ版の既読は localStorage に保存し、
// 2回目以降は全面ポップアップの代わりにタイトル右下の小さなバッジだけ出す(タップで再度開ける)。
// 個人端末のブラウザ設定でlocalStorageが読めない環境もあるため、必ずtry/catchで包む。
const NOTICE_SEEN_KEY = 'zombie.notice.seen';
const readNoticeSeenVersion = (): string | null => {
  try { return typeof window !== 'undefined' ? window.localStorage.getItem(NOTICE_SEEN_KEY) : null; } catch { return null; }
};
const writeNoticeSeenVersion = (v: string): void => {
  try { if (typeof window !== 'undefined') window.localStorage.setItem(NOTICE_SEEN_KEY, v); } catch { /* 読めない環境は素通し */ }
};

interface TitleScreenProps {
  onStart: () => void;                 // 同意時: BGM解禁(再生開始)
  // 更新情報の「OK」直後に呼ぶ(オープニング再生トリガ・社長指示v0.25.2022)。
  // 指定時は onStart の代わりにこちらを呼ぶ(音声解禁とBGM開始のタイミングを呼び側で制御するため)。
  onNoticeOk?: () => void;
  waitForAssets?: () => Promise<void>; // STARTタップ後に待つ本物の素材ロード完了
  onDone: () => void;                  // ローディング完了でメニューへ
  /** タイトルに色が乗った瞬間(描き上げが無い時は出た瞬間)に1回だけ呼ぶ=タイトル曲の開始(社長指示2026-10-27)。 */
  onReveal?: () => void;
  /** オープニングが上に出ている間は true(描き上げはオープニングが明けてから始める)。 */
  openingActive?: boolean;
}

// FF7リメイク風UIテーマ(社長指示・カラーは紫)。FF7Rメニューの肝を踏襲:
//  - パネルは「左=不透明 → 右へフェードして半透明」になる横グラデ(最大の特徴)
//  - 発光やブラケットは抑え、極細(1px)の紫ヘアライン＋左端の紫アクセントバー
//  - ボタン/行は片側ナナメ(skew)で、選択(active/hover)時に紫の帯がスッと差し込む
//  - 文字は基本白、紫はアクセント(線・選択帯)だけ。余白広め。
// アクセント紫 = violet ~ rgba(168,85,247)。装飾のみ(レイアウト/ロジックは不変)。

// 右へフェードする半透明パネル(FF7R定番)。左に紫の細いアクセントバー＋上下の極細ヘアライン。
const PANEL_STYLE: React.CSSProperties = {
  background: 'linear-gradient(95deg, rgba(9,8,14,0.6) 0%, rgba(9,8,14,0.48) 50%, rgba(9,8,14,0.16) 100%)',
  borderLeft: '1px solid rgba(168,85,247,0.75)',
};

// 歴史年表(社長決定v0.25.1628 / 見た目v0.25.1630): 各ステージの要所マイルストーンを時系列で縦に並べる
// 読み取り専用の記録。heartbeat と同じ「タイトル表示時に localStorage を1回読むだけ」方針
// (store購読なし=毎フレーム再描画しない)。上=過去 / 下=最新(最下部へ自動スクロール)。指で上へスクロール
// して過去へ遡れる。スクロールバーは出さない。上下端はマスクでフェード=「流れていく」見た目。
// スタイル(社長指示v0.25.1630): 見出し無し・中央揃え・フォントは更新情報くらい(12.5px)・全体エルデンリング風
// (金色の明朝体・淡い金の区切り線・強い影で背景の上でも読める)。
// 年表アイコン(社長指示v0.25.1720): 天使(ミゲル/ジブリル/ラフィ)・城ボス(giantbat)・裏ボス4体の
// 討伐行に、テキスト横へ絵文字サイズの絵を添える。entryのkey=`stageId::kind::detail`のdetail(敵型)で引く。
// ハンター/死神など対象外の行はアイコン無し(社長指名の3グループのみ)。
// v0.25.2553: 対応表そのものは `utils/bossIcon.ts` へ移し、リザルトの撃破年表/討伐記録一覧
// (BOT_AND_GHOST.md §2.16)と共用する(表を2箇所に持たない)。ここは年表エントリの分解だけを行う。
const chronicleIconSrc = (e: ChronicleEntry): string | null => {
  if (e.kind !== 'boss') return null;
  const [stageId, , detail] = e.key.split('::');
  return detail ? bossIconSrc(detail, stageId) : null;
};

// 「初ミッション」行の実日付表示(社長指示v0.25.1772)。例: 2026/7/16
// ★社長指示2026-08-23「年表に時刻も打刻」: 日付だけでなく**時刻(時:分)**まで出す。
// `ChronicleEntry.at` は元から `Date.now()`(ミリ秒)なので、**記録側は一切変えずに表示だけで済む**
// (既存プレイヤーの過去の記録にも遡って時刻が出る)。
// 旧名 `formatChronicleDate` は「日時をグレーで」というコメントに対して日付しか出しておらず、
// **名前と実装が食い違っていた**ので `...DateTime` へ改名した。
const formatChronicleDateTime = (at: number): string => {
  const d = new Date(at);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
};

const ChronicleTimeline: React.FC = () => {
  const entries = useMemo(() => loadChronicle().slice().sort((a, b) => a.at - b.at), []);
  // 年表の先頭に常設する「初ミッション」行(社長指示v0.25.1772): 記録が空でも年表に置き、
  // すぐ下にプレイ開始の実日付をグレーで出す(初回参照時に永続化=以後固定)。
  const startAt = useMemo(() => getChronicleStartAt(), []);
  // 社長指示2026-10-13「年表の一番下に、全ての年表から見た、何分の何」。分母=通常プレイで刻める行の全数。
  const progress = useMemo(() => chronicleProgress(entries), [entries]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [entered, setEntered] = useState(false);
  // 登場演出(社長指示v0.25.1637): 上(過去)から下(最新)へスクロール位置を流し込む+フェードイン。
  // イージングは easeOutQuart(強い減速=スクロールの「慣性」)。ユーザーが触ったら即中断して手動へ譲る。
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const reveal = requestAnimationFrame(() => setEntered(true)); // フェードイン開始
    const target = el.scrollHeight - el.clientHeight; // 最下部(最新)までの距離
    let raf = 0;
    let startTs: number | null = null;
    let cancelled = false;
    const stop = () => { cancelled = true; };
    const easeOut = (t: number) => 1 - Math.pow(1 - t, 4); // 慣性(終端でぬるっと止まる)
    const DURATION = 1600;
    const tick = (ts: number) => {
      if (cancelled) return;
      if (startTs === null) startTs = ts;
      const p = Math.min(1, (ts - startTs) / DURATION);
      el.scrollTop = target * easeOut(p); // 上→下へ流し込む
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    if (target > 1) {
      el.addEventListener('touchstart', stop, { passive: true });
      el.addEventListener('wheel', stop, { passive: true });
      el.addEventListener('pointerdown', stop, { passive: true });
      raf = requestAnimationFrame(tick);
    } else {
      el.scrollTop = el.scrollHeight; // スクロール不要な短いリストは最新に置くだけ
    }
    return () => {
      cancelled = true;
      cancelAnimationFrame(reveal);
      cancelAnimationFrame(raf);
      el.removeEventListener('touchstart', stop);
      el.removeEventListener('wheel', stop);
      el.removeEventListener('pointerdown', stop);
    };
  }, []);
  const fade = 'linear-gradient(to bottom, transparent 0, #000 22px, #000 calc(100% - 22px), transparent 100%)';
  return (
    <div
      className="absolute left-1/2 top-4 z-[35] flex w-[96%] max-w-[680px] -translate-x-1/2 flex-col"
      style={{
        // 社長指示v0.25.1653: ローディング中だけ、上から下まで全画面に広げる(フォントサイズは不変)。
        bottom: 'max(calc(env(safe-area-inset-bottom) + 3%), 4%)',
        opacity: entered ? 1 : 0,
        transition: 'opacity 700ms ease-out', // 流し込みと同時にふわっと現れる(-translate-x-1/2は不変=transformは触らない)
      }}
      onClick={(e) => e.stopPropagation()} // 年表を触って(スクロール等)もゲームを開始させない
    >
      <style>{`.chronicle-scroll::-webkit-scrollbar{display:none}`}</style>
      <div
        ref={scrollRef}
        className="chronicle-scroll min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain"
        style={{ scrollbarWidth: 'none', maskImage: fade, WebkitMaskImage: fade }}
      >
        {/* 下端はローディングのスピナー(z-40)と重なる帯。流し込みの終点(=最下部)で達成数がスピナーに
            潜らないよう、その帯ぶんだけ下に余白を足す(社長指示2026-10-13の達成数表示に伴う)。 */}
        <ul className="flex flex-col items-center pt-5 pb-28">
          {/* 先頭に常設の「初ミッション」(社長指示v0.25.1772)。すぐ下に実日付をグレーで。 */}
          <li
            className="text-center text-[12.5px] leading-relaxed"
            style={{
              // 年表の行(出来事+日付・「CODE:◯◯」)は13px級の小さい字=ゴシック(P17)。英数字も和文と同じ書体で読ませる
              // (leading-relaxed/snug が当てる本文用の英数字の書体はここでは使わない)。
              fontFamily: 'var(--uf-jp), sans-serif',
              color: 'rgba(255,255,255,0.94)',
              letterSpacing: '0.06em',
              textShadow: '0 1px 4px rgba(0,0,0,0.95), 0 0 12px rgba(0,0,0,0.6)',
            }}
          >
            初ミッション
            <span
              className="block leading-snug"
              style={{ fontFamily: 'var(--uf-jp), sans-serif', color: 'rgba(255,255,255,0.42)', fontSize: '10.5px', letterSpacing: '0.08em', marginTop: 2 }}
            >
              {formatChronicleDateTime(startAt)}
            </span>
          </li>
          {entries.map((e) => (
            <React.Fragment key={e.key}>
              {/* 行間の区切り: エフェクト無しの縦棒「|」(社長指示v0.25.1652。旧=金の横グラデ線)。
                  先頭に常設行が入ったため全エントリの前に置く。 */}
              <span
                aria-hidden
                className="my-2 select-none text-[12.5px] leading-none"
                style={{ color: 'rgba(255,255,255,0.45)' }}
              >
                |
              </span>
              <li
                className="text-center text-[12.5px] leading-relaxed"
                style={{
                  fontFamily: 'var(--uf-jp), sans-serif', // 13px級の年表の行=ゴシック(上の初ミッション行と同じ)
                  color: 'rgba(255,255,255,0.94)',
                  letterSpacing: '0.06em',
                  textShadow: '0 1px 4px rgba(0,0,0,0.95), 0 0 12px rgba(0,0,0,0.6)',
                }}
              >
                {/* §6.20 M45: 記録済みの旧名(カタカナ)も表示時に CODE:ローマ字 へ正規化(保存データは不変)。 */}
                {chronicleIconSrc(e) && (
                  <img
                    src={chronicleIconSrc(e)!}
                    alt=""
                    draggable={false}
                    style={{
                      // 社長指示v0.25.1735: 行間の「|」ぶんの余白を使い、絵を上方向へ拡大表示する。
                      // height 16→28 + marginTop -12 でマージンボックスは従来の16pxのまま
                      // (=行送り・レイアウト不変)、描画だけが上の余白帯へはみ出す。
                      display: 'inline-block',
                      height: 28,
                      width: 'auto',
                      maxWidth: 42,
                      objectFit: 'contain',
                      verticalAlign: '-3px',
                      marginTop: -12,
                      marginRight: 6,
                    }}
                  />
                )}
                {normalizeNamedNamesInText(e.label)}
                {/* 開放した時の日時をグレーで(社長指示v0.25.1878。初ミッション行と同じ体裁)。at=Date.now()。 */}
                <span
                  className="block leading-snug"
                  style={{ fontFamily: 'var(--uf-jp), sans-serif', color: 'rgba(255,255,255,0.42)', fontSize: '10.5px', letterSpacing: '0.08em', marginTop: 2 }}
                >
                  {formatChronicleDateTime(e.at)}
                </span>
              </li>
            </React.Fragment>
          ))}
          {/* 年表の終端=「今」。ここまでに刻んだ行数 / 刻める行の全数(社長指示2026-10-13)。
              出来事どうしをつなぐ「|」は使わない=次の出来事ではなく締めの集計だと読ませる(短い細線で区切る)。 */}
          <li aria-hidden className="mt-5 mb-3 h-4 w-px" style={{ background: 'rgba(255,255,255,0.25)' }} />
          <li
            className="type-num flex flex-col items-center"
            style={{
              textShadow: '0 1px 4px rgba(0,0,0,0.95), 0 0 12px rgba(0,0,0,0.6)',
            }}
          >
            <span style={{ color: 'rgba(255,255,255,0.42)', fontSize: '9.5px', letterSpacing: '0.3em', marginRight: '-0.3em' }}>記録</span>
            <span className="leading-none" style={{ fontSize: '18px', fontVariantNumeric: 'tabular-nums', marginTop: 4 }}>
              <span style={{ color: 'rgba(255,255,255,0.94)' }}>{progress.got}</span>
              <span style={{ color: 'rgba(255,255,255,0.42)', margin: '0 0.35em' }}>/</span>
              <span style={{ color: 'rgba(255,255,255,0.42)' }}>{progress.total}</span>
            </span>
          </li>
        </ul>
      </div>
    </div>
  );
};

// ★ボス戦テストの入口はここから撤去した(社長指示v0.25.2862「ボスメーカーは完全に切り分けたので、
// もうTOPにメニュー表示しないでください」「ボスメーカー側にメニューは移植してください」)。
// 開発用の出撃メニューは **`bossmaker.html`(ボスメーカーのページ)** にある。
// 残してあるのは下の「現在モード」表示だけ——**フラグが掛かっている時しか出ない**ようにしてある
// (パラメータ残留事故 v0.25.2576 をその場で見抜くための安全表示なので、機能ごと消さない)。

// ★タイトルの描き上げ(社長支給2026-10-27「人物線画_描き上げ_3秒.mp4」・「オープニングを3-4秒のアニメーションさせたい」)。
// 起動して最初にタイトルが出る時だけ、暗闇に線画が光って描き上がり、一拍止めて、逆光の中心からカラーの絵が広がる
// (同じ起動で戻って来た時は流さない)。線画はタイトル絵をなぞった物(2026-11-27 社長支給のペン入れだけの版 v4 1536×864・60fps・3秒。アタリ(薄い下書き)無し。
// 描き順(実測)=頭 0.05〜0.25秒→胸・腕 〜0.85秒→脚・靴 〜1.2秒→髪 〜1.9秒→マント 〜2.43秒→銃 2.45〜2.667秒(最後に線が変わるコマ)。
// 最後のコマは v3 と同じ絵=重ね合わせの値はそのまま・描き終わりのコマで v3 と突き合わせて誤差0px(総当たりで ±0.5px ずらすと一致が落ちる))。タイトル絵に対して 0.842 倍・中心が(-52.5, +72.5)px/1536×864 ずれている(エッジの重なりを総当たりで実測)。白地に黒線の動画を反転して screen で重ねる(暗い地では線だけが光る)。タップで飛ばせる。
// 動きを減らす設定(prefers-reduced-motion)・`?nointro=1`・動画が出せない時は流さない(従来どおり最初から絵)。
const INTRO_LINE_SRC = 'opening/title-lineart-v4.mp4';
const INTRO_LINE_W = 1536; // 線画の動画の寸法(object-cover で実際に出ている絵の高さを出すのに使う)
const INTRO_LINE_H = 864;
const INTRO_LINE_SCALE = 0.842;
const INTRO_LINE_DX = -52.5 / INTRO_LINE_H; // 絵の高さに対する割合
const INTRO_LINE_DY = 72.5 / INTRO_LINE_H;
// 色は描き終わる少し前から入り始める(社長指示2026-10-27「色入るフェードをほんの少しだけ前倒し・描き切る前から少し入っていく」)。
// 動画の 2.3秒目(=マントの房の仕上げと銃だけが残っているところ・実時間で描き終わりの約0.35秒前)で色を入れ始め、線は描き切ってから一度灯って消える。
const INTRO_COLOR_EARLY_S = 2.3; // 最後の一画(銃)だけを残して色が入り始める=旧動画の「最後の一画の手前」と同じ意図(社長「描き切る前から少し入っていく」)
// この動画は 2.667秒目のコマ(銃の最後の線)で描き終わり、残りは止まった絵(約0.33秒)。動画の終わりを待たず、描き切ったコマで灯して次へ進む。
const INTRO_DRAW_END_S = 2.67;
const INTRO_REVEAL_MS = 1000;   // 光の中心から色が広がり切るまで
const INTRO_LINES_OUT_MS = 650; // 色が来たら線は先に消える
const INTRO_ZOOM = 1.025;       // 描いている間にわずかに寄り、色が乗ると戻る(線と絵は同じ倍率で動く)
const INTRO_ZOOM_BACK_MS = 353; // 寄りを戻す尺=色が入り始めてから描き終わるまで(動画 2.3→2.45秒を1.6倍速+2.45→2.67秒を0.85倍速=約0.353秒)。描き終わった後は動かない
const INTRO_ZOOM_EASE = 'cubic-bezier(0.3, 0.55, 0.35, 1)'; // 減速して止まる
/** 描く速さの緩急(動画の秒→再生速度): 描き出しの頭はゆっくり(〜0.3秒)、胴・脚・髪・マントは速く、最後の一画(銃・2.45秒〜)は落とす。 */
const introRate = (t: number): number => (t < 0.3 ? 0.9 : t < 2.45 ? 1.6 : 0.85);
const INTRO_LINE_FILTER = (b: number) => `invert(1) sepia(0.6) saturate(2.4) hue-rotate(218deg) brightness(${b})`;
const TITLE_BOX_CLASS = 'pointer-events-none absolute left-1/2 top-1/2 aspect-square max-w-none -translate-x-1/2 -translate-y-1/2 object-cover landscape:!h-full landscape:!w-full landscape:!aspect-auto';
// 縦持ち: 正方形の枠は画面の高さを超えない(社長報告2026-12-03「duoで縦持ちで起動すると、タイトルの上下が切れる」=幅の広い折りたたみの縦持ちで
//   150vw が画面の高さを超え、ロゴの上と足の下が切れていた)。普通のスマホ(高さ ≥ 幅×1.5)は 150vw のまま=見え方は変わらない。
const TITLE_BOX_WIDTH = 'min(calc(150vw / var(--hud-s, 1)), calc(100svh / var(--hud-s, 1)))';
type IntroStep = 'wait' | 'lines' | 'reveal' | 'done';

/**
 * 線画の動画。<img> と同じ枠・同じ切り抜き(object-cover)で置き、絵の高さに合わせて縮めてずらす。
 * 光のにじみは同じ動画をぼかしてもう1枚重ねて作る(動画は不透明なので drop-shadow では光らない)。
 */
const TitleLineIntro: React.FC<{
  linesOut: boolean; zoom: { v: string; ms: number }; onEarly: () => void; onEnd: () => void;
}> = ({ linesOut, zoom, onEarly, onEnd }) => {
  const ref = useRef<HTMLVideoElement>(null);
  const glowRef = useRef<HTMLVideoElement>(null);
  const [fit, setFit] = useState<string>('');
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const measure = () => {
      const w = v.clientWidth, h = v.clientHeight;
      if (!w || !h) return;
      const imgH = INTRO_LINE_H * Math.max(w / INTRO_LINE_W, h / INTRO_LINE_H); // object-cover で実際に出ている絵の高さ
      setFit(`translate(${(INTRO_LINE_DX * imgH).toFixed(2)}px, ${(INTRO_LINE_DY * imgH).toFixed(2)}px)`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(v);
    // 再生が始まらない(自動再生の拒否・読めない形式・5秒たっても届かない)なら、絵へ進む。
    const giveUp = window.setTimeout(() => { if (v.currentTime === 0) onEnd(); }, 5000);
    let early = false;
    let drawn = false;
    v.play()?.catch(() => onEnd());
    void glowRef.current?.play()?.catch(() => undefined);
    // 速さの緩急と、にじみの動画の追従(ずれたら合わせる)。
    let raf = 0;
    const tick = () => {
      if (!early && v.currentTime >= INTRO_COLOR_EARLY_S) { early = true; onEarly(); }
      if (!drawn && v.currentTime >= INTRO_DRAW_END_S) { drawn = true; endedRef.current(); }
      const r = introRate(v.currentTime);
      if (v.playbackRate !== r) v.playbackRate = r;
      const g = glowRef.current;
      if (g) {
        if (g.playbackRate !== r) g.playbackRate = r;
        if (Math.abs(g.currentTime - v.currentTime) > 0.03) g.currentTime = v.currentTime;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { ro.disconnect(); window.clearTimeout(giveUp); cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 描き切った瞬間: 線が一度だけ灯って(上がり90ms・戻り260ms)、それから消える。
  const finished = useRef(false);
  const ended = () => {
    if (finished.current) return; // 描き切ったコマと動画の終わりの両方から呼ばれる=最初の1回だけ
    finished.current = true;
    // にじみの動画は本体と同じコマで止める(遅れて残りの線を描き足すと、描き終わった後に線が動いて見える・社長指摘2026-10-28)。
    const g = glowRef.current, v = ref.current;
    if (g && v) { v.pause(); g.pause(); g.currentTime = v.currentTime; }
    setFlash(true);
    window.setTimeout(() => setFlash(false), 90);
    onEnd();
  };
  const endedRef = useRef(ended);
  endedRef.current = ended;
  const gone = linesOut;
  const common: React.CSSProperties = {
    width: TITLE_BOX_WIDTH,
    mixBlendMode: 'screen',
    // ★中央寄せ(-50%)も transform の先頭に入れる=タイトル絵(<img>: Tailwind の translate が transform・寄りは scale プロパティ)と
    // 同じ順番にする。旧版は中央寄せを translate プロパティで掛けていたため、寄り(scale 1.025)の間だけ線が絵から
    // 約8px(-50% × 0.025)ずれていた(社長指摘2026-10-27「オープニングの手書きと色付きがズレてる」)。
    // ★寄り(scale プロパティ)の支点は画面の中心=絵の中心(社長指摘2026-10-30「線画、少し左にずれて戻ってくる」)。
    //   支点を箱の中心(50% 50%)にすると、中央寄せの -50% をずらす**前**の箱の中心が支点になり、1.025倍の間だけ
    //   絵全体が左上へ約1.25%(箱の幅の)ずれて戻っていた。支点を左上(=ずらした後の画面の中心)に置き、
    //   線画の 0.83 倍は transform の中で自分の中心に掛ける(線と絵の重なりは今までと同じ)。
    transform: `translate(-50%, -50%) ${fit} translate(50%, 50%) scale(${INTRO_LINE_SCALE}) translate(-50%, -50%)`,
    transformOrigin: '0 0',
    scale: zoom.v,
  };
  const fade = `opacity ${INTRO_LINES_OUT_MS}ms cubic-bezier(0.2, 0.6, 0.3, 1) 120ms, scale ${zoom.ms}ms ${INTRO_ZOOM_EASE}`;
  return (
    <>
      <video
        ref={glowRef}
        src={assetUrl(INTRO_LINE_SRC)}
        muted playsInline preload="auto" aria-hidden
        className={TITLE_BOX_CLASS}
        style={{ ...common, filter: `${INTRO_LINE_FILTER(1.3)} blur(3px)`, opacity: gone ? 0 : 0.55, transition: fade }}
      />
      <video
        ref={ref}
        src={assetUrl(INTRO_LINE_SRC)}
        muted playsInline preload="auto" aria-hidden
        onEnded={ended}
        onError={onEnd}
        className={TITLE_BOX_CLASS}
        style={{
          ...common,
          filter: INTRO_LINE_FILTER(flash ? 1.6 : 1.15),
          opacity: gone ? 0 : 1,
          transition: `${fade}, filter ${flash ? 90 : 260}ms ease-out`,
        }}
      />
    </>
  );
};

const TitleScreen: React.FC<TitleScreenProps> = ({ onStart, onNoticeOk, waitForAssets, onDone, onReveal, openingActive = false }) => {
  // 描き上げ: wait=オープニング(または更新情報)が明けるのを待っている / lines=線画を描いている /
  // reveal=色が広がっている途中(描き終わる少し前から・線はまだ描いている) / done=いつものタイトル。
  // ★社長指示2026-10-27「このタイトルはオープニングの後だよ」: 更新情報→オープニング→**ここで描き上げ**の順。
  // 更新情報もオープニングも出ない起動(版が既読=オープニングは START の後)は、出た時に描く。
  const [intro, setIntro] = useState<IntroStep>(() => (titleIntroWanted() ? 'wait' : 'done'));
  const [revealAt, setRevealAt] = useState<number | null>(null);
  const introRan = useRef(intro !== 'done').current;
  useEffect(() => { if (intro !== 'done' && intro !== 'wait') markTitleIntroPlayed(); }, [intro]);
  // 寄り: 描き始めてから 1→1.025 へゆっくり、色が乗ると 1 へ戻る(線と絵を同じ倍率で動かす)。
  const [zoom, setZoom] = useState<{ v: string; ms: number }>({ v: '1', ms: 0 });
  useEffect(() => {
    if (intro !== 'lines') return;
    const r = requestAnimationFrame(() => setZoom({ v: String(INTRO_ZOOM), ms: 2600 }));
    return () => cancelAnimationFrame(r);
  }, [intro]);
  // 線が消え始めたか(描き切った/飛ばした)。色は線より先に入り始める(INTRO_COLOR_EARLY_S)。
  const [linesOut, setLinesOut] = useState(false);
  const startReveal = () => {
    setIntro(cur => (cur === 'lines' ? 'reveal' : cur));
    setRevealAt(at => at ?? performance.now());
    // 寄りは描き終わる瞬間に戻し切る(色が入り始める=描き終わりの約0.5秒前から戻す)。描き終わった後に線と絵が縮み続けると
    // 「描き終わった後に動いている」に見える(社長指摘2026-10-28「終わった後動いてる気がする」・旧=1.7秒かけて戻していた)。
    setZoom(z => (z.v === '1' && z.ms === INTRO_ZOOM_BACK_MS ? z : { v: '1', ms: INTRO_ZOOM_BACK_MS }));
  };
  const endLines = () => { startReveal(); setLinesOut(true); };
  useEffect(() => {
    if (intro !== 'reveal' || !linesOut || revealAt === null) return;
    // 線が消え切り、色も広がり切ってから「いつものタイトル」へ。
    const wait = Math.max(INTRO_LINES_OUT_MS + 250, revealAt + INTRO_REVEAL_MS + 200 - performance.now());
    const t = window.setTimeout(() => setIntro('done'), wait);
    return () => window.clearTimeout(t);
  }, [intro, linesOut, revealAt]);
  // 色は逆光の中心(頭上の光の下)から外へ広がる。rAF で絵のマスクの半径を広げる(React は再描画しない)。
  const titleImgRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const im = titleImgRef.current;
    if (!im || revealAt === null) return;
    let raf = 0;
    const step = () => {
      const t = Math.min(1, (performance.now() - revealAt) / INTRO_REVEAL_MS);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; // ゆっくり出て速く広がり、減速して収まる
      const r = 140 * e;
      const m = t >= 1 ? 'none' : `radial-gradient(circle at 50% 38%, #000 ${r.toFixed(1)}%, transparent ${(r + 15).toFixed(1)}%)`;
      im.style.maskImage = m;
      im.style.setProperty('-webkit-mask-image', m);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [revealAt]);
  const introDrawing = intro === 'lines' || (intro === 'reveal' && !linesOut); // 描いている間は START を受け付けない(タップ=飛ばす)
  const introBusy = intro === 'lines' || intro === 'wait'; // 色が入り始めるまで(曲・文字はここが明けてから)
  // 社長指示2026-10-27「色がついた直後からBGMは再生」: 色が乗り始めた瞬間(描き上げが無ければ出た瞬間)に1回だけ。
  const revealedRef = useRef(false);
  useEffect(() => {
    if (revealedRef.current || introBusy) return;
    // 親(App)の「タイトルは無音」の effect は子より後に走るので、1フレーム後に鳴らす(先に鳴らすと止められる)。
    const r = requestAnimationFrame(() => {
      if (revealedRef.current) return;
      revealedRef.current = true;
      onReveal?.();
    });
    return () => cancelAnimationFrame(r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [introBusy]);
  // 更新情報は「notice」フェーズを廃止し、常に'title'を基点に showNotice(表示中か)で重ねる形にする
  // (バッジから何度でも開き直せるようにするため)。既読版と現在の版が一致する時だけ最初から閉じておく。
  const alreadySeenThisVersion = useMemo(() => readNoticeSeenVersion() === __APP_VERSION__, []);
  const [showNotice, setShowNotice] = useState<boolean>(!alreadySeenThisVersion);
  // 更新情報もオープニングも上に無くなったら描き始める。
  useEffect(() => {
    if (intro === 'wait' && !showNotice && !openingActive) setIntro('lines');
  }, [intro, showNotice, openingActive]);

  // ★テストブリッジ(A)へ「更新情報モーダルが出ているか」を報告する。自動レビューはここで
  // OKを押す必要があるので、タイトルと区別が付かないと初見導線を通れない。
  // `?testbridge=1` が無ければ reportTestScreen は即returnする。
  useEffect(() => { reportTestScreen(showNotice && (intro === 'done' || intro === 'wait') ? 'updateModal' : 'title'); }, [showNotice, intro]);
  const [phase, setPhase] = useState<'title' | 'blackout' | 'loading'>('title');
  // OK(またはSTART経由の代行)が音声解禁+オープニング起動を1回だけ担うためのガード。
  const noticeHandledRef = useRef(false);
  const doneRef = useRef(false);
  // ローディング%表示(社長指示v0.25.1776)。購読は loading フェーズ中だけ(他フェーズを
  // バックグラウンド先読みの進捗で再描画しない)。更新はファイル完了ごと=毎フレームではない。
  const [loadPct, setLoadPct] = useState(0);
  useEffect(() => {
    if (phase !== 'loading') return;
    const update = () => setLoadPct(Math.round(getLoadProgress() * 100));
    update();
    return subscribeLoadProgress(update);
  }, [phase]);


  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone();
  };

  // 同意 → ポップアップを閉じるだけ(タイトルへ戻る)。
  // ★v0.25.4312(社長指示「勝手に始まるのやめて」): 以前は**初見の版だけ OK の直後にオープニングが始まっていた**。
  // 版を上げるたびに更新情報が出るので、OKを押しただけでゲームが始まってしまい、タイトル画面に用がある時
  // (タイトルのパネルを触る等)に必ず持っていかれた。**オープニングの起動は START タップ側へ一本化**する
  // (既読の版は元から tapStart が代行していた経路=そこに揃えただけ。音声解禁もSTARTというユーザー操作で行われる)。
  // ★2026-10-24(社長指示「オープニングはタイトルの前に持ってきて(更新情報の直後)」): 更新情報の OK の直後にオープニングを流し、
  // 終わればタイトルへ戻る(START からはもう流さない)。音声は OK のタップで解禁。版が既読で更新情報が出ない起動は、
  // タイトルより前に音を鳴らせるタップが無いので、従来どおり START でオープニングを流す。
  const agree = () => {
    if (!showNotice) return;
    playSfx('ui-select');
    writeNoticeSeenVersion(__APP_VERSION__);
    setShowNotice(false);
    if (!noticeHandledRef.current && onNoticeOk) {
      noticeHandledRef.current = true;
      onNoticeOk();
    }
  };

  // STARTタップ → 先に本物ローディング(完了待ち) → 完了したら暗転
  const tapStart = () => {
    if (phase !== 'title' || showNotice) return;
    // ポップアップを飛ばして起動した場合(既読版)、従来OKが担っていた音声解禁+オープニング起動を
    // ここで代行する(社長裁定: 経路は壊さない)。
    if (!noticeHandledRef.current) {
      noticeHandledRef.current = true;
      if (onNoticeOk) onNoticeOk(); else onStart();
    }
    playSfx('title-start');
    setPhase('loading');
    const startedAt = performance.now();
    const MIN_LOADING_MS = 900; // ロードが速すぎてもスピナーを一瞬は見せる
    void Promise.resolve(waitForAssets?.()).then(async () => {
      const remaining = MIN_LOADING_MS - (performance.now() - startedAt);
      if (remaining > 0) await new Promise(r => window.setTimeout(r, remaining));
      setPhase('blackout'); // ロード完了 → ゆっくり暗転へ
    });
  };

  const playDevice = usePlayDevice(); // 読み上げの言葉も今手にある物に合わせる(PC版 §11-6)
  const handleKey = (e: React.KeyboardEvent) => {
    // 中のボタン(更新情報の OK・カメラ・ニュース)で押した Enter/Space は、そのボタンに任せる(ここで止めると押せない・PC版 §11-5)
    if (e.target !== e.currentTarget) return;
    if ((e.key === 'Enter' || e.key === ' ') && phase === 'title') { e.preventDefault(); tapStart(); }
  };

  // 描き上げの間は更新情報を後ろへ回す(絵が乗り切ってから出す)。
  const noticeOpen = showNotice && (intro === 'done' || intro === 'wait');
  const heartbeatLine = SHOW_HEARTBEAT && phase === 'title' && !showNotice ? formatHeartbeat() : null;
  // パネルを開いている間は「どこをタップしても開始」を止める(スイッチを押し損ねてゲームが始まらないように)。
  const titleInteractive = phase === 'title' && !showNotice && intro === 'done';
  // タイトルの文字・ボタン類は描いている間は出さず、色が乗り始めてから遅れてにじみ出る。
  const uiOn = phase === 'title' && !showNotice && (intro === 'reveal' || intro === 'done');
  // オプション「撮影モード」: 版数・前回最後・モード札・クラッシュ診断の行(開発用)を隠す。
  const captureMode = useCaptureMode();
  // START が主役(先に・浮き上がって)、ほかは後から小さく(濃さだけ)。
  const startFade: React.CSSProperties | undefined = introRan ? { animation: 'info-rise 900ms cubic-bezier(0.16, 1, 0.3, 1) 600ms both' } : undefined;
  const uiFade: React.CSSProperties | undefined = introRan ? { animation: 'gacha-dim-in 600ms ease-out 1100ms both' } : undefined;

  // ★自動レビューの掴み手(TEST_HANDOFF/REQUEST-devbridge.md §D)。下の <div> に属性を足すだけ=見た目は不変。
  // `data-screen` は reportTestScreen と同じ出し分け(A の screenId と同じ値)。
  // `title-start` は「押す物」=このルート自身(タイトルは画面全体が開始ボタン=aria-labelしか名前が無かった)。
  return (
    <div
      onClick={titleInteractive ? tapStart : introDrawing ? endLines : undefined}
      onKeyDown={handleKey}
      role={titleInteractive ? 'button' : undefined}
      tabIndex={titleInteractive ? 0 : -1}
      aria-label={titleInteractive ? `${playDevice === 'mouse' ? 'クリック' : playDevice === 'pad' ? 'ボタン' : 'タップ'}して開始` : undefined}
      data-screen={noticeOpen ? 'updateModal' : 'title'}
      data-testid={titleInteractive ? 'title-start' : undefined}
      data-nav-default={titleInteractive ? '' : undefined} // パッドの A 1回で始まる(utils/menuNav・PC版 §11-5)
      data-nav-prompt-pos="left" // 操作の案内は左下(右下の NEWS を避ける)
      data-nav-screen="title" // メニュー操作の層(research/MENU_NAV.md)。枠(root)が決定の対象のまま、カーソルは START の文字(data-nav-anchor)に描く
      className="relative h-full w-full overflow-hidden bg-[#06070d] select-none outline-none"
      // メニュー操作のカーソル・案内の色はタイトルの紫を継ぐ(--nav-cursor-color / --nav-prompt-dim)
      style={{ cursor: titleInteractive ? 'pointer' : 'default', ['--nav-cursor-color' as string]: '#c9a3ff', ['--nav-prompt-dim' as string]: 'rgba(216,180,254,.6)' } as React.CSSProperties}
    >
      {/* 描き上げの間の闇に置く逆光の予感(読み込み待ちと区別がつくように)。色が乗ると退く。 */}
      {introRan && intro !== 'done' && intro !== 'wait' && (
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: 'radial-gradient(ellipse at 50% 40%, rgba(120,70,190,0.16), transparent 55%)',
            animation: 'gacha-dim-in 600ms ease-out both',
            opacity: intro === 'reveal' ? 0 : 1,
            transition: `opacity ${INTRO_REVEAL_MS}ms ease-out`,
          }}
        />
      )}
      <img
        ref={titleImgRef}
        src={assetUrl('backgrounds/title-the-one.png')}
        alt=""
        draggable={false}
        // PC の横長: 絵(1672×941=ほぼ16:9)を画面いっぱいに敷く(正方形に切ってから拡大するとロゴの上が切れる・research/PC_SUPPORT.md 段3)。
        className={TITLE_BOX_CLASS}
        style={{
          width: TITLE_BOX_WIDTH,
          // 描き上げ: 線画の間は隠す。色はマスク(上の rAF)で逆光の中心から広がり、寄りは線と同じ倍率で戻る。
          ...(!introRan ? {} : {
            opacity: intro === 'lines' || intro === 'wait' ? 0 : 1,
            scale: zoom.v,
            transformOrigin: '0 0', // 寄りの支点=画面の中心(線画と同じ・左へずれて戻らない)
            transition: `scale ${zoom.ms}ms ${INTRO_ZOOM_EASE}`,
          }),
        }}
      />
      {intro !== 'done' && intro !== 'wait' && <TitleLineIntro linesOut={linesOut} zoom={zoom} onEarly={startReveal} onEnd={endLines} />}
      {/* 色が来る瞬間、頭上の光の柱が先に灯る(120msで灯り500msで減衰)。 */}
      {introRan && revealAt !== null && intro !== 'done' && (
        <div className={TITLE_BOX_CLASS} style={{ width: TITLE_BOX_WIDTH }}>
          <div
            className="absolute left-1/2 top-0 h-[44%] w-[5%] -translate-x-1/2"
            style={{
              background: 'linear-gradient(to bottom, transparent, rgba(232,206,255,0.85) 55%, rgba(232,206,255,0.4) 85%, transparent)',
              filter: 'blur(6px)',
              mixBlendMode: 'screen',
              animation: 'title-pillar 620ms linear both',
            }}
          />
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/5 via-transparent to-black/60" />

      {/* バージョン表示: スタート画面(タイトル)の右上 */}
      {uiOn && !captureMode && (
        <span className="absolute top-3 right-3 px-2 py-0.5 text-[10px] tabular-nums text-purple-200/75" style={{ background: 'linear-gradient(95deg, rgba(9,8,14,0.7), rgba(9,8,14,0.15))', borderLeft: '2px solid rgba(168,85,247,0.7)', ...uiFade }}>
          v{__APP_VERSION__}
        </span>
      )}

      {/* ★前回の最後の状態(v0.25.4351・社長質問「落ちた時ってスタート押す画面の左下になにか出るの?」)。
          **出ていなかった**——この記録はゲーム中の左下にしか無く、落ちるとタイトルへ戻るので
          読む機会が無かった。落ちた直後に**最初に見る画面**がここなので、ここへ出す。
          記録が無い初回は何も出ない。 */}
      {uiOn && !captureMode && prevBeatText() && (
        <div className="absolute bottom-12 left-3 max-w-[calc(92vw/var(--hud-s,1))] pointer-events-none" style={uiFade}>
          <span className="px-2 py-1 text-[9px] leading-tight tabular-nums text-purple-200/55" style={{ fontFamily: 'var(--game-font), sans-serif' }}>
            前回最後 {prevBeatText()}
          </span>
        </div>
      )}

      {/* 現在モード表示(社長指示: パラメータ残留事故をその場で見抜く)。**掛かっている時だけ**出す
          ——通常プレイでは何も出ない。開発用の出撃メニューは bossmaker.html へ移した(v0.25.2862)。 */}
      {uiOn && !captureMode && LOADED_MODE.active && (
        <div className="absolute bottom-3 left-3" style={uiFade}>
          <span
            className="px-2 py-1 text-[10px] tracking-wider text-amber-300/90"
            style={{ background: 'rgba(120,53,15,0.35)', borderLeft: '2px solid rgba(251,191,36,0.7)' }}
          >
            {loadedModeLabel()}
          </span>
        </div>
      )}

      {/* 歴史年表(縦の時系列・各個人の軌跡)。ローディング中だけ全画面表示(社長指示v0.25.1653)。
          z-[35]=暗幕(z-30)より前面で白が沈まない / スピナー(z-40)は年表の更に前面に残す。 */}
      {phase === 'loading' && <ChronicleTimeline />}

      {/* クラッシュ診断: 前回セッション末尾の状態(社長報告のスマホ真っ白現象の手がかり用・読むだけ)。 */}
      {heartbeatLine && !captureMode && (
        <span className="absolute top-16 right-3 max-w-[calc(92vw/var(--hud-s,1))] px-2 py-0.5 text-[9px] tabular-nums text-purple-200/45" style={{ background: 'linear-gradient(95deg, rgba(9,8,14,0.6), rgba(9,8,14,0.1))', borderLeft: '2px solid rgba(168,85,247,0.4)' }}>
          {heartbeatLine}
        </span>
      )}

      {/* 更新情報(起動画面・最初に表示。社長指示: 毎回のアップデート内容をここに出す)。
          クリエイティブ監査第2回・第2手A-7: 同じ版の既読は全面ポップアップを出さず、
          下のバッジからの再オープンでもこの同じ内容を使う。 */}
      {noticeOpen && (
        <div data-nav-screen="changelog" data-nav-modal className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 px-4 py-6">
          <div className="relative flex max-h-full w-full max-w-md flex-col overflow-hidden" style={PANEL_STYLE}>
            {/* 続き下矢印+縁バウンス殺し(UI監査2026-08-29でNoBounceScrollerを展開。全件リストは必ずあふれる) */}
            <NoBounceScroller nav={{ 'data-nav-scroll': '' }} className="overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y no-scrollbar px-5 pt-5 pb-3 text-white/85" style={{ fontFamily: '"Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif' }}>
              <div className="flex items-center justify-between">
                {/* 見出し: 小さめ＋細い紫下線(FF7R風) */}
                <h2 className="pb-1 text-[13px] font-bold tracking-[0.18em] text-white gt-emboss" style={{ borderBottom: '1px solid rgba(168,85,247,0.6)' }}>
                  更新情報
                </h2>
                <span className="px-2 py-0.5 text-[10px] tabular-nums text-purple-200/70" style={{ fontFamily: 'var(--game-font), sans-serif' }}>v{__APP_VERSION__}</span>
              </div>
              {CHANGELOG.map(entry => (
                <div key={entry.version} className="mt-4">
                  <p className="text-[11px] tabular-nums text-purple-200/60" style={{ fontFamily: 'var(--game-font), sans-serif' }}>v{entry.version}</p>
                  <ul className="mt-1.5 space-y-2 text-[12.5px] leading-relaxed text-white/75">
                    {entry.items.map((item, i) => (
                      <li key={i}>・{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </NoBounceScroller>
            <div className="px-4 pb-4 pt-2 flex justify-center">
              {/* クリエイティブ監査第2回・第2手A-2: 主要ボタンは幅=文字幅(w-fullを外し中央寄せ)。 */}
              <Ff7rButton
                onClick={(e) => { e.stopPropagation(); agree(); }}
                ariaLabel="OK"
                testId="changelog-ok"
                navDefault
                navBack // B/Esc も OK と同じ(research/MENU_NAV.md)
                emphasis
                fade="both"
                paddingY="0.75rem"
              >
                OK
              </Ff7rButton>
            </div>
          </div>
        </div>
      )}

      {/* タイトル(the ONE): STARTタップ待機 */}
      {uiOn && (
        <div
          // PC の横長: 絵が全面なので下13%は人物の脚の間に刺さる → 足元の影の帯まで下げる(段3-2 クリエイティブ監査 #14)。
          className="absolute inset-x-0 flex flex-col items-center landscape:!bottom-[3%]"
          style={{ bottom: 'max(calc(env(safe-area-inset-bottom) + 12%), 13%)', ...startFade }}
        >
          {/* クリーンな START: 細い紫ヘアラインを上下に添えるだけ(発光は控えめ)。 */}
          <span className="h-[1px] w-28 sm:w-40" style={{ background: 'linear-gradient(90deg, transparent, rgba(168,85,247,0.7), transparent)' }} />
          <span
            data-nav-anchor // メニュー操作のカーソルは枠ではなくこの文字に描く
            data-nav-cursor="center" // 中央揃え=カーソルの線は中央から両端へ消える
            className="my-3 animate-pulse text-3xl font-bold tracking-[0.5em] text-white"
            style={{ textShadow: '0 0 10px rgba(168,85,247,0.5), 0 2px 8px rgba(0,0,0,0.7)' }}
          >
            START
          </span>
          <span className="h-[1px] w-28 sm:w-40" style={{ background: 'linear-gradient(90deg, transparent, rgba(168,85,247,0.7), transparent)' }} />
        </div>
      )}

      {/* 更新情報バッジ(クリエイティブ監査第2回・第2手A-7): 既読の版はここから開き直せる。
          文字だけ・琥珀の小ボタン(PixelIconは付けない=仕様指定どおり)。 */}
      {uiOn && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); playSfx('ui-select'); setShowNotice(true); }}
          className="absolute z-20 px-3 py-1 text-[10px] font-bold tracking-[0.18em] text-purple-200/80"
          style={{
            right: 'max(env(safe-area-inset-right), 12px)',
            bottom: 'max(calc(env(safe-area-inset-bottom) + 12px), 12px)',
            background: 'rgba(24,15,38,0.55)',
            borderLeft: '2px solid rgba(168,85,247,0.7)',
            clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 100%, 0 100%)',
            ...uiFade,
          }}
          aria-label="更新情報を開く"
        >
          NEWS
        </button>
      )}

      {/* 本物ローディング(START後・暗転の前に素材完了を待つ) */}
      {phase === 'loading' && (
        <>
          {/* 暗幕(z-30)=年表(z-35)の後面で背景を沈める。スピナー(z-40)=年表の更に前面・下端に残す。 */}
          <div className="pointer-events-none absolute inset-0 z-30 bg-black/55" />
          <div className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-end pb-[6%]">
            <div className="h-9 w-9 animate-spin rounded-full border-2 border-purple-400/20 border-t-purple-300/85" />
            <span className="mt-4 text-[11px] tracking-[0.34em] tabular-nums text-purple-200/55">LOADING… {loadPct}%</span>
          </div>
        </>
      )}

      {/* ゆっくり暗転(ロード完了後) → 暗転し切ったらメニューへ。 */}
      <div
        className="pointer-events-none absolute inset-0 z-40 bg-black"
        style={{
          opacity: phase === 'blackout' ? 1 : 0,
          transition: 'opacity 1000ms ease-in',
        }}
        onTransitionEnd={(e) => { if (e.propertyName === 'opacity' && phase === 'blackout') finish(); }}
      />
    </div>
  );
};

export default TitleScreen;
