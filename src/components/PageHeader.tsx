import React, { useRef } from 'react';
import { playSfx } from '../audio/audioManager';
import './pageHeader.css';

// 画面の見出しの部品(research/UIUX_PROPOSAL.md P5「戻るの型を1つに」)。
// 左=「‹ 戻る」と縦線 / 真ん中=明朝の題字と英字の小注記 / 右=空ける。作戦室の外の全画面がこの1つを使う
// (装備・強化・開発施設・資料室・守護霊・変異体対策室・オプション・作戦地域・任務詳細・ロール選択・排出一覧・射撃練習場)。
// - 戻るの音(ui-back)はここで鳴らす=呼び出し側は鳴らさない。押した時の動き(慣性)も1つ(pageHeader.css)。
// - overlay: 絵を全面に敷く画面(ロール選択・射撃練習場)用。同じ形のまま、帯の地だけ絵へ溶ける暗いグラデにする。
// - isolate: 下の画面全体が押せる場面(射撃練習場=どこを押しても撃つ)で、見出しのタップを下へ渡さない。
// - 音のボタンは置かない(作戦室の下段・オプション・一時停止に在る)。

/** 左の戻る(見出しの外で使う時=入れ子の一覧へ戻る等も、同じ形・同じ動き)。 */
// ★指で押した時は「指を離した瞬間」に戻る(社長報告2026-12-02「横持ちの戻るが反応しない」)。
//   実機の記録(?tapdebug=1)で、指の押す/離すは「戻る」に届いているのに、ブラウザが最後のクリックを出していなかった
//   (iPhone 系の Safari・横持ち。押した間の沈み込みの動きがある部品で起きる)。クリック待ちをやめ、指が離れた所が
//   ボタンの上で、ほとんど動いていなければ(=なぞってスクロールしたのではない)その場で戻る。
//   離した時に preventDefault=後から来るクリックを止める(戻った先の画面の同じ位置を二度押ししない)。
//   マウス・キー・パッド(menuNav の .click())は従来どおり onClick。
const TAP_SLOP_PX = 12;
export const BackButton: React.FC<{ onBack: () => void; label?: string; className?: string }> = ({ onBack, label = '戻る', className }) => {
  const start = useRef<{ x: number; y: number } | null>(null);
  const firedAt = useRef(0);
  const fire = () => { playSfx('ui-back'); onBack(); };
  return (
    <button
      type="button"
      className={`page-hdr-back${className ? ` ${className}` : ''}`}
      aria-label={label}
      data-nav-back
      onTouchStart={e => { const t = e.touches[0]; start.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null; }}
      onTouchCancel={() => { start.current = null; }}
      onTouchEnd={e => {
        const s = start.current; start.current = null;
        const t = e.changedTouches[0];
        if (!s || !t) return;
        if (Math.hypot(t.clientX - s.x, t.clientY - s.y) > TAP_SLOP_PX) return; // なぞった=押していない
        const r = e.currentTarget.getBoundingClientRect();
        if (t.clientX < r.left || t.clientX > r.right || t.clientY < r.top || t.clientY > r.bottom) return; // ボタンの外で離した
        if (e.cancelable) e.preventDefault(); // 後から来るクリックを止める
        firedAt.current = performance.now();
        fire();
      }}
      onClick={() => { if (performance.now() - firedAt.current < 700) return; fire(); }} // 止め損ねたクリックで二度戻らない
    >
      <span className="page-hdr-chev" aria-hidden><i /></span>
      <span className="page-hdr-label">{label}</span>
    </button>
  );
};

const PageHeader: React.FC<{
  title: string;
  /** 英字の小注記(LOADOUT 等)。題字の下に添えるだけ。 */
  en?: string;
  /** 題字の下の短い一言(その画面で知っておくべき事だけ。無ければ出さない)。英字の注記と同じ1行に並べる=見出しの高さは変えない。 */
  note?: string;
  /** 中身に名前がある画面(任務詳細・作戦地域)。題字を小さな札に落とし、主役を中身の地名へ譲る。 */
  quiet?: boolean;
  onBack?: () => void;
  overlay?: boolean;
  isolate?: boolean;
  sticky?: boolean;
}> = ({ title, en, note, quiet, onBack, overlay, isolate, sticky = true }) => (
  <header
    className={`page-hdr${overlay ? ' is-overlay' : ''}${sticky && !overlay ? ' is-sticky' : ''}${quiet ? ' is-quiet' : ''}`}
    onClick={isolate ? e => e.stopPropagation() : undefined}
    onPointerDown={isolate ? e => e.stopPropagation() : undefined}
  >
    {/* 中の箱: 横長(PC)では全画面で同じ幅にそろえる(=「戻る」の x が画面ごとにずれない)。縦持ちは帯いっぱい。 */}
    <div className="page-hdr-in">
      {onBack ? <BackButton onBack={onBack} /> : <span className="page-hdr-back is-empty" aria-hidden />}
      <span className="page-hdr-rule" aria-hidden />
      <div className="page-hdr-title">
        <h1 className="type-world">{title}</h1>
        {(en || note) && (
          <div className="page-hdr-sub">
            {en && <span className="page-hdr-en type-note">{en}</span>}
            {note && <span className="page-hdr-note">{note}</span>}
          </div>
        )}
      </div>
    </div>
  </header>
);

export default PageHeader;
