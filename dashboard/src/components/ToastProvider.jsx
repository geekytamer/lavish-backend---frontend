import { useCallback, useMemo, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { ToastContext } from '../context/toast-context.js';
import { t } from '../i18n/index.js';

const ICONS = { success: CheckCircle2, error: AlertCircle, info: Info };

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id) => setToasts((list) => list.filter((tItem) => tItem.id !== id)), []);

  const notify = useCallback(
    ({ type = 'success', message, duration = 3500 }) => {
      const id = nextId.current++;
      setToasts((list) => [...list.slice(-3), { id, type, message }]);
      if (duration) setTimeout(() => dismiss(id), duration);
    },
    [dismiss],
  );

  const value = useMemo(() => ({ notify }), [notify]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((tItem) => {
          const Icon = ICONS[tItem.type] || Info;
          return (
            <div key={tItem.id} className={`toast ${tItem.type}`}>
              <Icon size={18} className="toast-icon" />
              <span className="break">{tItem.message}</span>
              <button type="button" onClick={() => dismiss(tItem.id)} aria-label={t("Dismiss")}>
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
