import { KeyRound } from 'lucide-react';
import { t } from '../lib/i18n.js';

// The browser never reveals which passkey provider failed, so Authenticator is asked about, not blamed.
export default function PasskeyRegistrationHelp({ errorName, formSaved = false }) {
  return (
    <aside className="flex flex-col gap-3 border-l-4 border-[var(--accent)] bg-[var(--app-surface-muted)] p-4 text-sm" aria-label={t('auth.registrationHelpTitle')}>
      <div className="flex items-center gap-2 font-semibold">
        <KeyRound size={18} className="shrink-0" aria-hidden="true" />
        <span>{t('auth.registrationHelpTitle')}</span>
      </div>
      <p className="m-0">{t('auth.registrationHelpDescription')}</p>
      <ol className="m-0 flex list-decimal flex-col gap-1 pl-5">
        <li>{t('auth.registrationHelpStepSettings')}</li>
        <li>{t('auth.registrationHelpStepPasswords')}</li>
        <li>{t('auth.registrationHelpStepRetry')}</li>
      </ol>
      {formSaved && <p className="m-0 text-[var(--text-secondary)]">{t('auth.registrationHelpKept')}</p>}
      <details>
        <summary className="cursor-pointer py-2 font-semibold">{t('auth.registrationHelpAuthenticatorTitle')}</summary>
        <p className="m-0">{t('auth.registrationHelpAuthenticator')}</p>
      </details>
      <details>
        <summary className="cursor-pointer py-2 font-semibold">{t('auth.registrationHelpStillFailingTitle')}</summary>
        <p className="m-0">{t('auth.registrationHelpStillFailing', { code: errorName })}</p>
      </details>
    </aside>
  );
}
