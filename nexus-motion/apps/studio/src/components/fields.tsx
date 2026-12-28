/** Value editors: scrubbable numbers, vectors, colors, toggles, selects. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatColor, isColorString, normalizeColor, parseColor } from '@nexus/core';

export type EditPhase = 'begin' | 'preview' | 'commit' | 'cancel' | 'set';

/** Tiny arithmetic parser for typed values ("120*2", "(1920-40)/2"): no eval. */
export function parseArithmetic(input: string): number | null {
  const s = input.replace(/,/g, '.').replace(/\s+/g, '');
  let i = 0;
  const peek = () => s[i];
  const num = (): number | null => {
    const m = /^-?\d*\.?\d+(e[-+]?\d+)?/i.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]);
  };
  const factor = (): number | null => {
    if (peek() === '(') {
      i++;
      const v = expr();
      if (peek() !== ')') return null;
      i++;
      return v;
    }
    if (peek() === '-') {
      i++;
      const v = factor();
      return v == null ? null : -v;
    }
    if (peek() === '+') {
      i++;
      return factor();
    }
    return num();
  };
  const term = (): number | null => {
    let v = factor();
    while (v != null && (peek() === '*' || peek() === '/' || peek() === '%')) {
      const op = s[i++];
      const r = factor();
      if (r == null) return null;
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  };
  const expr = (): number | null => {
    let v = term();
    while (v != null && (peek() === '+' || peek() === '-')) {
      const op = s[i++];
      const r = term();
      if (r == null) return null;
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const v = expr();
  return v != null && i === s.length && Number.isFinite(v) ? v : null;
}

export interface NumberFieldProps {
  value: number;
  onEdit: (v: number, phase: EditPhase) => void;
  percent?: boolean;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  decimals?: number;
  className?: string;
  title?: string;
  width?: number;
  disabled?: boolean;
}

export function NumberField({ value, onEdit, percent, unit, step, min, max, decimals, className = '', title, width, disabled }: NumberFieldProps) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  /** `now` is where the drag is. When the app is busy, `value` is still that of an earlier moment. */
  const drag = useRef<{ x: number; start: number; now: number; moved: boolean } | null>(null);
  const k = percent ? 100 : 1;
  const shown = value * k;
  const dec = decimals ?? (percent ? 1 : step && step < 1 ? Math.min(4, Math.max(1, Math.ceil(-Math.log10(step)))) : Math.abs(shown) < 10 && !Number.isInteger(shown) ? 2 : 1);
  const fmt = (v: number) => {
    const r = Number(v.toFixed(dec));
    return Object.is(r, -0) ? '0' : String(r);
  };
  const clamp = (v: number) => Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v));

  const onPointerDown = (e: React.PointerEvent) => {
    if (disabled || editing || e.button !== 0) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, start: value, now: value, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 3) return;
    if (!d.moved) {
      d.moved = true;
      onEdit(d.start, 'begin');
    }
    const base = step ?? (percent ? 0.01 : Math.abs(d.start) > 50 ? 1 : 0.1);
    const mult = e.shiftKey ? 10 : e.altKey || e.ctrlKey ? 0.1 : 1;
    d.now = clamp(d.start + dx * base * mult);
    onEdit(d.now, 'preview');
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
    if (d.moved) onEdit(d.now, 'commit');
    else {
      setText(fmt(shown));
      setEditing(true);
    }
  };
  const commitText = () => {
    setEditing(false);
    const v = parseArithmetic(text);
    if (v != null) onEdit(clamp(v / k), 'set');
  };

  return (
    <span className={`num ${className}`} title={title} style={width ? { minWidth: width } : undefined} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      {editing ? (
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitText();
            else if (e.key === 'Escape') setEditing(false);
            else if (e.key === 'Tab') commitText();
            e.stopPropagation();
          }}
        />
      ) : (
        <>
          {fmt(shown)}
          {percent ? <span className="unit">%</span> : unit ? <span className="unit">{unit}</span> : null}
        </>
      )}
    </span>
  );
}

export function VectorField({ value, onEdit, labels, ...rest }: { value: number[]; onEdit: (v: number[], phase: EditPhase) => void; labels?: string[] } & Omit<NumberFieldProps, 'value' | 'onEdit'>) {
  const ref = useRef(value);
  ref.current = value;
  return (
    <span className="row" style={{ gap: 2 }}>
      {value.map((c, i) => (
        <NumberField
          key={i}
          {...rest}
          title={labels?.[i]}
          value={c}
          onEdit={(v, phase) => {
            const next = [...ref.current];
            next[i] = v;
            onEdit(next, phase);
          }}
        />
      ))}
    </span>
  );
}

