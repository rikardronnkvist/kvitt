import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, QrCode, UserPlus } from 'lucide-react';
import Logo from '../components/Logo.jsx';
import { get, post } from '../api/client.js';
import { getPasskeyErrorMessage, registerWithPasskey } from '../auth/passkey.js';
import ErrorText from '../components/ErrorText.jsx';
import AnswerButtons from '../components/AnswerButtons.jsx';
import PasskeyLogin from '../components/PasskeyLogin.jsx';
import DevboxLogin from '../components/DevboxLogin.jsx';
import QrLoginModal from '../components/QrLoginModal.jsx';
import EmbeddedBrowserNotice from '../components/EmbeddedBrowserNotice.jsx';
import PasskeyRegistrationHelp from '../components/PasskeyRegistrationHelp.jsx';
import MarkdownText from '../components/MarkdownText.jsx';
import { useTripTitle } from '../hooks/useTripTitle.js';
import { formatRange, formatRangeDetail } from '../lib/format.js';
import { isAppleMobile, isEmbeddedBrowser } from '../lib/embeddedBrowser.js';
import { clearJoinDraft, loadJoinDraft, saveJoinDraft } from '../lib/joinDraft.js';
import { getToken, setToken } from '../lib/session.js';
import { t } from '../lib/i18n.js';
import { formatPhoneNumber, getPhonePlaceholder, sanitizePhoneInput } from '../lib/phone.js';

export function InviteSummary({ invite }) {
  return (
    <>
      <div className="card flex flex-col gap-2 p-5">
        <p className="m-0 text-xs font-semibold uppercase tracking-wide text-secondary">{t('join.title')}</p>
        <h1 className="m-0 text-2xl font-bold">{invite.name}</h1>
        {invite.description && <MarkdownText>{invite.description}</MarkdownText>}
      </div>
      <div className="card flex flex-col gap-2 p-5">
        <p className="m-0 text-sm text-secondary">
          {invite.created_by_name ? `${t('join.invitedBy', { name: invite.created_by_name })} · ` : ''}
          {t('join.participants', { count: invite.participant_count })}
        </p>
      </div>
    </>
  );
}

function InviteDateInfo({ option }) {
  return (
    <div>
      <p className="m-0 text-sm font-semibold">{formatRange(option.start_date, option.end_date)}</p>
      <p className="m-0 text-xs text-secondary">
        {formatRangeDetail(option.start_date, option.end_date)}{option.note ? ` · ${option.note}` : ''}
      </p>
    </div>
  );
}

export function InviteDateVotes({ options, interest, dateVotes, disabled, onChange }) {
  if (options.length === 0) return null;
  if (options.length === 1) {
    return (
      <div className="card flex items-start gap-2 p-4">
        <CalendarDays size={16} aria-hidden="true" />
        <InviteDateInfo option={options[0]} />
      </div>
    );
  }
  if (interest === 'no') return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="m-0 text-sm font-semibold">{t('join.dateVotes')}</h2>
      {options.map((option) => (
        <div key={option.id} className="card flex flex-col gap-2 p-4">
          <InviteDateInfo option={option} />
          <AnswerButtons
            label={formatRange(option.start_date, option.end_date)}
            labels={{ yes: t('trip.answers.yes'), maybe: t('trip.answers.maybe'), no: t('trip.answers.no') }}
            value={dateVotes[option.id] ?? null}
            disabled={disabled}
            onChange={(answer) => onChange(option.id, answer)}
          />
        </div>
      ))}
    </section>
  );
}

