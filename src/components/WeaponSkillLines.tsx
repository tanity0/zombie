// 武器の熟練度スキルの並び(research/WEAPON_SKILLS.md §4)。装備画面の銃の候補とポーズの所持銃で使い回す。
// 値は呼ぶ側が1回読んで渡す(この部品は store も保存も読まない=再描画を増やさない)。
// 解放済み=頭に熟練の金の細い印(1段目は1本・2段目は2本)+名前。未解放=名前を伏せて暗く沈め、解放の熟練度の数字だけ小さく添える。
// 説明は title に頼らない(スマホで出ない)。説明を出す画面(装備画面)は showDesc で名前の下に出す。
import React from 'react';
import { MASTERY_GOLD } from '../utils/masteryView';
import type { WeaponSkillLabel } from '../utils/weaponSkills';

const Mark: React.FC<{ tier: number }> = ({ tier }) => (
  <span aria-hidden className="mr-1 inline-flex shrink-0 gap-[2px] self-center">
    {Array.from({ length: tier }, (_, i) => (
      <span key={i} className="inline-block h-[8px] w-[2px]" style={{ background: MASTERY_GOLD }} />
    ))}
  </span>
);

export const WeaponSkillLines: React.FC<{ skills: readonly WeaponSkillLabel[]; showDesc?: boolean; className?: string }> = ({ skills, showDesc = false, className = '' }) => {
  if (skills.length === 0) return null;
  return (
    <span className={`flex flex-col text-[10px] leading-snug ${className}`}>
      {skills.map((s, i) => (s.unlocked
        ? (
          <span key={s.key} className="block">
            <span className="inline-flex items-baseline text-white/85"><Mark tier={i + 1} />{s.name}</span>
            {showDesc && <span className="ml-1.5 text-white/45">{s.desc}</span>}
          </span>
        )
        : (
          <span key={s.key} className="inline-flex items-baseline text-white/20" aria-label={`熟練度${s.unlockLevel}で解放`}>
            <span aria-hidden className="tracking-[0.2em]">———</span>
            <span className="ml-1 text-[9px] tabular-nums text-white/30">{s.unlockLevel}</span>
          </span>
        )))}
    </span>
  );
};
