// DPSシミュレーションモード(開発用・research/DPS_SIM_PLAN.md)の画面。入口は `?dpssim=1`(main.tsx が動的 import)。
//
// ★開発用の道具であってプレイヤー向けではない=見た目に労力をかけない(読めれば良い・発注書「ではない」)。
//   ゲーム本体は App(bare)をそのまま描き、出撃は本編の startGame を通す(onExternalStart)。
//   この画面が持つのは「設定のフォーム(出撃前/走らせたまま)」「計測の数字(0.5秒ごとに読む=毎フレーム再描画しない)」
//   「ボスのボタン」「JSON の書き出し」だけ。走らせたまま変えた設定は updateDpsSim がその場で入れる(出撃し直さない)。
import { StrictMode, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../../App';
import { CATALOG_GUN_KEYS, CATALOG_MELEE_KEYS } from '../../utils/weaponUtils';
import { SKILL_KEYS, SKILLS, MAX_EQUIPPED_SKILLS, skillMaxLevel, getStage } from '../../data/campaign';
import { EQUIPMENT } from '../../data/equipment';
import { PLAYER_UPGRADES, PLAYER_UPGRADE_MAX_LEVEL } from '../../data/playerUpgrades';
import { FIXED_GUARDIANS } from '../../data/fixedGuardians';
import { MASTERY_MAX_LEVEL } from '../../data/mastery';
import { DPS_SIM_EVENT_KINDS, type DpsSimEventKind } from '../../utils/dpsSimFlag';
import {
  DPS_SIM_STAGES, DPS_SIM_CLASSES, DPS_SIM_AREA_FIXED_STAGES, DPS_SIM_SUB_KEYS, DPS_SIM_SKILL_PRESETS, normalizeDpsSimConfig, applyGrowthPreset,
  dpsSimConfigFromGuardian, loadDpsSimLast, loadDpsSimPresets, saveDpsSimPreset, type DpsSimConfig, type DpsSimGrowthPreset,
} from '../../utils/dpsSimConfig';
import {
  registerDpsSimApp, startDpsSim, stopDpsSim, runDpsSim, spawnDpsSimBoss, dpsSimResultNow, dpsSimRunning, setDpsSimRunSpeed,
  dpsSimProbe, dpsSimMultCheck, dpsSimRankSpec, resolveDpsSimSites, updateDpsSim, restartDpsSim, resetDpsSimMeter, dpsSimConfigNow,
  dpsSimPendingRestart, dpsSimBossesForStage, DPS_SIM_BOSSES, DPS_SIM_NO_MOB_STAGES, type DpsSimResult, type DpsSimUpdateResult,
} from '../../utils/dpsSim';
import { setDpsSimRenderSuspended, setDpsSimViewInset } from '../../utils/dpsSimFlag';
import type { SkillKey, SubWeaponKey } from '../../types/game';

const EVENT_LABEL: Record<DpsSimEventKind, string> = {
  welcome: 'ウェルカム', gate: 'ゲート', arena: '囲い', rednight: '紅き夜', hunter: 'ハンター', bounty: '賞金首',
  castle: '城ボス/グレン', mutant: '徘徊の変異体', quest: 'クエスト',
};
const SUB_KEYS: readonly SubWeaponKey[] = DPS_SIM_SUB_KEYS; // 本編で持てるサブの全部(小烏丸・賢者の石も)

const box: CSSProperties = { position: 'fixed', inset: 0, zIndex: 20000, overflow: 'auto', background: 'rgba(10,12,16,0.96)', color: '#e5e7eb', fontSize: 13, padding: 12, fontFamily: 'monospace' };
const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '4px 0' };
const btn: CSSProperties = { padding: '6px 10px', background: '#374151', color: '#fff', border: '1px solid #6b7280', borderRadius: 4, fontSize: 13 };
const sbtn: CSSProperties = { ...btn, padding: '5px 8px', fontSize: 12 };
const sel: CSSProperties = { background: '#111827', color: '#e5e7eb', border: '1px solid #4b5563', fontSize: 13, maxWidth: '100%' };
const on = (b: boolean): CSSProperties => (b ? { background: '#1d4ed8' } : {});

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center', marginRight: 8 }}><span style={{ color: '#9ca3af' }}>{label}</span>{children}</label>
);
const Num = ({ v, on: set, min, max, step = 1 }: { v: number; on: (n: number) => void; min: number; max: number; step?: number }) => (
  <input type="number" value={v} min={min} max={max} step={step} style={{ ...sel, width: 64 }} onChange={e => { if (e.target.value !== '') set(Number(e.target.value)); }} />
);

