import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import Logo from '../components/Logo.jsx';
import { t } from '../lib/i18n.js';

export default function About() {
  return (
    <main className="mx-auto min-h-dvh max-w-3xl space-y-6 px-4 py-12">
      <Link to="/login" className="inline-flex items-center gap-2 text-sm text-brand">
        <ArrowLeft size={16} aria-hidden="true" />
        {t('about.backToLogin')}
      </Link>
      <section className="card space-y-6 p-6 sm:p-8">
        <div className="flex items-center gap-4">
          <Logo size={64} />
          <h1 className="m-0 text-2xl font-semibold">{t('about.title')}</h1>
        </div>
        <p className="m-0 text-secondary">{t('about.intro')}</p>
        {['planning', 'expenses', 'account'].map((topic) => (
          <div key={topic} className="space-y-2">
            <h2 className="m-0 text-lg font-semibold">{t(`about.${topic}Heading`)}</h2>
            <p className="m-0 text-secondary">{t(`about.${topic}Text`)}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