export function ColorField({ value, onEdit, showHex = true }: { value: string; onEdit: (v: string, phase: EditPhase) => void; showHex?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const rgba = parseColor(value);
  const opaque = formatColor([rgba[0], rgba[1], rgba[2], 1]);
  const alpha = rgba[3];
  const [hex, setHex] = useState(value);
  useEffect(() => setHex(value), [value]);
  const withAlpha = (hex6: string) => {
    const c = parseColor(hex6);
    return formatColor([c[0], c[1], c[2], alpha]);
  };

  // While the picker is open every step is a preview; closing it makes them one edit. React's
  // onChange fires on each step, so that it was closed is only told by the browser's own event.
  const picked = useRef<string | null>(null);
  const drag = (hex6: string) => {
    if (picked.current === null) onEdit(value, 'begin');
    picked.current = withAlpha(hex6);
    onEdit(picked.current, 'preview');
  };
  const drop = useRef(() => {});
  drop.current = () => {
    const last = picked.current;
    picked.current = null;
    if (last !== null) onEdit(last, 'commit');
  };
  useEffect(() => {
    const el = input.current;
    const closed = () => drop.current();
    el?.addEventListener('change', closed);
    return () => {
      el?.removeEventListener('change', closed);
      closed();
    };
  }, []);

  return (
    <span className="row" style={{ gap: 6, minWidth: 0 }}>
      <span
        className="swatch"
        onClick={() => {
          drop.current();
          input.current?.click();
        }}
        title="Pick color"
      >
        <span style={{ background: value }} />
      </span>
      <input
        ref={input}
        type="color"
        value={opaque}
        style={{ position: 'absolute', opacity: 0, pointerEvents: 'none', width: 0, height: 0 }}
        onInput={(e) => drag(e.currentTarget.value)}
        onBlur={() => drop.current()}
      />
      {showHex ? (
        <input
          className="input mono"
          style={{ width: 84, fontSize: 11 }}
          value={hex}
          onChange={(e) => setHex(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            e.stopPropagation();
          }}
          onBlur={() => {
            const t = hex.trim();
            if (!t || t === value) return;
            // the # may be left out; what is no color is put back
            const css = [t, `#${t}`].find(isColorString);
            if (css) onEdit(normalizeColor(css), 'set');
            else setHex(value);
          }}
        />
      ) : null}
    </span>
  );
}

export function Toggle({ value, onChange, title }: { value: boolean; onChange: (v: boolean) => void; title?: string }) {
  return <button type="button" className={`toggle${value ? ' on' : ''}`} title={title} onClick={() => onChange(!value)} aria-pressed={value} />;
}

export function Select<T extends string>({ value, options, onChange, className = 'select', style, title }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; className?: string; style?: React.CSSProperties; title?: string }) {
  return (
    <select className={className} value={value} onChange={(e) => onChange(e.target.value as T)} style={style} title={title} aria-label={title}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Text input that commits on Enter/blur. */
export function TextField({ value, onCommit, multiline, placeholder, className = 'input', mono, rows }: { value: string; onCommit: (v: string) => void; multiline?: boolean; placeholder?: string; className?: string; mono?: boolean; rows?: number }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    if (text !== value) onCommit(text);
  };
  const common = {
    className: `${className}${mono ? ' mono' : ''}`,
    value: text,
    placeholder,
    onBlur: commit,
    onKeyDown: (e: React.KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        setText(value);
        (e.target as HTMLElement).blur();
      }
      if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey)) (e.target as HTMLElement).blur();
    },
  };
  return multiline ? (
    <textarea {...common} rows={rows ?? 3} onChange={(e) => setText(e.target.value)} style={{ width: '100%' }} />
  ) : (
    <input {...common} onChange={(e) => setText(e.target.value)} />
  );
}

/** Whether something is unfolded. With an id it is remembered until the window is closed. */
export function useOpen(id?: string, defaultOpen = true): [boolean, (open: boolean) => void] {
  const key = id ? `nexus:section:${id}` : null;
  const [open, setOpen] = useState(() => {
    const v = key ? sessionStorage.getItem(key) : null;
    return v == null ? defaultOpen : v === '1';
  });
  return [
    open,
    (next) => {
      setOpen(next);
      if (key) sessionStorage.setItem(key, next ? '1' : '0');
    },
  ];
}

/** `lists`: how many things the section shows, whose, and which one is selected. It opens when one is added or selected, so that people see it. */
export function Section({ title, children, defaultOpen = true, actions, id, lists }: { title: ReactNode; children: ReactNode; defaultOpen?: boolean; actions?: ReactNode; id?: string; lists?: { of: string; count: number; selected?: string } }) {
  const [open, setOpen] = useOpen(id, defaultOpen);
  const before = useRef<typeof lists>(undefined);
  useEffect(() => {
    const was = before.current;
    before.current = lists;
    if (!lists) return;
    const added = was?.of === lists.of && lists.count > was.count;
    if (added || (lists.selected && lists.selected !== was?.selected)) setOpen(true);
  }, [lists?.of, lists?.count, lists?.selected]);
  return (
    <div className="section">
      <div className={`section-head${open ? '' : ' closed'}`} onClick={() => setOpen(!open)}>
        <svg className="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <path d="m6 9 6 6 6-6" />
        </svg>
        <span className="grow ellipsis">{title}</span>
        <span className="row" style={{ gap: 2 }} onClick={(e) => e.stopPropagation()}>
          {actions}
        </span>
      </div>
      {open ? <div className="section-body">{children}</div> : null}
    </div>
  );
}
