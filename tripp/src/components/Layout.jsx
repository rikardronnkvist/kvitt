import { Link, Outlet, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import Logo from './Logo.jsx';
import { clearToken } from '../lib/session.js';
import { t } from '../lib/i18n.js';

export default function Layout() {
  const navigate = useNavigate();
  const logout = () => {
    clearToken();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 border-b" style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}>
        <div className="mx-auto flex min-h-16 max-w-xl items-center justify-between gap-2 px-4">
          <Link to="/" className="flex min-w-0 items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left shadow-[var(--shadow-soft)]">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg">
              <Logo size={32} />
            </div>
            <div className="min-w-0">
              <p className="m-0 text-sm font-semibold">{t('app.name')}</p>
              <p className="m-0 truncate text-xs text-secondary">{t('app.headerTagline')}</p>
            </div>
          </Link>
          <button type="button" onClick={logout} className="flex min-h-11 items-center gap-1 px-2 text-sm text-secondary">
            <LogOut size={16} aria-hidden="true" />
            {t('common.logout')}
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-xl px-4 pb-16 pt-4">
        <Outlet />
      </main>
    </div>
  );
}