export default function JoinTrip() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [draft] = useState(() => loadJoinDraft(token));
  const [invite, setInvite] = useState(null);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState('');
  const [registrationError, setRegistrationError] = useState('');
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(draft.name);
  const [phone, setPhone] = useState(draft.phone);
  const [settings, setSettings] = useState(null);
  const [settingsError, setSettingsError] = useState('');
  const [devboxAvailable, setDevboxAvailable] = useState(null);
  const [devboxExpanded, setDevboxExpanded] = useState(false);
  const devboxHeadingRef = useRef(null);
  const [loggedIn, setLoggedIn] = useState(Boolean(getToken()));
  const [interest, setInterest] = useState(draft.interest);
  const [dateVotes, setDateVotes] = useState(draft.dateVotes);
  const [qrLoginOpen, setQrLoginOpen] = useState(false);
  const [passkeyFailed, setPasskeyFailed] = useState(false);
  const [registrationHelp, setRegistrationHelp] = useState('');
  const interestRef = useRef(draft.interest);
  const dateVotesRef = useRef(draft.dateVotes);

  useTripTitle(invite?.name);

  useEffect(() => {
    get(`/api/trip-invites/${encodeURIComponent(token)}`)
      .then((data) => {
        // A restored draft can hold votes for date options that have been removed since.
        const optionIds = new Set(data.trip.date_options.map((option) => String(option.id)));
        const votes = Object.fromEntries(Object.entries(dateVotesRef.current).filter(([id]) => optionIds.has(id)));
        dateVotesRef.current = votes;
        setDateVotes(votes);
        setInvite(data.trip);
      })
      .catch(() => setInvalid(true));
  }, [token]);

  useEffect(() => {
    saveJoinDraft(token, { name, phone, interest, dateVotes });
  }, [token, name, phone, interest, dateVotes]);

  useEffect(() => {
    if (loggedIn) return undefined;
    let active = true;
    get('/api/settings')
      .then((data) => { if (active) setSettings(data); })
      .catch((err) => { if (active) setSettingsError(err.message); });
    return () => { active = false; };
  }, [loggedIn]);

  const accept = async (answer) => {
    if (!answer) {
      setError(t('join.chooseFirst'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const date_votes = answer === 'no' ? [] : Object.entries(dateVotesRef.current)
        .map(([option_id, vote]) => ({ option_id: Number(option_id), answer: vote }));
      const result = await post(`/api/trip-invites/${encodeURIComponent(token)}/accept`, { interest: answer, date_votes });
      clearJoinDraft(token);
      navigate(`/trips/${encodeURIComponent(result.trip_slug)}`, { replace: true });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const register = async (event) => {
    event.preventDefault();
    if (!interestRef.current) {
      setError(t('join.chooseFirst'));
      return;
    }
    setBusy(true);
    setError('');
    setRegistrationError('');
    setRegistrationHelp('');
    try {
      const formattedPhone = settings.phone_enabled ? formatPhoneNumber(phone, settings.phone_format) : '';
      const data = devboxAvailable
        ? await post('/api/auth/devbox/register', { displayName: name.trim(), phone: formattedPhone, registration_token: token })
        : await registerWithPasskey(name.trim(), formattedPhone, token);
      setToken(data.token);
      setLoggedIn(true);
      await accept(interestRef.current);
    } catch (err) {
      setRegistrationError(getPasskeyErrorMessage(err, 'register'));
      if (!devboxAvailable && !err.status) {
        if (err.name === 'NotAllowedError' && isAppleMobile(navigator) && !isEmbeddedBrowser(navigator.userAgent)) {
          setRegistrationHelp(err.name);
        } else if (err.name !== 'InvalidStateError') {
          setPasskeyFailed(true);
        }
      }
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-5 px-4 py-8">
      <div className="flex items-center justify-center gap-2 text-xl font-bold text-brand">
        <Logo size={36} />{t('app.name')}
      </div>

      {invalid && <ErrorText message={t('join.invalid')} />}
      {!invite && !invalid && <p className="text-center text-secondary">{t('common.loading')}</p>}

      {invite && (
        <>
          <EmbeddedBrowserNotice forceShow={passkeyFailed} />
          <InviteSummary invite={invite} />

          <ErrorText message={error} />

          <div className="flex flex-col gap-2">
            <p className="m-0 text-sm font-semibold">{t('trip.interestTitle')}</p>
            <AnswerButtons
              label={t('trip.interestTitle')}
              labels={{ yes: t('trip.interest.yes'), maybe: t('trip.interest.maybe'), no: t('trip.interest.no') }}
              value={interest}
              allowClear={false}
              disabled={busy}
              onChange={(answer) => {
                interestRef.current = answer;
                setInterest(answer);
                if (answer === 'no') {
                  dateVotesRef.current = {};
                  setDateVotes({});
                }
              }}
            />
            {!interest && <p className="m-0 text-sm text-secondary">{t(loggedIn ? 'join.chooseAfterLogin' : devboxAvailable ? 'join.chooseDevboxFirst' : 'join.chooseFirst')}</p>}
          </div>

          <InviteDateVotes options={invite.date_options} interest={interest} dateVotes={dateVotes} disabled={busy} onChange={(optionId, answer) => {
            const next = { ...dateVotesRef.current };
            if (answer === null) delete next[optionId];
            else next[optionId] = answer;
            dateVotesRef.current = next;
            setDateVotes(next);
          }} />

          {loggedIn && (
            <button type="button" className="btn-secondary" disabled={busy || !interest} onClick={() => void accept(interest)}>
              {t('join.submit')}
            </button>
          )}

          {!loggedIn && (
            <>
              <div className="card flex flex-col gap-3 p-5">
                <p className="m-0 text-sm font-semibold">{t('auth.alreadyHaveAccount')}</p>
                <PasskeyLogin disabled={busy || devboxAvailable === null || (!devboxAvailable && !interest)} onOpenDevbox={devboxAvailable ? () => { setDevboxExpanded(true); devboxHeadingRef.current?.focus(); } : undefined} onPasskeyFailure={() => setPasskeyFailed(true)} onLoggedIn={() => { setLoggedIn(true); void accept(interestRef.current); }} />
                <button type="button" className="btn-secondary flex w-full items-center justify-center gap-2" disabled={busy || !interest} onClick={() => setQrLoginOpen(true)}>
                  <QrCode size={16} aria-hidden="true" />{t('auth.loginQr')}
                </button>
                <DevboxLogin disabled={busy} onAvailability={setDevboxAvailable} expanded={devboxExpanded} setExpanded={setDevboxExpanded} headingRef={devboxHeadingRef} onLoggedIn={() => {
                  setError('');
                  setLoggedIn(true);
                  if (interestRef.current) void accept(interestRef.current);
                }} />
              </div>
              <form onSubmit={register} className="card flex flex-col gap-3 p-5">
                <p className="m-0 text-sm font-semibold">{t('auth.newHere')}</p>
                <label className="flex flex-col gap-1 text-sm" htmlFor="register-name">
                  {t('auth.fullName')}
                  <input id="register-name" className="field" required minLength={3} maxLength={100} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} />
                </label>
                {settings?.phone_enabled && (
                  <label className="flex flex-col gap-1 text-sm" htmlFor="register-phone">
                    {t('auth.phoneLabel')}
                    <input id="register-phone" className="field" type="tel" maxLength={30} autoComplete="tel" pattern="[\d+\-\s]*" placeholder={getPhonePlaceholder(settings.phone_format)} value={phone} onChange={(event) => { setPhone(sanitizePhoneInput(event.target.value)); setRegistrationError(''); }} onBlur={(event) => setPhone(formatPhoneNumber(event.target.value, settings.phone_format))} />
                  </label>
                )}
                <ErrorText message={settingsError} />
                <ErrorText message={registrationError} />
                {registrationHelp && <PasskeyRegistrationHelp errorName={registrationHelp} />}
                <button type="submit" className="btn-secondary flex items-center justify-center gap-2" disabled={busy || !interest || name.trim().length < 3 || !settings || devboxAvailable === null}>
                  <UserPlus size={16} aria-hidden="true" />{t(devboxAvailable ? 'auth.createDevboxAccount' : registrationHelp ? 'auth.retryCreateAccount' : 'auth.createAccount')}
                </button>
              </form>
            </>
          )}
        </>
      )}
      {qrLoginOpen && <QrLoginModal onClose={() => setQrLoginOpen(false)} onLoggedIn={() => { setQrLoginOpen(false); setLoggedIn(true); void accept(interestRef.current); }} />}
    </main>
  );
}
