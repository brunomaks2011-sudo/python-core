/** Choose the service, model and effort for a task. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, LoaderCircle, Plug, Search } from 'lucide-react';
import { CODE_TASKS, EFFORTS, getProvider, type AITask, type Effort, type ModelInfo } from '@nexus/ai';
import { choose, effortFor, isReady, loadModels, modelInfo, modelsFor, savePrefs, servicesFor, useChoice, useConnect } from '../../services/ai/connect';
import { ui } from '../../state/ui';

const EFFORT_LABEL: Record<Effort, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra', max: 'Max' };

export function ModelButton({ task }: { task: AITask }) {
  const choice = useChoice(task);
  const s = useConnect();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const info = modelInfo(choice, task, s);
  const ready = isReady(choice.provider, s);
  const code = CODE_TASKS.includes(task);
  const name = info?.label ?? choice.model;
  return (
    <>
      <button className="model-btn" onClick={(e) => setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())} title={`${getProvider(choice.provider)?.label ?? 'No service'} · ${name || 'choose a model'}`} data-testid="model-button">
        {ready ? null : <Plug size={11} />}
        <span className="ellipsis">{ready ? name || 'Choose a model' : 'Connect a service'}</span>
        {ready && code && info?.efforts?.length ? <span className="faint">{EFFORT_LABEL[effortFor(task)]}</span> : null}
        <ChevronDown size={11} />
      </button>
      {anchor ? <Picker task={task} anchor={anchor} onClose={() => setAnchor(null)} /> : null}
    </>
  );
}

function Picker({ task, anchor, onClose }: { task: AITask; anchor: DOMRect; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number }>({ left: anchor.left, maxHeight: 420 });
  const s = useConnect();
  const choice = useChoice(task);
  const services = servicesFor(task, s);
  const q = query.trim().toLowerCase();

  useEffect(() => {
    for (const p of services) if (isReady(p.id)) void loadModels(p.id);
    const down = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    // not the click that opened it
    const t = setTimeout(() => window.addEventListener('mousedown', down), 0);
    window.addEventListener('keydown', key, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key, true);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const w = box.current?.offsetWidth ?? 300;
    const left = Math.max(6, Math.min(anchor.left, window.innerWidth - w - 6));
    const above = anchor.top - 10;
    const below = window.innerHeight - anchor.bottom - 10;
    setPos(above > below ? { left, bottom: window.innerHeight - anchor.top + 4, maxHeight: Math.min(460, above) } : { left, top: anchor.bottom + 4, maxHeight: Math.min(460, below) });
  }, [anchor]);

  const pick = (provider: string, model: string) => {
    choose(task, { provider, model });
    onClose();
  };
  const hit = (m: ModelInfo) => !q || `${m.label} ${m.id} ${m.hint ?? ''}`.toLowerCase().includes(q);
  const current = modelInfo(choice, task, s);
  const efforts = CODE_TASKS.includes(task) ? EFFORTS.filter((e) => current?.efforts?.includes(e)) : [];
  const effort = effortFor(task);

  return createPortal(
    <div ref={box} className="menu picker" style={pos} data-testid="model-picker">
      <label className="picker-search">
        <Search size={12} />
        <input autoFocus placeholder="Search models, or type a model name" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()} />
      </label>
      <div className="picker-list">
        {services.map((p) => {
          const ready = isReady(p.id, s);
          const list = s.models[p.id];
          const { suggested, more } = modelsFor(p, task, s);
          const shown = [...suggested.filter(hit), ...more.filter(hit).slice(0, q ? 60 : 12)];
          const exact = [...suggested, ...more].some((m) => m.id.toLowerCase() === q);
          const own = ready && !exact && /^[\w.:/@-]{3,}$/.test(query.trim()) && (p.id !== 'replicate' || q.includes('/'));
          if (q && !shown.length && !own) return null;
          return (
            <div key={p.id}>
              <div className="menu-title row">
                <span className="grow">{p.label}</span>
                {list?.state === 'loading' ? <LoaderCircle size={11} className="spin" /> : null}
                {ready ? null : (
                  <button
                    className="link"
                    onClick={() => {
                      onClose();
                      ui.open({ id: 'settings', tab: 'ai' });
                    }}
                  >
                    Connect
                  </button>
                )}
              </div>
              {shown.map((m) => (
                <div key={m.id} className={`menu-item${ready ? '' : ' disabled'}`} onClick={() => ready && pick(p.id, m.id)} title={m.id} data-model={m.id}>
                  <span className="check">{choice.provider === p.id && choice.model === m.id ? <Check size={12} /> : null}</span>
                  <span className="label ellipsis">
                    {m.label}
                    {m.hint ? <span className="faint"> · {m.hint}</span> : null}
                  </span>
                </div>
              ))}
              {own ? (
                <div className="menu-item" onClick={() => pick(p.id, query.trim())} data-testid={`own-model-${p.id}`}>
                  <span className="check" />
                  <span className="label ellipsis">
                    Use <b>{query.trim()}</b>
                  </span>
                </div>
              ) : null}
              {!q && more.length > 12 ? <div className="faint picker-note">{more.length - 12} more: type to search</div> : null}
              {list?.state === 'error' ? <div className="picker-note" style={{ color: 'var(--danger)' }}>{list.error}</div> : null}
            </div>
          );
        })}
        {!services.length ? <div className="empty">No service offers this.</div> : null}
      </div>
      {efforts.length ? (
        <div className="picker-foot">
          <span className="faint" title="How much the model thinks before it writes. More takes longer and uses more tokens.">
            Effort
          </span>
          <div className="segments">
            {efforts.map((e) => (
              <button key={e} className={e === effort ? 'on' : ''} onClick={() => savePrefs({ effort: { ...s.prefs.effort, ...Object.fromEntries((s.prefs.shared ? CODE_TASKS : [task]).map((t) => [t, e])) } })}>
                {EFFORT_LABEL[e]}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
