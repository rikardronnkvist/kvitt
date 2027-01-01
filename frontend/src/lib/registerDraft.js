const KEY_PREFIX = 'kvitt_register_draft:';

// Keeps the form while the user visits iOS Settings, where Safari may unload the tab.
// The phone number is left out on purpose: it should not be stored in clear text.
// sessionStorage limits it to this tab. Storage can be unavailable, so every access is best effort.
export function loadRegisterDraft(token) {
  const draft = { full_name: '' };
  if (!token) return draft;
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY_PREFIX + token));
    if (typeof stored?.full_name === 'string') draft.full_name = stored.full_name.slice(0, 100);
  } catch {
    // Start with an empty form.
  }
  return draft;
}

export function saveRegisterDraft(token, draft) {
  try {
    sessionStorage.setItem(KEY_PREFIX + token, JSON.stringify({ full_name: draft.full_name }));
  } catch {
    // The form still works without a saved draft.
  }
}

export function clearRegisterDraft(token) {
  try {
    sessionStorage.removeItem(KEY_PREFIX + token);
  } catch {
    // Nothing to clear.
  }
}
