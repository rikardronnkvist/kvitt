import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Cable, FolderPlus, Home, Info, KeyRound, LogOut, Menu, ScanLine, Settings, UserCircle2 } from 'lucide-react';
import Logo from './Logo.jsx';
import ErrorText from './ErrorText.jsx';
import QrScannerModal from './QrScannerModal.jsx';
import { useQrScanner } from '../hooks/useQrScanner.js';
import { get } from '../api/client.js';
import { clearToken } from '../lib/session.js';
import { t } from '../lib/i18n.js';
import { getTagline } from '../lib/tagline.js';

function KvittIcon({ origin }) {
  return <img src={`${origin}/icon-192.png`} alt="" loading="lazy" className="ml-auto h-4 w-4 shrink-0" />;
}

export default function Layout() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { scannerOpen, openScanner, closeScanner, onDetected } = useQrScanner();
  const [menuOpen, setMenuOpen] = useState(false);
  const [kvittOrigin, setKvittOrigin] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [isAdmin, setIsAdmin] = useState(null);
  const [profileError, setProfileError] = useState('');
  const menuRef = useRef(null);
  const menuButtonRef = useRef(null);
  const isTripView = /^\/trips\/[^/]+\/?$/.test(pathname) && !/^\/trips\/new\/?$/.test(pathname);

  useEffect(() => {
    let active = true;
    get('/api/settings')
      .then((settings) => {
        const origin = settings?.tripp?.kvitt_public_origin;
        if (typeof origin !== 'string' || !origin) throw new Error(t('common.genericError'));
        if (active) setKvittOrigin(origin);
      })
      .catch((error) => {
        if (active) setSettingsError(error.message);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    get('/api/auth/me')
      .then(({ user }) => {
        if (!user || ![true, false, 0, 1].includes(user.is_admin)) {
          throw new Error(t('common.profileLoadFailed'));
        }
        if (active) setIsAdmin(Boolean(user.is_admin));
      })
      .catch((error) => {
        if (active) setProfileError(error.message || t('common.profileLoadFailed'));
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menuOpen]);

  const logout = () => {
    clearToken();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-50 border-b bg-transparent backdrop-blur-xl" style={{ borderColor: 'var(--border)' }}>
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
        <div className="mx-auto flex h-16 max-w-[960px] items-center justify-between gap-4">
          <Link to="/" className="flex min-w-0 items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left shadow-[var(--shadow-soft)]">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg">
              <Logo size={32} />
            </div>
            <div className="min-w-0">
              <p className="m-0 text-sm font-semibold">{t('app.name')}</p>
              <p className="m-0 truncate text-xs text-secondary">{getTagline()}</p>
            </div>
          </Link>
          <div className="relative shrink-0" ref={menuRef}>
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMenuOpen(!menuOpen)}
              aria-label={t(menuOpen ? 'common.closeMenu' : 'common.openMenu')}
              aria-expanded={menuOpen}
              aria-controls="app-menu"
              className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-left"
            >
              <Menu size={20} aria-hidden="true" />
            </button>
            <nav id="app-menu" hidden={!menuOpen} aria-label={t('common.menu')} className="app-menu absolute right-0 top-full z-50 mt-1.5 w-52 rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1 shadow-[var(--shadow-strong)]">
              <Link to="/" onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 px-3 text-sm hover:bg-[var(--accent-soft)]">
                <Home size={16} className="text-secondary" aria-hidden="true" />{t('common.myTrips')}
              </Link>
              <Link to="/trips/new" onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 px-3 text-sm hover:bg-[var(--accent-soft)]">
                <FolderPlus size={16} className="text-secondary" aria-hidden="true" />{t('common.createTrip')}
              </Link>
              <button type="button" onClick={() => { setMenuOpen(false); openScanner(); }} className="flex w-full items-center gap-3 text-left md:hidden hover:bg-[var(--accent-soft)]">
                <ScanLine size={16} aria-hidden="true" />{t('common.scanQr')}
              </button>
              <div className="my-1 border-t border-[var(--border)]" />
              {kvittOrigin ? (
                <>
                  <a href={`${kvittOrigin}/?account=profile`} className="flex min-h-11 items-center gap-3 px-3 text-sm hover:bg-[var(--accent-soft)]">
                    <UserCircle2 size={16} aria-hidden="true" />{t('account.editProfile')}
                    <KvittIcon origin={kvittOrigin} />
                  </a>
                  <a href={`${kvittOrigin}/?account=passkeys`} className="flex min-h-11 items-center gap-3 px-3 text-sm hover:bg-[var(--accent-soft)]">
                    <KeyRound size={16} aria-hidden="true" />{t('account.myPasskeys')}
                    <KvittIcon origin={kvittOrigin} />
                  </a>
                  <a href={`${kvittOrigin}/?account=apps`} className="flex min-h-11 items-center gap-3 px-3 text-sm hover:bg-[var(--accent-soft)]">
                    <Cable size={16} aria-hidden="true" />{t('account.myApplications')}
                    <KvittIcon origin={kvittOrigin} />
                  </a>
                </>
              ) : (
                <div className="px-3 py-2 text-sm"><ErrorText message={settingsError} />{!settingsError && t('common.loading')}</div>
              )}
              <div className="my-1 border-t border-[var(--border)]" />
              {profileError && <div className="px-3 py-2"><ErrorText message={profileError} /></div>}
              {isAdmin && kvittOrigin && (
                <>
                  <a href={`${kvittOrigin}/admin`} onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 px-3 text-sm hover:bg-[var(--accent-soft)]">
                    <Settings size={16} aria-hidden="true" />{t('account.adminPanel')}
                    <KvittIcon origin={kvittOrigin} />
                  </a>
                  <div className="my-1 border-t border-[var(--border)]" />
                </>
              )}
              {kvittOrigin && (
                <a href={`${kvittOrigin}/`} onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 px-3 text-sm hover:bg-[var(--accent-soft)]">
                  <img src={`${kvittOrigin}/icon-192.png`} alt="" className="h-4 w-4 shrink-0" />
                  {t('account.kvittLink')}
                </a>
              )}
              <Link to="/about" onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 px-3 text-sm hover:bg-[var(--accent-soft)]">
                <Info size={16} aria-hidden="true" />{t('auth.aboutLink')}
              </Link>
              <button type="button" onClick={logout} className="app-menu-logout flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm text-[var(--no)] hover:bg-[var(--accent-soft)]">
                <LogOut size={16} aria-hidden="true" />{t('common.logout')}
              </button>
            </nav>
          </div>
        </div>
        </div>
      </header>
      <main className={`mx-auto px-4 pb-16 pt-4 ${pathname === '/' || isTripView ? 'max-w-[960px]' : 'max-w-xl'}`}>
        <Outlet />
      </main>
      {scannerOpen && <QrScannerModal onClose={closeScanner} onDetected={onDetected} />}
    </div>
  );
}
