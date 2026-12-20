import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { ui, useUI } from '../state/ui';

export function Toasts() {
  const toasts = useUI((s) => s.toasts);
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role="status">
          {t.kind === 'error' ? <XCircle size={15} /> : t.kind === 'warn' ? <AlertTriangle size={15} /> : t.kind === 'success' ? <CheckCircle2 size={15} /> : <Info size={15} />}
          <div className="col grow" style={{ minWidth: 0 }}>
            <span>{t.text}</span>
            {t.detail ? (
              <span className="faint" style={{ fontSize: 11, wordBreak: 'break-word' }}>
                {t.detail}
              </span>
            ) : null}
          </div>
          {t.action ? (
            <button
              className="btn small"
              onClick={() => {
                t.action!.run();
                ui.dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          ) : null}
          <button className="icon-btn sm" onClick={() => ui.dismiss(t.id)} title="Dismiss">
            <X />
          </button>
        </div>
      ))}
    </div>
  );
}
