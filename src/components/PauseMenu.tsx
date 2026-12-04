import React, { useEffect, useState } from 'react';
import { keyIdOf } from '../hooks/useGameControls';
import { playSfx } from '../audio/audioManager';
import { Ff7rButton } from './ff7r';
import { setAudioMuted } from '../audio/audioManager';
import { useAudioMuted } from '../hooks/useAudioMuted';
import { useGameStore, subWeaponDisplayName } from '../store/gameStore';
import { CHARACTER_CLASSES, SKILLS, skillDescForLevel } from '../data/campaign';
import { subWeaponBlurb } from '../data/subWeaponBlurbs';
import { formatTime } from '../utils/renderUtils';
import { PauseBossRoster } from './PauseBossRoster'; // 出現したボスの一覧(社長指示2026-11-09)
import { PauseMap, type PauseMapData } from './PauseMap'; // ★B2 一時停止の地図(research/THEONE_ROUND2.md §2)
import { mapThreatSightings } from '../utils/mapSightings'; // §2-3 出会ったボス級・宿敵
import { pauseMapFaceOf } from '../utils/pauseMapFaces'; // 脅威の印をボスの顔に(作戦室の地図と同じ頭の切り抜き)
import { currentRoute } from '../utils/runRoutes'; // §2-6 今回歩いた道
import { getRunPois, isPoiRevealed } from '../world/pois';
import { getSelectedStageId } from '../data/progress';
import { isPracticeRun } from '../utils/bossPractice';
import { isFeelLabRun, requestFeelLabBoss } from '../utils/feelLabRuntime'; // FEEL_LAB
import { isWeaknessLabRun } from '../utils/bossPractice'; // WEAKNESS_LAB
import { WEAK_LAB_GUN_KEYS, requestWeaknessLabGun, weakLabGunName } from '../utils/weaknessLabTick'; // WEAKNESS_LAB
import { isGauntletRun } from '../utils/gauntletMode';
import { sortieBossRoster, type SortieBoss } from '../utils/sortieBossRoster';
import { appearedOnly } from '../utils/bossAppearances';
import { hasEncounteredBoss } from '../utils/bossEncounter';
import { isUnlockAllOn } from '../utils/unlockAll'; // 開発用「すべて解放」中は「?」にしない(遭遇記録は書き換えない)
import { loadHeroAscended } from '../utils/heroAscended';
import { currentPlayDevice, currentPadKind } from '../utils/inputDevice';
import { pauseResumeHint, pauseResumePadStyle, hudGlyph, usePadKindActive, useWindowLandscape } from '../utils/hudHints';
import { HudKey } from './HudKey'; // ボタン札の部品(research/PC_SUPPORT.md §14)
// 熟練度の段階の札(research/MASTERY.md §6-3)。保存の値を開いた時に1回だけ読む。
import { loadMastery } from '../utils/mastery';
import { masteryBadgeOf, masteryKeyOfGun, masteryKeyOfMelee } from '../utils/masteryView';
import { MasteryTag } from './MasteryBadge';
import { WeaponSkillLines } from './WeaponSkillLines'; // 武器の熟練度スキル(research/WEAPON_SKILLS.md §4)
import { weaponSkillLabelsForRun } from '../utils/weaponSkills';
import type { WeaponSkillKey } from '../data/weaponSkills';

