// チュートリアルの操作説明ポップアップ(v0.25.1830・社長「よくあるポップアップでスクショがあって、
// 操作方法を説明してくれるやつ」の試作)。更新情報ダイアログと同じFF7R風パネル+Ff7rButton。
// 挿絵(art)は現状インラインSVG('move'=ドラッグ移動の図解)。実スクショ画像に差し替える場合は
// art部を <img> に置き換えるだけの構造にしてある。表示中はゲーム停止(showTutorialPopupがisPaused=true)。
import { usePlayDevice } from '../utils/inputDevice';
import { usePadKindActive } from '../utils/hudHints';
import { tutorialLinesFor } from '../data/tutorials';
import React, { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../store/gameStore';
import type { TutorialSlide } from '../data/tutorials';
import type { TutorialPopupPage } from '../store/gameStore';
import TutorialMedia from './TutorialMedia';
import { Ff7rButton } from './ff7r';

const PANEL_STYLE: React.CSSProperties = {
  background: 'linear-gradient(95deg, rgba(9,8,14,0.82) 0%, rgba(9,8,14,0.72) 50%, rgba(9,8,14,0.5) 100%)',
  borderLeft: '1px solid rgba(168,85,247,0.75)',
};

// 注釈(移動): 進行矢印+指のドラッグ軌跡。実画面スクショの上に重ねる(bg=なし)。
// shotが無い時のフォールバック(単体表示)では薄い下地を敷く。
const MoveArt: React.FC<{ overlay?: boolean }> = ({ overlay }) => (
  <svg viewBox="0 0 320 150" className={overlay ? 'pointer-events-none absolute inset-0 h-full w-full' : 'h-auto w-full'} preserveAspectRatio={overlay ? 'none' : undefined}>
    {!overlay && <rect x="0" y="0" width="320" height="150" fill="rgba(88,60,140,0.10)" />}
    {!overlay && (
      <>
        {/* キャラ(簡略・フォールバック時のみ。スクショ時は実プレイヤーが写っている) */}
        <circle cx="110" cy="62" r="10" fill="rgba(233,213,255,0.85)" />
        <rect x="102" y="72" width="16" height="22" rx="4" fill="rgba(233,213,255,0.7)" />
      </>
    )}
    {/* 進行方向の矢印 */}
    <line x1="132" y1="80" x2="196" y2="80" stroke="rgba(74,222,128,0.95)" strokeWidth="5" strokeLinecap="round" />
    <polygon points="214,80 193,69 193,91" fill="rgba(74,222,128,0.95)" />
    {/* 指のドラッグ軌跡(点線)+タッチ円 */}
    <path d="M 228 118 Q 252 108 272 92" fill="none" stroke="rgba(233,213,255,0.9)" strokeWidth="3.5" strokeDasharray="2 7" strokeLinecap="round" />
    <circle cx="228" cy="118" r="13" fill="none" stroke="rgba(233,213,255,0.95)" strokeWidth="2.5" />
    <circle cx="228" cy="118" r="5" fill="rgba(233,213,255,0.95)" />
  </svg>
);

const SlideMedia: React.FC<{ slide: TutorialSlide }> = ({ slide }) => {
  if (slide.img) {
    return (
      <div className="relative mt-4 aspect-[16/10] w-full overflow-hidden" style={{ border: '1px solid rgba(168,85,247,0.4)' }}>
        <TutorialMedia src={slide.img} className="absolute inset-0 h-full w-full object-cover" />
        {slide.art === 'move' && <MoveArt overlay />}
      </div>
    );
  }
  if (slide.art === 'move') return <div className="mt-4"><MoveArt /></div>;
  if (!slide.mediaPending) return null;
  return (
    <div
      className="relative mt-4 flex aspect-[16/10] w-full items-center justify-center overflow-hidden"
      style={{
        border: '1px solid rgba(168,85,247,0.28)',
        background: 'radial-gradient(circle at 50% 45%, rgba(168,85,247,0.16), rgba(10,8,16,0.78) 65%)',
      }}
    >
      <div className="absolute inset-x-[12%] top-1/2 h-px bg-purple-200/10" />
      <div className="absolute inset-y-[18%] left-1/2 w-px bg-purple-200/10" />
      <div className="relative text-center">
        <div className="text-[9px] font-semibold tracking-[0.28em] text-purple-200/35">NO FOOTAGE</div>
        <div className="mt-1 text-[10px] text-white/30">記録映像なし</div>
      </div>
    </div>
  );
};

// ── 続きのページ(台帳の next でつないだ説明・社長指示2026-11-29「クリティカルを2カードにする(良くある2ページ目)」) ──
// 1枚ずつ出し、送る時は「今のページが少し横へ流れて消える(加速)→次のページが反対側から流れて止まる(減速)」で入れ替える(慣性MUST)。
// 流れる幅は小さく(全幅を滑らせるカルーセルではない)=読んでいた所から目が離れない。
const PAGE_SHIFT_PX = 26;
const PAGE_OUT_MS = 150;
const PAGE_IN_MS = 240;
const PAGE_KEYFRAMES = `
@keyframes tp-page-out-next { from { opacity: 1; transform: translate3d(0,0,0) } to { opacity: 0; transform: translate3d(-${PAGE_SHIFT_PX}px,0,0) } }
@keyframes tp-page-in-next  { from { opacity: 0; transform: translate3d(${PAGE_SHIFT_PX}px,0,0) } to { opacity: 1; transform: translate3d(0,0,0) } }
@keyframes tp-page-out-prev { from { opacity: 1; transform: translate3d(0,0,0) } to { opacity: 0; transform: translate3d(${PAGE_SHIFT_PX}px,0,0) } }
@keyframes tp-page-in-prev  { from { opacity: 0; transform: translate3d(-${PAGE_SHIFT_PX}px,0,0) } to { opacity: 1; transform: translate3d(0,0,0) } }
`;
type PageTurn = { phase: 'out' | 'in'; dir: 1 | -1; to: number } | null;

const ChainPages: React.FC<{ pages: TutorialPopupPage[]; onClose: () => void }> = ({ pages, onClose }) => {
  const playDevice = usePlayDevice();
  const padKind = usePadKindActive() || 'xbox';
  const [page, setPage] = useState(0);
  const [turn, setTurn] = useState<PageTurn>(null);
  const touchStartX = useRef<number | null>(null);
  const last = page === pages.length - 1;

  const go = (to: number) => {
    if (turn || to === page || to < 0 || to > pages.length - 1) return; // 入れ替えの途中は受け付けない(二重送り防止)
    setTurn({ phase: 'out', dir: to > page ? 1 : -1, to });
  };
  const onAnimationEnd = () => {
    if (!turn) return;
    if (turn.phase === 'out') { setPage(turn.to); setTurn({ ...turn, phase: 'in' }); }
    else setTurn(null);
  };
  const finishSwipe = (endX: number) => {
    const startX = touchStartX.current;
    touchStartX.current = null;
    if (startX === null || Math.abs(endX - startX) < 42) return;
    go(endX < startX ? page + 1 : page - 1);
  };
  const animation = turn
    ? `tp-page-${turn.phase}-${turn.dir > 0 ? 'next' : 'prev'} ${turn.phase === 'out' ? PAGE_OUT_MS : PAGE_IN_MS}ms ${turn.phase === 'out' ? 'cubic-bezier(0.55,0,1,0.45)' : 'cubic-bezier(0,0.55,0.45,1)'} both`
    : undefined;

  return (
    <div className="relative flex max-h-[calc(100svh/var(--hud-s,1)-40px)] w-full max-w-sm flex-col overflow-hidden" style={PANEL_STYLE}>
      <style>{PAGE_KEYFRAMES}</style>
      <span className="pointer-events-none absolute right-5 top-[22px] text-[10px] tabular-nums tracking-[0.12em] text-white/35" aria-label={`${pages.length}ページ中${page + 1}ページ目`}>
        {page + 1} / {pages.length}
      </span>
      <div
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain touch-pan-y"
        onTouchStart={event => { touchStartX.current = event.touches[0]?.clientX ?? null; }}
        onTouchEnd={event => finishSwipe(event.changedTouches[0]?.clientX ?? 0)}
      >
        {/* 全ページを同じ升に重ねて置き、今のページだけを見せる=枠の高さは一番長いページで決まり、送っても枠が跳ねない。 */}
        <div className="grid">
          {pages.map((pg, i) => {
            const shown = i === page;
            return (
              <article
                key={i}
                className={`col-start-1 row-start-1 px-5 pb-3 pt-5 text-white/85 ${shown ? '' : 'invisible'}`}
                style={{ fontFamily: '"Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif', animation: shown ? animation : undefined }}
                onAnimationEnd={shown ? onAnimationEnd : undefined}
                aria-hidden={shown ? undefined : true}
                aria-live={shown ? 'polite' : undefined}
              >
                <h2 className="pr-10 text-[15px] font-bold tracking-[0.14em] text-white gt-emboss">{pg.title}</h2>
                <SlideMedia slide={{ title: pg.title, lines: [], art: pg.art, img: pg.img }} />
                <div className="mt-4 space-y-2 text-[12.5px] leading-[1.75] text-white/80">
                  {tutorialLinesFor(pg, playDevice, padKind).map((line, li) => <p key={li}>{line}</p>)}
                </div>
              </article>
            );
          })}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 px-4 pb-4 pt-2">
        {page > 0
          ? <Ff7rButton onClick={() => go(page - 1)} className="w-full opacity-70" ariaLabel="前のページ" navBack>戻る</Ff7rButton>
          : <div aria-hidden="true" />}
        <Ff7rButton
          onClick={() => { if (last) onClose(); else go(page + 1); }}
          className="w-full"
          ariaLabel={last ? 'チュートリアルを閉じる' : '次のページ'}
          emphasis
          navDefault
        >
          {last ? 'OK' : '次へ'}
        </Ff7rButton>
      </div>
    </div>
  );
};

const TutorialPopup: React.FC = () => {
  const popup = useGameStore(s => s.tutorialPopup); // ポップアップ本体のみ購読(開閉時だけ再描画)
  const playDevice = usePlayDevice(); // PC は今手にある物の言葉で(research/PC_SUPPORT.md §11-6)
  const padKind = usePadKindActive() || 'xbox'; // パッドの本文に差し込む刻印の系統
  const close = useGameStore(s => s.closeTutorialPopup);
  const [page, setPage] = useState(0);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => { setPage(0); }, [popup]);
  if (!popup) return null;
  if (popup.pages && popup.pages.length > 1) {
    return (
      <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 px-6 py-8">
        <ChainPages key={popup.pages.map(p => p.title).join('|')} pages={popup.pages} onClose={close} />
      </div>
    );
  }

  const slides: TutorialSlide[] = popup.slides?.length
    ? popup.slides
    : [{ title: popup.title, lines: tutorialLinesFor(popup, playDevice, padKind), art: popup.art, img: popup.img }];
  const multiple = slides.length > 1;
  const last = page === slides.length - 1;
  const go = (next: number) => setPage(Math.max(0, Math.min(slides.length - 1, next)));

  const finishSwipe = (endX: number) => {
    const startX = touchStartX.current;
    touchStartX.current = null;
    if (startX === null || Math.abs(endX - startX) < 42) return;
    go(endX < startX ? page + 1 : page - 1);
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 px-6 py-8">
      <div className="relative flex max-h-[calc(100svh/var(--hud-s,1)-40px)] w-full max-w-sm flex-col overflow-hidden" style={PANEL_STYLE}>
        <div className="px-5 pt-5 text-white/85" style={{ fontFamily: '"Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif' }}>
          {multiple && (
            <div className="flex items-center justify-between border-b border-purple-300/35 pb-1.5">
              <span className="text-[9px] font-semibold tracking-[0.22em] text-purple-200/55">{popup.title}</span>
              <span className="text-[10px] tabular-nums text-white/35">{page + 1} / {slides.length}</span>
            </div>
          )}
        </div>

        <div
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain touch-pan-y"
          onTouchStart={event => { touchStartX.current = event.touches[0]?.clientX ?? null; }}
          onTouchEnd={event => finishSwipe(event.changedTouches[0]?.clientX ?? 0)}
        >
          <div
            className="flex items-stretch transition-transform duration-300 ease-out"
            style={{ transform: `translate3d(-${page * 100}%, 0, 0)` }}
            aria-live="polite"
          >
            {slides.map((slide, index) => (
              <article key={`${slide.title}:${index}`} className="min-w-full px-5 pb-3 pt-3">
                <h2 className="text-[15px] font-bold tracking-[0.14em] text-white gt-emboss">
                  {slide.title}
                </h2>
                <SlideMedia slide={slide} />
                <div className="mt-4 space-y-2 text-[12.5px] leading-[1.75] text-white/80">
                  {slide.lines.map((line, lineIndex) => <p key={lineIndex}>{line}</p>)}
                </div>
              </article>
            ))}
          </div>
        </div>

        {multiple && (
          <div className="flex items-center justify-center gap-2 px-4 pb-1 pt-2" aria-label="チュートリアルページ">
            {slides.map((slide, index) => (
              <button
                type="button"
                key={slide.title}
                onClick={() => go(index)}
                aria-label={`${index + 1}ページ目 ${slide.title}`}
                aria-current={page === index ? 'step' : undefined}
                className={`h-1.5 transition-[width,background-color] duration-200 ${page === index ? 'w-6 bg-purple-200/80' : 'w-2 bg-white/15'}`}
              />
            ))}
          </div>
        )}

        <div className={`grid gap-2 px-4 pb-4 pt-2 ${multiple ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {multiple && (
            page > 0
              ? <Ff7rButton onClick={() => go(page - 1)} className="w-full" ariaLabel="前のページ">戻る</Ff7rButton>
              : <div aria-hidden="true" />
          )}
          <Ff7rButton
            onClick={() => { if (multiple && !last) go(page + 1); else close(); }}
            className="w-full"
            ariaLabel={multiple && !last ? '次のページ' : 'チュートリアルを閉じる'}
            emphasis
            navDefault
            navBack={!multiple} // 1枚だけの説明はキャンセル(B・Esc)でも閉じる。複数枚は B=前のページ(「戻る」)
          >
            {multiple && !last ? '次へ' : multiple ? 'はじめる' : 'OK'}
          </Ff7rButton>
        </div>
      </div>
    </div>
  );
};

export default TutorialPopup;
