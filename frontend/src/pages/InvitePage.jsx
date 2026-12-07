import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Users } from 'lucide-react';
import { post } from '../api/client.js';
import { parseUser } from '../lib/session.js';
import { getGroupTheme } from '../lib/groupTheme.js';
import { t } from '../lib/i18n.js';
import ErrorMessage from '../components/ErrorMessage.jsx';
import EmbeddedBrowserNotice from '../components/EmbeddedBrowserNotice.jsx';

export const PENDING_INVITE_TOKEN_KEY = 'pending_invite_token';

function getJoinButtonLabel(joining, hasPlaceholders) {
  if (joining) {
    return t('invitePage.joining');
  }
  if (hasPlaceholders) {
    return t('invitePage.joinAsNewPerson');
  }
  return t('invitePage.joinGroup');
}

export default function InvitePage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [inviteInfo, setInviteInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');
  const currentUser = parseUser();
  const isLoggedIn = Boolean(currentUser);

  useEffect(() => {
    document.title = 'Kvitt | Inbjudan';
    return () => { document.title = 'Kvitt'; };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);

    // Returns the group slug if the logged-in user already belongs to the group.
    // Failures are ignored so the regular invite flow is shown instead.
    const getExistingMembershipSlug = async () => {
      const authToken = localStorage.getItem('token');
      if (!authToken) return null;
      try {
        const res = await fetch(`/api/invite/${encodeURIComponent(token)}/membership`, {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (!res.ok) return null;
        const data = await res.json();
        return data.is_member && data.slug ? data.slug : null;
      } catch {
        return null;
      }
    };

    fetch(`/api/invite/${encodeURIComponent(token)}`)
      .then(async (res) => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || t('invitePage.invalidOrExpiredInvite'));
        }
        return res.json();
      })
      .then(async (data) => {
        if (!active) return;
        const memberSlug = await getExistingMembershipSlug();
        if (!active) return;
        if (memberSlug) {
          navigate(`/groups/${encodeURIComponent(memberSlug)}`, { replace: true });
          return;
        }
        setInviteInfo(data);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message);
        setLoading(false);
      });
    return () => { active = false; };
  }, [token, navigate]);

  const goToAuth = (path) => {
    sessionStorage.setItem(PENDING_INVITE_TOKEN_KEY, token);
    navigate(`${path}?invite=${encodeURIComponent(token)}`);
  };

  const accept = async (placeholderId) => {
    setJoining(true);
    setError('');
    try {
      const result = await post(`/api/invite/${encodeURIComponent(token)}/accept`, {
        ...(placeholderId ? { placeholder_id: placeholderId } : {}),
      });
      navigate(`/groups/${result.slug}`);
    } catch (err) {
      setError(err.message);
      setJoining(false);
    }
  };

  const theme = inviteInfo?.group?.theme_color
    ? getGroupTheme(inviteInfo.group.theme_color)
    : getGroupTheme('fjord-teal');

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="surface-card w-full max-w-md space-y-4 p-8 text-center">
          <div className="skeleton mx-auto h-8 w-48 rounded-md" />
          <div className="skeleton mx-auto h-4 w-64 rounded-md" />
        </div>
      </div>
    );
  }

  if (error && !inviteInfo) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <div className="surface-card w-full max-w-md space-y-4 p-8 text-center">
          <h1 className="text-xl font-semibold">{t('invitePage.invalidInviteTitle')}</h1>
          <ErrorMessage message={error} />
          {isLoggedIn && (
            <button type="button" className="btn-primary w-full" onClick={() => navigate('/')}>
              {t('invitePage.goHome')}
            </button>
          )}
          {!isLoggedIn && (
            <button type="button" className="btn-primary w-full" onClick={() => navigate('/login')}>
              {t('auth.login')}
            </button>
          )}
        </div>
      </div>
    );
  }

  const { group, placeholders } = inviteInfo;
  const hasPlaceholders = placeholders && placeholders.length > 0;

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <EmbeddedBrowserNotice />
        {/* Group header */}
        <div
          className="surface-card overflow-hidden"
          style={{ '--group-color': theme.base, '--group-rgb': theme.rgb }}
        >
          <div className="h-2 w-full" style={{ background: theme.base }} />
          <div className="flex items-center gap-4 p-6">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-white"
              style={{ background: theme.base }}
            >
              <Users className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">{t('invitePage.invitedTo')}</p>
              <h1 className="m-0 text-xl font-bold">{group.name}</h1>
            </div>
          </div>
        </div>

        {/* Not logged in */}
        {!isLoggedIn && (
          <div className="surface-card space-y-4 p-6">
            <p className="text-sm text-[var(--text-secondary)]">
              {t('invitePage.loginOrRegisterRequired')}
            </p>
            <button
              type="button"
              className="btn-primary w-full"
              onClick={() => goToAuth('/register')}
            >
              {t('auth.register')}
            </button>
            <button
              type="button"
              className="btn-secondary w-full"
              onClick={() => goToAuth('/login')}
            >
              {t('auth.login')}
            </button>
          </div>
        )}

        {/* Logged in */}
        {isLoggedIn && (
          <div className="surface-card space-y-5 p-6">
            {hasPlaceholders && (
              <>
                <div>
                  <h2 className="text-base font-semibold">{t('invitePage.isThisYouTitle')}</h2>
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">
                    {t('invitePage.isThisYouDescription')}
                  </p>
                </div>
                <ul className="space-y-2">
                  {placeholders.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        disabled={joining}
                        className="flex w-full items-center gap-3 rounded-lg border border-[var(--border-subtle)] px-4 py-3 text-left transition hover:border-[var(--group-color,var(--border-subtle))] hover:bg-[var(--app-surface-muted)] disabled:opacity-50"
                        style={{ '--group-color': theme.base }}
                        onClick={() => accept(p.id)}
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--app-surface-muted)] text-xs font-semibold">
                          {(p.full_name || '?').slice(0, 2).toUpperCase()}
                        </span>
                        <span className="font-medium">{p.full_name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                  <span className="text-xs text-[var(--text-muted)]">{t('invitePage.or')}</span>
                  <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                </div>
              </>
            )}

            <button
              type="button"
              disabled={joining}
              className={hasPlaceholders ? 'btn-secondary w-full' : 'btn-primary w-full'}
              onClick={() => accept(null)}
            >
                {getJoinButtonLabel(joining, hasPlaceholders)}
            </button>

            <ErrorMessage message={error} />
          </div>
        )}
      </div>
    </div>
  );
}
