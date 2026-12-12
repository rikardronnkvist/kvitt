import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { get } from '../api/client.js';
import ErrorText from '../components/ErrorText.jsx';
import Logo from '../components/Logo.jsx';
import { t } from '../lib/i18n.js';
import { getTagline } from '../lib/tagline.js';

export default function About() {
  const navigate = useNavigate();
  const [kvittOrigin, setKvittOrigin] = useState('');
  const [settingsError, setSettingsError] = useState('');

  useEffect(() => {
    let active = true;
    get('/api/settings')
      .then((settings) => {
        const value = settings?.tripp?.kvitt_public_origin;
        if (typeof value !== 'string' || !URL.canParse(value)) {
          throw new Error(t('about.infoLoadFailed'));
        }
        const origin = new URL(value);
        if (!(origin.protocol === 'https:' || (origin.protocol === 'http:' && origin.hostname === 'localhost'))
          || origin.origin !== value || origin.username || origin.password) {
          throw new Error(t('about.infoLoadFailed'));
        }
        if (active) setKvittOrigin(origin.origin);
      })
      .catch((error) => {
        if (active) setSettingsError(error.message || t('about.infoLoadFailed'));
      });
    return () => { active = false; };
  }, []);

  return (
    <div className="min-h-dvh bg-[var(--app-bg)]">
      <header className="border-b border-[var(--border)] bg-[var(--surface)] backdrop-blur-xl">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
          <div className="mx-auto flex h-16 max-w-[960px] items-center justify-between gap-4">
            <Link to="/login" className="flex min-w-0 items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left shadow-[var(--shadow-soft)]">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--accent-soft)]">
                <Logo size={32} />
              </div>
              <div className="min-w-0">
                <p className="m-0 text-sm font-semibold">{t('app.name')}</p>
                <p className="m-0 truncate text-xs text-secondary">{getTagline()}</p>
              </div>
            </Link>
            <button type="button" onClick={() => navigate(-1)} className="btn-secondary flex shrink-0 items-center gap-2 !px-4 !py-3 text-sm !leading-[1.5]">
              <ArrowLeft size={16} aria-hidden="true" />
              {t('common.back')}
            </button>
          </div>
        </div>
      </header>

      <main aria-label={t('about.title')} className="mx-auto max-w-[1280px] px-4 pb-24 pt-6 sm:px-6 lg:pb-10">
        <div className="mx-auto max-w-[960px] space-y-6">
          <section className="card about-card flex items-center gap-5 p-5">
            <img src="/android-chrome-192x192.png" alt={t('app.name')} className="h-28 w-28 shrink-0 rounded-2xl shadow-[var(--shadow-soft)]" />
            <p className="text-secondary">{t('about.intro')}</p>
          </section>
          <section className="card about-card p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-secondary">{t('about.loginHeading')}</h2>
            <p className="text-secondary">{t('about.loginIntro')}</p>
            <p className="mt-3 text-secondary">
              {t('about.loginVaultPrefix')}{' '}
              <span className="font-medium">{t('about.loginVaultIcloud')}</span>,{' '}
              <span className="font-medium">{t('about.loginVaultGoogle')}</span>{' '}
              {t('about.loginVaultOr')}{' '}
              <span className="font-medium">{t('about.loginVaultBitwarden')}</span>.{' '}
              {t('about.loginVaultSuffix')}
            </p>
          </section>
          <section className="card about-card p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-secondary">{t('about.moreInfoHeading')}</h2>
            <p className="text-secondary">{t('about.moreInfoText')}</p>
            {kvittOrigin ? (
              <a href={`${kvittOrigin}/about`} className="mt-3 inline-block text-brand underline">{t('about.kvittAboutLink')}</a>
            ) : (
              <div className="mt-3 text-sm text-secondary">
                <ErrorText message={settingsError} />
                {!settingsError && t('common.loading')}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
