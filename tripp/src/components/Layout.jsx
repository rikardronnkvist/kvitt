import { Link, Outlet, useNavigate } from 'react-router-dom';
import { LogOut, Mountain } from 'lucide-react';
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
        <div className="mx-auto flex max-w-xl items-center justify-between px-4 py-3">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold" style={{ color: 'var(--text)' }}>
            <Mountain size={22} className="text-accent" aria-hidden="true" />
            {t('app.name')}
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