// ★B2: 地図を出すステージ=区域の輪と拠点があるステージだけ(研究所・洋館の通路・訓練・EX・ステージ7は出さない)。ボスメーカー/1対1も出さない。
const PAUSE_MAP_STAGES = new Set(['stage-1', 'stage-3', 'stage-4', 'stage-5']);
const readPauseMap = (): PauseMapData | null => {
  const s = useGameStore.getState();
  // 練習枠(bossPractice)は getSelectedStageId が枠の stageId を返すので、練習/計測路/ボスメーカーは別に見る(検収品質監査 C-3)。
  if (s.corridorMode || s.stageTheme === 'lab' || s.bossMaker.active || isPracticeRun() || isGauntletRun() || !PAUSE_MAP_STAGES.has(getSelectedStageId())) return null;
  const p = s.player;
  const pois = getRunPois(s.hiddenBoss, [
    { kind: 'hospital', pos: s.hospital }, { kind: 'armory', pos: s.armory }, { kind: 'police', pos: s.police },
    // 武将の祠(取った祠は出さない=寄り道の「取り終えたら消す」と同じ)。
    // 武将の祠は地図に出さない(社長指示2026-11-05「武将の祠はマークに出さない」)。
  ]).filter(q => isPoiRevealed(q, s.baseSites));
  const taken: Partial<Record<PauseMapData['pois'][number]['kind'], boolean>> = {
    shrine: false,
    hospital: s.hospitalTaken, armory: s.armoryTaken, police: s.policeTaken, boss: s.hiddenBossDefeated,
  };
  return {
    player: { x: p.x + p.width / 2, y: p.y + p.height / 2, dirX: p.lastDirection?.x ?? 1, dirY: p.lastDirection?.y ?? 0 },
    bases: s.baseSites.filter(b => !b.loop1Hidden).map(b => ({ x: b.x, y: b.y, captured: b.status === 'captured' })), // 1周目は西の拠点だけ(STAGE1_FIRST_LOOP.md §7.6 C)
    // 取り終えた寄り道(裏ボスは討伐済み)は地図から消す(社長 2026-10-17「取り終えたら消していいよ」)。
    route: currentRoute(), // §2-6 今回歩いた道(線ごと・開いた時の写し)
    pois: pois.filter(q => !(taken[q.kind] ?? false)).map(q => ({ x: q.x, y: q.y, kind: q.kind })),
    // §2-3: ボス級(強個体を除く)と宿敵のうち、この出撃で一度画面に映った物。一覧に居れば今の位置、居なければ最後に見えていた位置
    // (社長指示2026-11-09「一度1プレイ内で出会ったボスはマップ上に表示し続けて」)。倒した物は出さない。
    // 城ボスの急降下の溜め(g-dive-windup)は場外へ座標を退避しているので、その間は最後の位置(縮尺も跳ぶ・品質監査 A-2)。
    // 顔の表(BOSS_HEAD_CROPS)に絵があるボスは顔で出す(社長指示2026-11-16「一時停止メニューのマップに載ってるボス位置もボスアイコンにして」)。無い物は今の菱形。
    threats: mapThreatSightings(s.enemies).map(t => { const face = pauseMapFaceOf(t, getSelectedStageId()); return face ? { x: t.x, y: t.y, face } : { x: t.x, y: t.y }; }),
  };
};

// 出現したボスの一覧(社長指示2026-11-09「ステージスタート時のボス表示は出さない。一時停止に出す。そのプレイ中に出現してるボスのみ。
// 一度も出会ってなければ ?表示」)。このステージで出会い得るボスのうち、この出撃で盤上に出た物だけ。端末で出会い済みなら絵と名前、まだなら「?」。
// 練習・計測路・ボスメーカーは「ステージ」の意味が違うので出さない。開いた時の1回読み。
const readPauseBosses = (): SortieBoss[] => {
  const s = useGameStore.getState();
  if (s.corridorMode || s.bossMaker.active || isPracticeRun() || isGauntletRun()) return [];
  return appearedOnly(sortieBossRoster(getSelectedStageId(), k => hasEncounteredBoss(k) || isUnlockAllOn(), { heroAscended: loadHeroAscended() }));
};

// 一時停止の左の列の「音」の行。押すたびに あり/なし が入れ替わる(押した音は鳴らさない=黙らせる行が鳴るのは逆・MuteButton と同じ)。
const PauseSoundRow: React.FC = () => {
  const muted = useAudioMuted();
  return (
    <button
      type="button"
      aria-pressed={muted}
      aria-label={muted ? '音を戻す' : '音を消す'}
      onClick={() => setAudioMuted(!muted)}
      className="pause-sound-row"
    >
      <span>ミュート</span>
      <span className={muted ? '' : 'is-off'}>{muted ? 'ON' : 'OFF'}</span>
    </button>
  );
};