const GROWTH_LABEL: Record<DpsSimGrowthPreset, string> = { none: '育成なし', seventy: '7割', max: 'MAX' };

/**
 * 持っている物だけを「選択+Lv+外す」の行で並べ、＋で1行足す(サブウェポン・スキル)。
 * 行の選択肢は「その行の物+まだ持っていない物」だけ(重複しない)。
 */
const SlotList = ({ title, items, all, label, maxLevel, cap, onChange, extra }: {
  title: string; items: readonly { key: string; level: number }[]; all: readonly string[]; label: (k: string) => string;
  maxLevel: (k: string) => number; cap: number; onChange: (next: { key: string; level: number }[]) => void; extra?: ReactNode;
}) => {
  const free = all.filter(k => !items.some(i => i.key === k));
  return (
    <div style={{ ...row, alignItems: 'flex-start' }}>
      <span style={{ color: '#9ca3af', minWidth: 72 }}>{title}</span>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {items.map((it, i) => (
          <span key={it.key} style={{ display: 'inline-flex', gap: 4 }}>
            <select style={sel} value={it.key} onChange={e => onChange(items.map((x, j) => (j === i ? { key: e.target.value, level: Math.min(x.level, maxLevel(e.target.value)) } : x)))}>
              {[it.key, ...free].map(k => <option key={k} value={k}>{label(k)}</option>)}
            </select>
            <select style={sel} value={it.level} onChange={e => onChange(items.map((x, j) => (j === i ? { ...x, level: Number(e.target.value) } : x)))}>
              {Array.from({ length: maxLevel(it.key) }, (_, l) => l + 1).map(l => <option key={l} value={l}>Lv{l}</option>)}
            </select>
            <button style={{ ...sbtn, padding: '2px 8px' }} onClick={() => onChange(items.filter((_, j) => j !== i))}>外す</button>
          </span>
        ))}
        <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          {items.length < cap && free.length > 0 && (
            <select style={sel} value="" onChange={e => { if (e.target.value) onChange([...items, { key: e.target.value, level: 1 }]); }}>
              <option value="">＋足す…</option>
              {free.map(k => <option key={k} value={k}>{label(k)}</option>)}
            </select>
          )}
          {extra}
        </span>
      </div>
    </div>
  );
};

/**
 * 設定のフォーム(出撃前の画面と、走らせたままのパネルの両方で使う)。値は親が持つ=変えたら onPatch で差分を渡す。
 * live=走行中: ステージとクラスは「出撃し直しで入る」印を出す(他はその場で入る)。
 */
