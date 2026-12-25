/** Context menus and dropdown menus (one open at a time, keyboard navigable). */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { Check, ChevronRight } from 'lucide-react';
import { command, formatShortcut, run } from '../services/commands';

export interface MenuItem {
  label?: string;
  shortcut?: string;
  run?: () => void;
  disabled?: boolean;
  checked?: boolean;
  separator?: boolean;
  title?: string;
  /** Shown as a dot in front of the label. */
  color?: string;
  submenu?: MenuItem[];
  /** Use a registered command (label, shortcut, enabled, checked come from it). */
  command?: string;
}

interface MenuState {
  open: { x: number; y: number; items: MenuItem[]; owner?: string } | null;
}

export const useMenu = create<MenuState>(() => ({ open: null }));

export function openMenu(x: number, y: number, items: MenuItem[], owner?: string): void {
  useMenu.setState({ open: { x, y, items, owner } });
}

export function closeMenu(): void {
  useMenu.setState({ open: null });
}

export function cmd(id: string, label?: string): MenuItem {
  return { command: id, label };
}

export const SEP: MenuItem = { separator: true };

function resolve(item: MenuItem): MenuItem {
  if (!item.command) return item;
  const c = command(item.command);
  if (!c) return { ...item, disabled: true, label: item.label ?? item.command };
  return {
    ...item,
    label: item.label ?? c.label,
    shortcut: item.shortcut ?? c.shortcut,
    disabled: item.disabled ?? (c.enabled ? !c.enabled() : false),
    checked: item.checked ?? c.checked?.(),
    run: () => run(c.id),
  };
}

function MenuList({ items, x, y, onDone, level = 0 }: { items: MenuItem[]; x: number; y: number; onDone: () => void; level?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [sub, setSub] = useState<{ index: number; x: number; y: number } | null>(null);
  const [active, setActive] = useState(-1);
  const resolved = items.map(resolve);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let nx = x;
    let ny = y;
    if (nx + r.width > window.innerWidth - 4) nx = level > 0 ? x - r.width - 236 : window.innerWidth - r.width - 4;
    if (ny + r.height > window.innerHeight - 4) ny = Math.max(4, window.innerHeight - r.height - 4);
    setPos({ x: Math.max(4, nx), y: ny });
  }, [x, y, level]);

  useEffect(() => {
    if (level > 0) return;
    const onKey = (e: KeyboardEvent) => {
      const enabled = resolved.map((it, i) => (!it.separator && !it.title && !it.disabled ? i : -1)).filter((i) => i >= 0);
      if (e.key === 'Escape') onDone();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        const pos = enabled.indexOf(active);
        setActive(enabled[(pos + dir + enabled.length) % enabled.length] ?? -1);
      } else if (e.key === 'Enter' && active >= 0) {
        const it = resolved[active];
        if (it.run && !it.disabled) {
          onDone();
          it.run();
        }
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  return (
    <div className="menu" ref={ref} style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      {resolved.map((it, i) => {
        if (it.separator) return <div key={i} className="menu-sep" />;
        if (it.title) return <div key={i} className="menu-title">{it.title}</div>;
        return (
          <div
            key={i}
            className={`menu-item${it.disabled ? ' disabled' : ''}${active === i || sub?.index === i ? ' active' : ''}`}
            onMouseEnter={(e) => {
              setActive(i);
              if (it.submenu) {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setSub({ index: i, x: r.right + 2, y: r.top - 4 });
              } else setSub(null);
            }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (it.disabled || it.submenu) return;
              onDone();
              it.run?.();
            }}
          >
            <span className="check">{it.checked ? <Check size={13} /> : null}</span>
            {it.color ? <span className="dot" style={{ background: it.color }} /> : null}
            <span className="label">{it.label}</span>
            {it.shortcut ? <span className="shortcut">{formatShortcut(it.shortcut)}</span> : null}
            {it.submenu ? <ChevronRight size={13} className="faint" /> : null}
          </div>
        );
      })}
      {sub && resolved[sub.index]?.submenu ? <MenuList items={resolved[sub.index].submenu!} x={sub.x} y={sub.y} onDone={onDone} level={level + 1} /> : null}
    </div>
  );
}

/** Root host, rendered once by the App. */
export function MenuHost() {
  const open = useMenu((s) => s.open);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.menu')) closeMenu();
    };
    const onBlur = () => closeMenu();
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onBlur);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onBlur);
    };
  }, [open]);
  if (!open) return null;
  return createPortal(<MenuList key={`${open.x},${open.y}`} items={open.items} x={open.x} y={open.y} onDone={closeMenu} />, document.body);
}