interface PauseMenuProps {
  onResume: () => void;
  onQuit: () => void;
}

// キーボード案内は、キーボードのある端末だけに出す(縦持ちスマホに「ESC / P」を出さない)。
const hasFinePointer = (): boolean => {
  try { return typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches; } catch { return false; }
};

// クリエイティブ監査第2回・第2手A-6(research/CREATIVE_AUDIT_2026-09-11.md・社長裁定):
// 「戦況付きの全画面メニュー」。左=続ける/メニューに戻る(幅は文字幅)、右=経過時間・残りの敵・部隊。
// 値はポーズ中は進行が止まっているため、開いた時(マウント時)に useGameStore.getState() を1回だけ読む
// (購読しない=このコンポーネントは毎フレーム再描画されない)。
// 「残りの敵」の分母・分子は GameHUD 側(SubquestHud.tsx)の既存の出し方
// `${Math.min(r.progress, r.target)}/${r.target}` をそのまま再利用する(数字の意味を変えない)。
const readPauseSnapshot = () => {
  const s = useGameStore.getState();
  const classInfo = CHARACTER_CLASSES.find(c => c.id === s.player.characterClass);
  const meleeWeapon = s.player.weapons.find(w => w.isMelee);
  const mastery = loadMastery(meleeWeapon?.key ?? null);
  return {
    map: readPauseMap(),
    bosses: readPauseBosses(),
    gameTimeSec: Math.floor(s.gameTime / 1000),
    subquests: s.subquests,
    playerName: classInfo?.name ?? 'プレイヤー',
    playerHealth: s.player.health,
    playerMaxHealth: Math.max(1, s.player.maxHealth),
    // 装備(社長指示v0.25.4236「護衛はいらない。代わりに装備とスキル一覧とサブウェポン情報」): 値は開いた時の1回読み。
    guns: s.player.weapons.filter(w => !w.isMelee).map(w => ({
      id: w.id, name: w.name, active: w.id === s.player.activeWeaponId,
      mastery: masteryBadgeOf(masteryKeyOfGun(w.key), mastery), // 熟練度: 銃ごと(武器ごと)。PHILLガンは最初から MAX
      skills: weaponSkillLabelsForRun(w.key, s.player), // 武器の熟練度スキル: この出撃で効いている物(焼いた値)
    })),
    melee: meleeWeapon?.name ?? null,
    meleeMastery: masteryBadgeOf(masteryKeyOfMelee(meleeWeapon?.key), mastery), // 熟練度: 装備している近接武器(ナイフ毎)
    classSkillName: classInfo?.name ?? '',
    classSkillDesc: classInfo?.charSkillDesc ?? '',
    // スキル=この出撃で積んだ受動スキル(runBuild)と現在Lv。説明は現在Lvに即した既存の文(skillDescForLevel)。
    skills: s.runBuild.map(k => ({ key: k, name: SKILLS[k].name, level: s.player.skillLevels?.[k] ?? 1 })),
    // サブウェポン=HUDと同じ並び(村雨を持っていれば刀は出さない=同一系統)。
    subWeapons: s.player.subWeapons
      .filter(k => !(k === 'katana' && s.player.subWeapons.includes('murasame')))
      .map(k => {
        // 一言: 職の固有サブ(例: ヘビーガンナーの手榴弾)は職データの説明、それ以外は棚の台帳。台帳に無い物は説明を出さない
        // (台帳の既定値「未解放」は棚の空き枡用の語で、装備中の物には当たらない)。
        const b = subWeaponBlurb(k, currentPlayDevice(), currentPadKind()); // 操作の言葉は今手にある物(開いた時の1回読み・research/PC_SUPPORT.md §11-6)
        const blurb = classInfo?.skillKey === k ? classInfo.skillDesc : (b === '未解放' ? '' : b);
        return { key: k, name: subWeaponDisplayName(k), level: s.player.subWeaponLevels[k] ?? 1, blurb };
      }),
  };
};

