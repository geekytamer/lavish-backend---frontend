import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useApp } from '../context/app-context.js';
import { EmptyState } from './States.jsx';
import { t } from '../i18n/index.js';

/** Signed-in admin or vendor only. Everyone else goes to the login page. */
export function RequireAuth() {
  const { isAuthed } = useApp();
  const location = useLocation();
  if (!isAuthed) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

/**
 * Restricts a route to certain roles. This only controls what the dashboard
 * shows; the API enforces the same rules on every request.
 */
export function RequireRole({ roles }) {
  const { role } = useApp();
  if (!roles.includes(role)) return <Forbidden />;
  return <Outlet />;
}

export function Forbidden() {
  return (
    <div className="card forbidden">
      <EmptyState
        icon={ShieldAlert}
        title={t("You don't have access to this page")}
        message={t("This area is for Lavish administrators. If you think this is a mistake, contact the Lavish team.")}
        action={
          <Link className="btn primary" to="/">
            {t("Back to dashboard")}
          </Link>
        }
      />
    </div>
  );
}
