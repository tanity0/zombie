// 武器の熟練度スキルの並び(research/WEAPON_SKILLS.md §4)。装備画面の銃の候補とポーズの所持銃で使い回す。
// 値は呼ぶ側が1回読んで渡す(この部品は store も保存も読まない=再描画を増やさない)。
// 解放済み=頭に熟練の金の細い印(1段目は1本・2段目は2本)+名前。未解放=名前を伏せて暗く沈め、解放の熟練度の数字だけ小さく添える。
// 効き方の印: 持っているだけで効く(held)=名前の後ろに金の小さな輪(線だけ)/ その銃の攻撃にだけ効く(gun)=無印。
// 説明は title に頼らない(スマホで出ない)。説明を出す画面(装備画面)は showDesc で名前の横に出す。
// 一時停止は onToggle を渡す: 名前が押せる行になり、押すとその下に説明が開く(もう一度で閉じる)。開いているのは呼ぶ側が1つだけ持つ。
//   並べ方(パッド/キーの十字移動)は呼ぶ側が外枠に data-nav-group を付けて menuNav に乗せる。
import React, { useLayoutEffect, useRef } from 'react';
import { MASTERY_GOLD } from '../utils/masteryView';
import type { WeaponSkillLabel } from '../utils/weaponSkills';
import type { WeaponSkillKey } from '../data/weaponSkills';

const HELD_NOTE = '持っているだけで効く';

const Mark: React.FC<{ tier: number }> = ({ tier }) => (
  <span aria-hidden className="mr-1 inline-flex shrink-0 gap-[2px] self-center">
    {Array.from({ length: tier }, (_, i) => (
      <span key={i} className="inline-block h-[8px] w-[2px]" style={{ background: MASTERY_GOLD }} />
    ))}
  </span>
);

/** 持っているだけで効く印: 金の小さな輪(線だけ)。名前の後ろに置く。 */
const HeldMark: React.FC = () => (
  <span
    role="img"
    aria-label={HELD_NOTE}
    className="ml-1 inline-block h-[6px] w-[6px] shrink-0 self-center rounded-full"
    style={{ border: `1px solid ${MASTERY_GOLD}`, opacity: 0.85 }}
  />
);

// 開閉の尺と曲線(高さと透明度を一緒に。開く=滑り出して長く減速 / 閉じる=少し溜めてから畳む)。
const OPEN_MS = 260;
const CLOSE_MS = 200;
const OPEN_EASE = 'cubic-bezier(.3,0,.2,1)';
const CLOSE_EASE = 'cubic-bezier(.45,0,.55,1)';

/** 説明の開閉の箱。開閉が変わった時だけ動く(Web Animations・途中で押し直しても今の高さから続ける)。 */
const ExpandPanel: React.FC<{ open: boolean; children: React.ReactNode }> = ({ open, children }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!mounted.current) {
      mounted.current = true;
      el.style.height = open ? 'auto' : '0px';
      el.style.opacity = open ? '1' : '0';
      return;
    }
    const fromH = el.getBoundingClientRect().height; // 動いている途中なら今の高さ
    const fromO = getComputedStyle(el).opacity;
    el.getAnimations?.().forEach(a => a.cancel());
    el.style.height = 'auto';
    const toH = open ? el.scrollHeight : 0;
    el.style.height = open ? 'auto' : '0px';
    el.style.opacity = open ? '1' : '0';
    el.animate?.(
      open
        ? [{ height: `${fromH}px`, opacity: fromO }, { height: `${toH}px`, opacity: 1 }]
        : [{ height: `${fromH}px`, opacity: fromO }, { height: '0px', opacity: 0 }],
      { duration: open ? OPEN_MS : CLOSE_MS, easing: open ? OPEN_EASE : CLOSE_EASE },
    );
  }, [open]);
  return (
    <div ref={ref} aria-hidden={!open} className="overflow-hidden" style={{ height: 0, opacity: 0 }}>
      {children}
    </div>
  );
};

export const WeaponSkillLines: React.FC<{
  skills: readonly WeaponSkillLabel[];
  showDesc?: boolean;
  className?: string;
  /** 一時停止: 今開いているスキル(この銃の物でなければ null)。 */
  openKey?: WeaponSkillKey | null;
  /** 一時停止: 名前を押した時(開く/閉じるの切り替えは呼ぶ側)。渡すと名前が押せる行になる。 */
  onToggle?: (key: WeaponSkillKey) => void;
}> = ({ skills, showDesc = false, className = '', openKey = null, onToggle }) => {
  if (skills.length === 0) return null;
  return (
    <span className={`flex flex-col text-[10px] leading-snug ${className}`}>
      {skills.map((s, i) => {
        if (!s.unlocked) {
          return (
            <span key={s.key} className="inline-flex items-baseline text-white/20" aria-label={`熟練度${s.unlockLevel}で解放`}>
              <span aria-hidden className="tracking-[0.2em]">———</span>
              <span className="ml-1 text-[9px] tabular-nums text-white/30">{s.unlockLevel}</span>
            </span>
          );
        }
        const held = s.kind === 'held';
        if (onToggle) {
          const open = openKey === s.key;
          return (
            <span key={s.key} className="block">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => onToggle(s.key)}
                className={`flex w-full items-baseline py-0.5 text-left transition-colors duration-200 ${open ? 'text-white' : 'text-white/85'}`}
              >
                <Mark tier={i + 1} />{s.name}{held && <HeldMark />}
              </button>
              <ExpandPanel open={open}>
                <span className="block pb-1 pl-2.5">
                  {held && <span className="block text-[9px] tracking-[0.08em]" style={{ color: MASTERY_GOLD, opacity: 0.8 }}>{HELD_NOTE}</span>}
                  <span className="block text-white/55">{s.desc}</span>
                </span>
              </ExpandPanel>
            </span>
          );
        }
        return (
          <span key={s.key} className="block">
            <span className="inline-flex items-baseline text-white/85"><Mark tier={i + 1} />{s.name}{held && <HeldMark />}</span>
            {showDesc && (
              <span className="ml-1.5 text-white/45">
                {held && <span className="mr-1 text-[9px]" style={{ color: MASTERY_GOLD, opacity: 0.8 }}>{HELD_NOTE}</span>}
                {s.desc}
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
};