const PauseMenu: React.FC<PauseMenuProps> = ({ onResume, onQuit }) => {
  // 開いた時に1回だけ読む(state化はするがsetterは使わない=以後は不変のスナップショット)。
  const [snap] = useState(readPauseSnapshot);
  // 武器の熟練度スキル: 説明が開いている物(`銃のid|スキル`)。一度に開くのは1つだけ。押した時だけ変わる(毎フレームの再描画なし)。
  const [openSkill, setOpenSkill] = useState<string | null>(null);
  const toggleSkill = (gunId: string, key: WeaponSkillKey) => {
    const id = `${gunId}|${key}`;
    const closing = openSkill === id;
    playSfx(closing ? 'ui-back' : 'ui-select');
    setOpenSkill(closing ? null : id);
  };
  // 再開の案内は今遊んでいる機器で(パッドで遊んでいる人に ESC / P を出さない)。
  // キーボード=下の1行「ESC / P でも再開」(今どおり)/ パッド=「続ける」の右に一時停止のボタンの札(系統ごと)を出し、下の1行は出さない。
  const padKind = usePadKindActive();
  const landscape = useWindowLandscape();
  const resumeHint = pauseResumeHint(padKind !== '', hasFinePointer());
  const resumePad = pauseResumePadStyle(padKind, hasFinePointer(), landscape);

  // Ensure pause menu handles events correctly
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (keyIdOf(e) === 'escape' || keyIdOf(e) === 'p') { // 物理キー(日本語入力オンでも P が効く・§11-3)
        if (e.repeat) return; // 長押しのリピートでは再開しない(Game 側と同じ)
        onResume();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onResume]);

  // Stop any existing touch events from propagating to the game
  const preventTouchEvent = (e: React.TouchEvent) => {
    e.stopPropagation();
  };

  const hpFrac = Math.max(0, Math.min(1, snap.playerHealth / snap.playerMaxHealth));

  return (
    <div
      data-nav-screen="pause"
      data-nav-prompt-back="再開" // 案内の B=再開。Esc/B は従来どおり Game/PauseMenu が受け持つ(data-nav-back は付けない・research/MENU_NAV.md v3 C-7)
      className="fixed inset-0 z-50 flex items-stretch justify-center"
      style={{ background: 'rgba(11, 11, 18, 0.6)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' }}
      onTouchStart={preventTouchEvent}
      onTouchMove={preventTouchEvent}
      onTouchEnd={preventTouchEvent}
    >
      {/* PC の横長(research/PC_SUPPORT.md 段3): 全面のまま、左にボタンの帯を寄せ、右の戦況は幅を絞る(全幅に間延びさせない・
          中央のカードの汎用ダイアログにもしない=クリエイティブ監査 #5)。縦持ちは従来どおり。 */}
      <div className="glass-panel command-panel rounded-none w-full h-full overflow-hidden flex flex-col justify-center landscape:pl-16">
        <div className="px-5 pt-4 pb-2">
          <div className="text-[13px] font-semibold tracking-[0.14em] text-white/70 gt-emboss">一時停止</div>
        </div>
        <div className="px-5 pb-5 grid grid-cols-[auto_1px_minmax(0,1fr)] landscape:grid-cols-[280px_1px_minmax(0,520px)] landscape:gap-x-10 gap-x-5 gap-y-4">
          {/* 左: メニュー(幅は文字幅・2本を同じ幅に揃える)。
              クリエイティブ監査第2回・第2手 B-6: grid+self-start/content-start=右列の高さに引かれない
              (flex-colのままだと親グリッドの行高にstretchされ「続ける」が縦に伸びる)。 */}
          <div data-nav-group="pause" data-nav-kind="list" className="grid gap-2 self-start content-start">
            <Ff7rButton onClick={() => { playSfx('ui-select'); onResume(); }} emphasis fade="both" paddingY="0.8rem" navDefault>
              続ける
              {resumePad && <HudKey key={resumePad} hint={resumePad} glyph={hudGlyph(resumePad, 'pause', false)} className="hud-key--menu" />}
            </Ff7rButton>
            {/* 出撃を捨てる不可逆の決定=「戻る」音ではない(B-15)。 */}
            <Ff7rButton onClick={() => { playSfx('ui-select'); onQuit(); }} fade="both" paddingY="0.8rem">
              メニューに戻る
            </Ff7rButton>
            {/* FEEL_LAB 手触り実験室だけ: 城のボス1を自機の横へ1体呼ぶ(カメラワークの見せ場/傾き/ピント送りを試すため)。出ている間は呼ばない。 */}
            {isFeelLabRun() && (() => {
              const out = useGameStore.getState().enemies.some(e => e.type === 'giantbat' && e.health > 0 && e.corpseUntil === undefined); // 開いた時の1回読み(購読しない)
              return (
                <Ff7rButton testId="feellab-boss" onClick={() => { playSfx(out ? 'ui-back' : 'ui-select'); if (!out) { requestFeelLabBoss(); onResume(); } }} fade="both" paddingY="0.8rem">
                  {out ? '城のボス1は出ています' : '城のボス1を呼ぶ'}
                </Ff7rButton>
              );
            })()}
            {/* WEAKNESS_LAB 弱点実験室だけ: 全部の銃から持ち替える(選ぶと再開。装備・入手の記録には書かない)。開発用の部屋=見た目は最小限。 */}
            {isWeaknessLabRun() && (() => {
              const cur = useGameStore.getState().player.weapons.find(w => !w.isMelee)?.key; // 開いた時の1回読み(購読しない)
              return (
                <div className="grid grid-cols-2 gap-1 max-h-[46vh] overflow-y-auto no-scrollbar" data-testid="weaklab-guns">
                  {WEAK_LAB_GUN_KEYS.map(k => (
                    <button key={k} type="button" data-testid={`weaklab-gun-${k}`}
                      className={`px-2 py-1 text-left text-[10px] border ${k === cur ? 'border-white/60 text-white' : 'border-white/10 text-white/60'}`}
                      onClick={() => { playSfx('ui-select'); requestWeaknessLabGun(k); onResume(); }}>
                      {weakLabGunName(k)}
                    </button>
                  ))}
                </div>
              );
            })()}
            {/* 音を消す/戻す(社長指示2026-11-08・research/UIUX_PROPOSAL.md P2): ゲーム中の HUD には常駐させず、ここに文字の行で並べる。
                状態はオプションの「ミュート」・他の画面の音のボタンと同じ1つ(setAudioMuted)。 */}
            <PauseSoundRow />
            {resumeHint && <p className="mt-1 text-[11px] text-white/50">
              {resumeHint}
            </p>}
          </div>

          {/* 紫を光として使う(B-3): 無彩色の区切り線ではなく --menu-line。 */}
          <div className="block bg-[var(--menu-line)]" />

          {/* 右: 戦況(開いた時点の値・1回読み)。 */}
          <div data-nav-scroll className="min-w-0 flex flex-col gap-3 text-[11px] max-h-[calc(78vh/var(--hud-s,1))] overflow-y-auto no-scrollbar">
            {/* ★B2 地図(research/THEONE_ROUND2.md §2): 開いた時の1回読み。凡例は作戦室の地図と同じ。見出しは付けない(地図は見れば地図。
                作戦室と同じく中のタグ「DEPTH — 区域名」が見出しを兼ねる=二重見出しにしない・検収クリエイティブ監査)。 */}
            {snap.map && <PauseMap data={snap.map} />}
            <div className="flex items-center justify-between">
              <span className="tracking-[0.16em] text-white/35">経過時間</span>
              <span className="text-[20px] font-semibold tabular-nums text-white/90">{formatTime(snap.gameTimeSec)}</span>
            </div>

            <PauseBossRoster roster={snap.bosses} />

            {snap.subquests.length > 0 && (
              <div>
                <div className="mb-1 tracking-[0.16em] text-white/35">討伐</div>
                <div className="flex flex-col gap-1">
                  {snap.subquests.map(r => (
                    <div key={r.id} className="flex items-center justify-between">
                      <span className={r.done ? 'text-emerald-300/70' : 'text-white/70'}>{r.shortLabel}</span>
                      <span className="text-[13px] tabular-nums text-white/85">{Math.min(r.progress, r.target)}/{r.target}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between text-white/75">
                <span>{snap.playerName}</span>
                <span className="text-[10px] tabular-nums text-white/45">{Math.round(snap.playerHealth)}/{Math.round(snap.playerMaxHealth)}</span>
              </div>
              <div className="mt-1 h-1 w-full bg-white/10">
                <div className="h-full bg-[var(--menu-accent,#ffb340)]" style={{ width: `${hpFrac * 100}%` }} />
              </div>
            </div>

            {/* 装備: 銃(●=いま手にしている)と近接。名前だけ・数値は出さない(HUDの弾数と二重にしない)。 */}
            <div>
              <div className="mb-1 tracking-[0.16em] text-white/35">装備</div>
              {/* スキル名の行はパッド/キーの十字移動の対象(1本の縦の並び)。 */}
              <div data-nav-group="pause-weapon-skills" data-nav-kind="list" className="flex flex-col gap-0.5">
                {snap.guns.map(g => (
                  <div key={g.id}>
                    <div className={`flex items-center gap-1.5 ${g.active ? 'text-white/90' : 'text-white/50'}`}>
                      <span className={`inline-block h-1.5 w-1.5 ${g.active ? 'bg-[var(--menu-accent,#ffb340)]' : 'ui-dim-bg'}`} />
                      <span className="min-w-0 truncate">{g.name}</span>
                      <MasteryTag badge={g.mastery} className="ml-auto" />
                    </div>
                    <WeaponSkillLines
                      skills={g.skills}
                      className="pl-3"
                      openKey={openSkill?.startsWith(`${g.id}|`) ? (openSkill.slice(g.id.length + 1) as WeaponSkillKey) : null}
                      onToggle={k => toggleSkill(g.id, k)}
                    />
                  </div>
                ))}
                {snap.melee && (
                  <div className="flex items-center gap-1.5 text-white/50">
                    <span className="inline-block h-1.5 w-1.5 ui-dim-bg" />
                    <span className="min-w-0 truncate">{snap.melee}</span>
                    <MasteryTag badge={snap.meleeMastery} className="ml-auto" />
                  </div>
                )}
              </div>
            </div>

            {/* スキル: キャラ固有(職名そのまま・常時有効)+この出撃で積んだ受動スキルと現在Lv。 */}
            <div>
              <div className="mb-1 tracking-[0.16em] text-white/35">スキル</div>
              <div className="flex flex-col gap-1.5">
                {snap.classSkillDesc && (
                  <div>
                    <div className="text-white/85">{snap.classSkillName}</div>
                    <div className="text-[10px] leading-snug text-white/45">{snap.classSkillDesc}</div>
                  </div>
                )}
                {snap.skills.map(sk => (
                  <div key={sk.key}>
                    <div className="flex items-center justify-between text-white/85">
                      <span className="truncate">{sk.name}</span>
                      <span className="text-[10px] tabular-nums text-white/45">Lv{sk.level}</span>
                    </div>
                    <div className="text-[10px] leading-snug text-white/45">{skillDescForLevel(sk.key, sk.level)}</div>
                  </div>
                ))}
                {snap.skills.length === 0 && !snap.classSkillDesc && <div className="text-white/40">なし</div>}
              </div>
            </div>

            {/* サブウェポン: 名前・Lv・一言(棚と同じ台帳 subWeaponBlurbs)。 */}
            <div>
              <div className="mb-1 tracking-[0.16em] text-white/35">サブウェポン</div>
              <div className="flex flex-col gap-1.5">
                {snap.subWeapons.map(sw => (
                  <div key={sw.key}>
                    <div className="flex items-center justify-between text-white/85">
                      <span className="truncate text-purple-200/90">{sw.name}</span>
                      <span className="text-[10px] tabular-nums text-white/45">Lv{sw.level}</span>
                    </div>
                    {sw.blurb && <div className="text-[10px] leading-snug text-white/45">{sw.blurb}</div>}
                  </div>
                ))}
                {snap.subWeapons.length === 0 && <div className="text-white/40">なし</div>}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PauseMenu;