const ConfigForm = ({ c, onPatch, onReplace, live }: {
  c: DpsSimConfig; onPatch: (patch: Partial<DpsSimConfig>) => void; onReplace: (next: DpsSimConfig) => void; live: boolean;
}) => {
  const up = onPatch;
  const areaFixed = DPS_SIM_AREA_FIXED_STAGES.includes(c.stageId);
  const equipBySlot = useMemo(() => {
    const out: Record<'body' | 'arms' | 'accessory', { id: string; name: string }[]> = { body: [], arms: [], accessory: [] };
    for (const d of Object.values(EQUIPMENT)) out[d.slot].push({ id: d.id, name: `${d.name}${d.special ? '(特殊)' : ` T${d.tier}`}` });
    return out;
  }, []);
  const skillCap = c.skillUncap ? 99 : MAX_EQUIPPED_SKILLS;
  const restartMark = live ? <span style={{ color: '#f59e0b' }}>(出撃し直しで入る)</span> : null;
  return (<>
    <div style={row}>
      <Field label="ステージ"><select style={sel} value={c.stageId} onChange={e => up({ stageId: e.target.value })}>
        {DPS_SIM_STAGES.map(s => <option key={s} value={s}>{s} {getStage(s)?.name ?? ''}</option>)}
      </select>{restartMark}</Field>
      <span style={{ color: '#9ca3af' }}>クラス</span>
      {DPS_SIM_CLASSES.map(k => <button key={k} style={{ ...sbtn, ...on(c.characterClass === k) }} onClick={() => up({ characterClass: k })}>{k}</button>)}
      {restartMark}
    </div>
    <div style={row}>
      <Field label="区域"><select style={sel} value={c.area} disabled={areaFixed} onChange={e => up({ area: Number(e.target.value) })}>
        {[0, 1, 2, 3, 4].map(a => <option key={a} value={a}>{a}</option>)}
      </select>{areaFixed && <span style={{ color: '#f59e0b' }}>(このステージは無効)</span>}</Field>
      <Field label="ランク"><select style={sel} value={c.rank} disabled={c.rankAssess} onChange={e => up({ rank: Number(e.target.value) })}>
        {[1, 2, 3, 4, 5, 6, 7].map(r => <option key={r} value={r}>{r}</option>)}
      </select></Field>
      <Field label="査定に任せる"><input type="checkbox" checked={c.rankAssess} onChange={e => up({ rankAssess: e.target.checked })} /></Field>
      <Field label="時刻T(分)"><Num v={c.strengthMin} min={0} max={15} step={0.5} on={n => up({ strengthMin: n })} /></Field>
    </div>
    <div style={row}>
      <Field label="銃"><select style={sel} value={c.gunKey} onChange={e => up({ gunKey: e.target.value })}>
        {CATALOG_GUN_KEYS.map(k => <option key={k} value={k}>{k}</option>)}
      </select></Field>
      <Field label="銃2丁目"><select style={sel} value={c.gunKey2} onChange={e => up({ gunKey2: e.target.value })}>
        <option value="">なし</option>
        {CATALOG_GUN_KEYS.map(k => <option key={k} value={k}>{k}</option>)}
      </select></Field>
      <Field label="持ち替え"><select style={sel} value={c.gunSwap} onChange={e => up({ gunSwap: e.target.value as DpsSimConfig['gunSwap'] })}>
        <option value="none">本編どおり</option><option value="onEmpty">弾倉が空で持ち替える</option>
      </select></Field>
      <Field label="近接"><select style={sel} value={c.meleeKey} onChange={e => up({ meleeKey: e.target.value })}>
        <option value="">なし</option>
        {CATALOG_MELEE_KEYS.map(k => <option key={k} value={k}>{k}</option>)}
      </select></Field>
    </div>
    <SlotList
      title="サブウェポン" items={c.subs} all={SUB_KEYS} label={k => k} maxLevel={() => 3} cap={99}
      onChange={subs => up({ subs: subs as DpsSimConfig['subs'] })}
    />
    <SlotList
      title={`スキル(枠${c.skills.length}/${c.skillUncap ? '∞' : skillCap})`} items={c.skills} all={SKILL_KEYS} label={k => SKILLS[k as SkillKey]?.name ?? k}
      maxLevel={k => skillMaxLevel(k as SkillKey)} cap={skillCap}
      onChange={skills => up({ skills: skills as DpsSimConfig['skills'] })}
      extra={<label style={{ color: '#9ca3af' }}><input type="checkbox" checked={c.skillUncap} onChange={e => up({ skillUncap: e.target.checked })} />枠の上限を外す</label>}
    />
    <div style={row}>
      {(['body', 'arms', 'accessory'] as const).map(slot => (
        <Field key={slot} label={slot}><select style={sel} value={c.equipment[slot]} onChange={e => up({ equipment: { ...c.equipment, [slot]: e.target.value } })}>
          <option value="">なし</option>
          {equipBySlot[slot].map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select></Field>
      ))}
    </div>
    <div style={row}>
      <Field label="熟練度Lv"><Num v={c.masteryLevel} min={1} max={MASTERY_MAX_LEVEL} on={n => up({ masteryLevel: n })} /></Field>
      {PLAYER_UPGRADES.map(u => (
        <Field key={u.id} label={u.label}><Num v={c.upgrades[u.id] ?? 0} min={0} max={PLAYER_UPGRADE_MAX_LEVEL} on={n => up({ upgrades: { ...c.upgrades, [u.id]: n } })} /></Field>
      ))}
    </div>
    <div style={row}>
      <Field label="プレイヤーLv"><Num v={c.playerLevel} min={1} max={99} on={n => up({ playerLevel: n })} /></Field>
      <Field label="攻撃力カード"><Num v={c.attackCards} min={0} max={99} on={n => up({ attackCards: n })} /></Field>
      <Field label="体力の割合"><select style={sel} value={c.hpFrac} onChange={e => up({ hpFrac: Number(e.target.value) })}>
        {[...new Set([1, 0.5, 0.3, c.hpFrac])].map(f => <option key={f} value={f}>{Math.round(f * 100)}%</option>)}
      </select></Field>
      <Field label="コンボ固定(0=数える)"><Num v={c.comboFixed} min={0} max={99} on={n => up({ comboFixed: n })} /></Field>
      <Field label="対象"><select style={sel} value={c.comboTarget} onChange={e => up({ comboTarget: e.target.value as DpsSimConfig['comboTarget'] })}>
        <option value="both">両方</option><option value="comboMaster">コンボマスター</option><option value="brawler">格闘</option>
      </select></Field>
      <Field label="会心"><select style={sel} value={c.crit} onChange={e => up({ crit: e.target.value as DpsSimConfig['crit'] })}>
        <option value="roll">抽選</option><option value="always">常に</option><option value="never">無し</option>
      </select></Field>
    </div>
    <div style={row}>
      <Field label="特殊操作を自動で"><input type="checkbox" checked={c.autoSpecials} onChange={e => up({ autoSpecials: e.target.checked })} /></Field>
      <Field label="腕前"><Num v={c.skill} min={0} max={1} step={0.1} on={n => up({ skill: n })} /></Field>
      <Field label="ボスとの間合い"><select style={sel} value={c.bossEngage} onChange={e => up({ bossEngage: e.target.value as DpsSimConfig['bossEngage'] })}>
        <option value="chase">寄る(chase)</option><option value="close">張り付き(close)</option><option value="fixed">動かない(fixed)</option>
      </select></Field>
      <Field label="雑魚へ寄る"><select style={sel} value={c.mobEngage} onChange={e => up({ mobEngage: e.target.value as DpsSimConfig['mobEngage'] })}>
        <option value="auto">自動(研究所だけ)</option><option value="fixed">動かない</option><option value="chase">寄る</option>
      </select></Field>
      {DPS_SIM_NO_MOB_STAGES[c.stageId] && <span style={{ color: '#f59e0b' }}>雑魚は測定対象外(本編で通常湧きなし)</span>}
    </div>
    <div style={row}>
      <span style={{ color: '#9ca3af' }}>事件(既定=全部止める)</span>
      {DPS_SIM_EVENT_KINDS.map(k => (
        <label key={k}><input type="checkbox" checked={c.events.includes(k)} onChange={e => up({ events: e.target.checked ? [...c.events, k] : c.events.filter(x => x !== k) })} />{EVENT_LABEL[k]}</label>
      ))}
    </div>
    {!live && <div style={{ ...row, color: '#9ca3af' }}>
      盤面(ランク{c.rank}): 上限 {(() => { const sp = dpsSimRankSpec(c.rank); return typeof sp.cap === 'number' ? sp.cap : `${sp.cap.min}→${sp.cap.max}`; })()}
      {' '}/ 目標と間隔 {Object.entries(dpsSimRankSpec(c.rank).byKoma).map(([k, v]) => `${k} ${String(v.chaffTarget)}体・${String(v.cdMs)}ms`).join(' / ')}
    </div>}
    {c.droppedKeys.length > 0 && <div style={{ ...row, color: '#fca5a5' }}>捨てたキー: {c.droppedKeys.join(' ')}</div>}
    {!live && <Presets c={c} onReplace={onReplace} />}
  </>);
};

/** よく使うプリセット(守護霊の固定ビルド・育成・腕前)。走行中も1押しで入る。 */
const Presets = ({ c, onReplace }: { c: DpsSimConfig; onReplace: (next: DpsSimConfig) => void }) => (<>
  <div style={row}>
    <select style={sel} value="" onChange={e => { const g = FIXED_GUARDIANS.find(x => x.id === e.target.value); if (g) onReplace(dpsSimConfigFromGuardian(c, g)); }}>
      <option value="">守護霊の固定ビルド…</option>
      {FIXED_GUARDIANS.map(g => <option key={g.id} value={g.id}>{g.name}({g.classId}/{g.role})</option>)}
    </select>
    {c.fromGuardian && <span style={{ color: '#a7f3d0' }}>{c.fromGuardian}</span>}
  </div>
  <div style={row}>
    {(['none', 'seventy', 'max'] as const).map(p => {
      const cur = applyGrowthPreset(c, p);
      const same = cur.masteryLevel === c.masteryLevel && JSON.stringify(cur.upgrades) === JSON.stringify(c.upgrades);
      return <button key={p} style={{ ...sbtn, ...on(same) }} onClick={() => onReplace(cur)}>{GROWTH_LABEL[p]}</button>;
    })}
    <span style={{ color: '#9ca3af' }}>腕前</span>
    {Object.values(DPS_SIM_SKILL_PRESETS).map(v => (
      <button key={v} style={{ ...sbtn, ...on(c.skill === v) }} onClick={() => onReplace({ ...c, skill: v })}>{v.toFixed(1)}</button>
    ))}
  </div>
</>);

const Setup = ({ initial, onStart }: { initial: DpsSimConfig; onStart: (c: DpsSimConfig, fast: boolean) => void }) => {
  const [c, setC] = useState<DpsSimConfig>(initial);
  const [presetName, setPresetName] = useState('');
  const [presets, setPresets] = useState(() => loadDpsSimPresets());
  return (
    <div style={box} data-dpssim="setup">
      <div style={{ fontSize: 15, fontWeight: 700 }}>DPSシミュレーション(開発用)</div>
      <div style={{ color: '#9ca3af' }}>ステージとクラス以外は、走らせたまま下のパネルで変えられる。</div>
      <ConfigForm c={c} live={false} onPatch={patch => setC(prev => normalizeDpsSimConfig({ ...prev, ...patch }))} onReplace={setC} />
      <div style={row}>
        <input style={{ ...sel, width: 120 }} placeholder="プリセット名" value={presetName} onChange={e => setPresetName(e.target.value)} />
        <button style={btn} onClick={() => { if (presetName) { saveDpsSimPreset(presetName, c); setPresets(loadDpsSimPresets()); } }}>保存(タブの間だけ)</button>
        <select style={sel} value="" onChange={e => { const p = presets[e.target.value]; if (p) setC(p); }}>
          <option value="">プリセットを読む…</option>
          {Object.keys(presets).map(k => <option key={k} value={k}>{k}</option>)}
        </select>
      </div>
      <div style={{ ...row, marginTop: 10 }}>
        <button style={{ ...btn, background: '#065f46' }} onClick={() => onStart(c, false)} data-dpssim="start">開始(等速・見る)</button>
        <button style={{ ...btn, background: '#1e3a8a' }} onClick={() => onStart(c, true)} data-dpssim="start-fast">開始(早送り)</button>
        {/* 出口: `?dpssim=1` を外して本編のタイトルへ(Game.tsx のボスメーカー退出と同じ書き方)。 */}
        <button style={btn} onClick={() => { window.location.search = ''; }} data-dpssim="exit">タイトルへ戻る</button>
      </div>
    </div>
  );
};

const fmt = (n: number | null | undefined, d = 1): string => (n === null || n === undefined || !Number.isFinite(n) ? '-' : n.toFixed(d));

const downloadJson = (obj: unknown): void => {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `dpssim-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
const copyText = async (text: string): Promise<boolean> => {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 下の手段へ */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
};

// パネルの置き場所: 縦持ち=画面の下に寄せる(ゲームの上半分を隠さない)/横長(PC)=右の縦長の欄。
const HUD_CSS = `
.dpssim-hud{position:fixed;left:0;right:0;bottom:0;z-index:20000;max-height:58vh;display:flex;flex-direction:column;
  background:rgba(0,0,0,0.66);color:#e5e7eb;font:11px monospace;pointer-events:auto;border-top:1px solid #4b5563}
.dpssim-hud .scroll{overflow:auto;padding:0 6px 6px}
.dpssim-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:2px 6px;padding:4px 6px}
.dpssim-stats .v{font-size:17px;font-weight:700;color:#fff;line-height:1.1}
.dpssim-stats .k{color:#9ca3af;font-size:10px}
@media (orientation: landscape){
  .dpssim-hud{left:auto;top:0;width:440px;max-height:none;border-top:none;border-left:1px solid #4b5563}
}`;

const Stat = ({ k, v, sub, color }: { k: string; v: string; sub?: string; color?: string }) => (
  <div><div className="k">{k}</div><div className="v" style={color ? { color } : undefined}>{v}</div>{sub && <div className="k">{sub}</div>}</div>
);

const SPEEDS: readonly { s: number; label: string }[] = [{ s: 1, label: '×1' }, { s: 4, label: '×4' }, { s: 16, label: '×16' }, { s: 0, label: '最速' }];

const Hud = ({ onBack }: { onBack: () => void }) => {
  const [res, setRes] = useState<DpsSimResult | null>(null);
  const [speed, setSpeed] = useState(1);
  const [mini, setMini] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [c, setC] = useState<DpsSimConfig>(() => dpsSimPendingRestart() ?? dpsSimConfigNow() ?? loadDpsSimLast());
  const [last, setLast] = useState<DpsSimUpdateResult | null>(null);
  const [note, setNote] = useState('');
  const [bossPick, setBossPick] = useState('');
  useEffect(() => {
    const id = window.setInterval(() => setRes(dpsSimResultNow()), 500); // 0.5秒ごと(毎フレーム再描画しない)
    return () => window.clearInterval(id);
  }, []);
  // パネルが覆っている所を測って描画へ渡す(プレイヤーを「見えている所」の真ん中に映す)。開く・畳む・回転に追従。
  const hudRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = hudRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const W = window.innerWidth || 1, H = window.innerHeight || 1;
      // 下に寄せた帯(縦持ち)=上端から下が隠れる/右の縦長の欄(横長)=左端から右が隠れる。
      const bottomBand = r.top > 1 && r.left <= 1;
      setDpsSimViewInset({
        right: !bottomBand && r.left > 1 ? Math.max(0, Math.min(1, (W - r.left) / W)) : 0,
        bottom: bottomBand ? Math.max(0, Math.min(1, (H - r.top) / H)) : 0,
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      setDpsSimViewInset({ right: 0, bottom: 0 });
    };
  }, []);
  const m = res?.meter;
  const runningStage = res?.config.stageId ?? c.stageId;
  const bosses = useMemo(() => dpsSimBossesForStage(runningStage), [runningStage]);
  const applySpeed = (s: number) => {
    setSpeed(s);
    if (s <= 0) { setDpsSimRunSpeed({ budgetMs: 200 }); setDpsSimRenderSuspended(true); } else { setDpsSimRunSpeed({ stepsPerFrame: s, budgetMs: 0 }); setDpsSimRenderSuspended(false); }
  };
  /** 設定を変える=その場で入れる(ステージ・クラスは出撃し直しの待ちへ)。 */
  const apply = (next: DpsSimConfig) => {
    const n = normalizeDpsSimConfig(next);
    setC(n);
    const r = updateDpsSim(n);
    setLast(r);
    setRes(dpsSimResultNow());
  };
  const patch = (p: Partial<DpsSimConfig>) => apply({ ...c, ...p });
  const restart = (cfg?: DpsSimConfig) => {
    setNote('出撃し直し中…');
    void restartDpsSim(cfg ?? c).then(() => { setNote(''); setLast(null); setC(dpsSimConfigNow() ?? c); applySpeed(speed); });
  };
  const needsRestart = c.stageId !== (res?.config.stageId ?? c.stageId) || c.characterClass !== (res?.config.characterClass ?? c.characterClass);
  // 上の大きい数字: 最後に倒したボス(無ければ戦闘中のボス)・体勢は最後のボス。
  const lastKill = res?.bossKills[res.bossKills.length - 1];
  const alive = m?.bossAlive[0];
  const pb = res?.posture.bosses[res.posture.bosses.length - 1];
  return (
    <div className="dpssim-hud" data-dpssim="hud" ref={hudRef}>
      <style>{HUD_CSS}</style>
      {m && (
        <div className="dpssim-stats" data-dpssim="stats">
          <Stat k="DPS 直近10s" v={fmt(m.damage.dpsRecent10s, 0)} sub={`平均 ${fmt(m.damage.dpsReal, 0)}`} color="#fde68a" />
          <Stat k="一撃 最大/平均" v={fmt(m.hits.max, 0)} sub={`平均 ${fmt(m.hits.mean, 1)}`} />
          <Stat k="会心率" v={`${fmt(m.hits.critRate * 100, 0)}%`} sub={`${m.hits.count}発`} />
          <Stat k="撃破/分" v={fmt(m.kills.perMin, 1)} sub={`${m.kills.total}体`} />
          <Stat k="ボス撃破" v={lastKill ? `${fmt((lastKill.fightMs ?? NaN) / 1000, 1)}s` : alive ? `戦闘${fmt((alive.fightMs ?? 0) / 1000, 0)}s` : '-'}
            sub={lastKill ? lastKill.type : alive ? `${alive.type} ${fmt(alive.maxHp > 0 ? (alive.hp / alive.maxHp) * 100 : NaN, 0)}%` : ''} color="#fca5a5" />
          <Stat k="体勢 崩し" v={pb ? `${pb.breaks}回` : '-'} sub={pb ? `最初 ${fmt(pb.firstBreakS ?? NaN, 1)}s` : ''} color="#d8b4fe" />
          <Stat k="経過" v={`${fmt(m.elapsedMs / 1000, 0)}s`} sub={`×${fmt(res?.speedX, 1)}`} />
          <Stat k="区切り" v={String(res?.segments.length ?? 0)} sub={`R${m.rank.last ?? '-'}`} />
        </div>
      )}
      <div className="scroll">
        <div style={row}>
          {SPEEDS.map(({ s, label }) => <button key={s} style={{ ...sbtn, ...on(speed === s) }} onClick={() => applySpeed(s)} data-dpssim={`speed-${s}`}>{label}</button>)}
          <button style={sbtn} onClick={() => { resetDpsSimMeter(); setRes(dpsSimResultNow()); }} data-dpssim="reset">計測リセット</button>
          <button style={sbtn} onClick={() => { void resolveDpsSimSites(dpsSimResultNow()).then(async r => { if (r) setNote(await copyText(JSON.stringify(r)) ? 'JSONをコピーした' : 'コピー失敗(保存を使う)'); }); }} data-dpssim="copy">JSONコピー</button>
          <button style={sbtn} onClick={() => setMini(x => !x)}>{mini ? '開く' : '小さく'}</button>
        </div>
        {!mini && (<>
          <div style={row}>
            <span style={{ color: '#9ca3af' }}>ボス</span>
            {bosses.slice(0, 2).map(b => <button key={b.label} style={{ ...sbtn, background: '#7f1d1d' }} onClick={() => spawnDpsSimBoss(b.type, b.glenForm2 === true)} data-dpssim="boss">{b.label}</button>)}
            <select style={sel} value={bossPick} onChange={e => setBossPick(e.target.value)}>
              <option value="">ほかのボス…</option>
              {bosses.slice(2).map(b => <option key={b.label} value={b.label}>{b.label}</option>)}
            </select>
            <button style={sbtn} disabled={!bossPick} onClick={() => { const b = DPS_SIM_BOSSES.find(x => x.label === bossPick); if (b) spawnDpsSimBoss(b.type, b.glenForm2 === true); }}>出す</button>
          </div>
          <Presets c={c} onReplace={apply} />
          <div style={row}>
            <button style={{ ...sbtn, ...on(showSettings) }} onClick={() => setShowSettings(x => !x)} data-dpssim="settings">{showSettings ? '設定を閉じる' : '設定を開く'}</button>
            <button style={{ ...sbtn, background: needsRestart ? '#b45309' : '#374151' }} onClick={() => restart()} data-dpssim="restart">{needsRestart ? 'ステージ/クラスを入れて出撃し直す' : '今の設定で出撃し直す'}</button>
            <button style={{ ...sbtn, background: '#7f1d1d' }} onClick={() => { stopDpsSim(); onBack(); }}>止めて設定へ</button>
          </div>
          {(last || note) && <div style={{ color: '#a7f3d0' }} data-dpssim="last">
            {note}{last && last.applied.length > 0 && `反映: ${last.applied.join(' ')}${last.rebaked ? '(ビルドを焼き直し)' : ''}${last.segmented ? '・計測を区切った' : ''}`}
            {last && last.needsRestart.length > 0 && <span style={{ color: '#f59e0b' }}> 出撃し直しで入る: {last.needsRestart.join(' ')}</span>}
          </div>}
          {showSettings && <div data-dpssim="panel" style={{ borderTop: '1px solid #374151', marginTop: 4 }}>
            <ConfigForm c={c} live onPatch={patch} onReplace={apply} />
          </div>}
          {m && <details><summary>内訳(手段・型・湧き)</summary>
            <div>DPS 実減 {fmt(m.damage.dpsReal)} / 数字 {fmt(m.damage.dpsNumbers)} / 盤面 {m.board.current}/平均{fmt(m.board.mean)}/最大{m.board.max} / 居座り外し {m.squat.removed}
              {res?.mobMeasurable.ok === false && <span style={{ color: '#f59e0b' }}> 雑魚は測定対象外</span>}</div>
            <div style={{ marginTop: 4 }}>手段ごと(実減 / 回数 / 最大 / 会心)</div>
            {Object.entries(m.bySource).slice(0, 12).map(([k, v]) => (
              <div key={k}>{k}: {fmt(v.real, 0)}({fmt(v.share * 100, 0)}%) {v.n}回 最大{fmt(v.max, 0)} 会心{v.crits}</div>
            ))}
            <div style={{ marginTop: 4 }}>型ごとの撃破時間(当たってから / 湧いてから・秒)</div>
            {Object.entries(m.kills.byType).map(([t, v]) => (
              <div key={t}>{t}: {v.n}体 {fmt((v.meanTtkFromHitMs ?? NaN) / 1000, 2)} / {fmt(v.meanTtkFromSpawnMs / 1000, 2)} HP{fmt(v.meanMaxHp, 0)}</div>
            ))}
            <div style={{ marginTop: 4 }}>湧いた型: {Object.entries(m.spawns.byType).map(([t, n]) => `${t}:${n}`).join(' ')}</div>
            <div>区域: {Object.entries(m.spawns.byArea).map(([t, n]) => `${t}:${n}`).join(' ')}</div>
            {m.bossAlive.map(b => <div key={b.type} style={{ color: '#fca5a5' }}>ボス {b.type} {fmt(b.hp, 0)}/{fmt(b.maxHp, 0)} 経過{fmt((b.fightMs ?? 0) / 1000, 0)}s 近接{fmt(b.meleeReachFrac * 100, 0)}%</div>)}
            {res?.posture.bosses.map(b => <div key={b.id} style={{ color: '#d8b4fe' }}>体勢 {b.type} 崩し{b.breaks}回 最初{fmt(b.firstBreakS ?? NaN, 1)}s 紫{fmt(b.purpleS, 1)}s 削り{fmt(b.chipTotal, 0)}/回復{fmt(b.recovered, 0)}(最大{fmt(b.max, 0)})</div>)}
            {res?.bossKills.map((b, i) => <div key={i} style={{ color: '#fde68a' }}>撃破 {b.type} {fmt((b.fightMs ?? 0) / 1000, 1)}s(帯{b.band[0]}-{b.band[1]} 差{fmt(b.diffFromBandS, 1)})</div>)}
            {res && res.segments.length > 0 && <div style={{ marginTop: 4 }}>前の区切り: {res.segments.slice(-5).map((sg, i) => (
              <div key={i}>@{fmt(sg.atGameMs / 1000, 0)}s [{sg.changed.join(' ')}] 前: DPS{fmt(sg.prev.dpsReal, 0)} 直近{fmt(sg.prev.dpsRecent10s, 0)} 最大{fmt(sg.prev.hitMax, 0)} {fmt(sg.prev.gameMs / 1000, 0)}s</div>
            ))}</div>}
            <button style={sbtn} onClick={() => { void resolveDpsSimSites(dpsSimResultNow()).then(r => { if (r) downloadJson(r); }); }}>JSON保存</button>
          </details>}
        </>)}
      </div>
    </div>
  );
};

const Root = () => {
  const [mode, setMode] = useState<'setup' | 'running'>('setup');
  const [initial, setInitial] = useState(() => loadDpsSimLast());
  const start = async (c: DpsSimConfig, fast: boolean) => {
    setMode('running');
    await startDpsSim(c, fast ? { budgetMs: 200, suspendRender: true } : { stepsPerFrame: 1 });
  };
  return (
    <>
      <App bare onExternalStart={(s) => registerDpsSimApp({ start: s })} />
      {mode === 'setup' && <Setup initial={initial} onStart={(c, f) => { void start(c, f); }} />}
      {mode === 'running' && <Hud onBack={() => { setInitial(loadDpsSimLast()); setMode('setup'); }} />}
    </>
  );
};

/** ヘッドレス用の窓口(`window.__dpsSim`)。run(config, durationSec) で結果の JSON を返す。update(partial) で走らせたまま設定を変える。 */
const installWindowApi = (): void => {
  (window as unknown as Record<string, unknown>).__dpsSim = {
    run: (config: unknown, durationSec: number, opts?: Parameters<typeof runDpsSim>[2]) => runDpsSim(config, durationSec, opts),
    start: (config: unknown, opts?: Parameters<typeof startDpsSim>[1]) => startDpsSim(config, opts),
    update: (partial: unknown) => updateDpsSim(partial),
    restart: (partial?: unknown) => restartDpsSim(partial),
    resetMeter: () => resetDpsSimMeter(),
    config: () => dpsSimConfigNow(),
    stop: () => stopDpsSim(),
    result: () => dpsSimResultNow(),
    resolve: (r?: DpsSimResult | null) => resolveDpsSimSites(r ?? dpsSimResultNow()),
    running: () => dpsSimRunning(),
    boss: (type: string, glenForm2 = false) => spawnDpsSimBoss(type, glenForm2),
    bosses: () => DPS_SIM_BOSSES.map(b => b.label),
    stageBosses: (stageId?: string) => dpsSimBossesForStage(stageId ?? dpsSimConfigNow()?.stageId ?? 'stage-1').map(b => b.label),
    speed: (o: { stepsPerFrame?: number; budgetMs?: number }) => setDpsSimRunSpeed(o),
    render: (on: boolean) => setDpsSimRenderSuspended(!on),
    probe: () => dpsSimProbe(),
    multCheck: () => dpsSimMultCheck(),
    normalize: (c: unknown) => normalizeDpsSimConfig(c),
  };
};

export const mountDpsSim = (el: HTMLElement): void => {
  installWindowApi();
  createRoot(el).render(<StrictMode><Root /></StrictMode>);
};
