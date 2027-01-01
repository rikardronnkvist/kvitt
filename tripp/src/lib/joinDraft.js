const KEY_PREFIX = 'tripp_join_draft:';
const ANSWERS = new Set(['yes', 'maybe', 'no']);

// Keeps the form while the user visits iOS Settings, where Safari may unload the tab.
// sessionStorage limits it to this tab. Storage can be unavailable, so every access is best effort.
export function loadJoinDraft(token) {
  const draft = { name: '', phone: '', interest: null, dateVotes: {} };
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY_PREFIX + token));
    if (!stored || typeof stored !== 'object') return draft;
    if (typeof stored.name === 'string') draft.name = stored.name.slice(0, 100);
    if (typeof stored.phone === 'string') draft.phone = stored.phone.slice(0, 30);
    if (ANSWERS.has(stored.interest)) draft.interest = stored.interest;
    draft.dateVotes = Object.fromEntries(
      Object.entries(stored.dateVotes ?? {}).filter(([id, answer]) => /^\d+$/u.test(id) && ANSWERS.has(answer)),
    );
  } catch {
    // Start with an empty form.
  }
  return draft;
}

export function saveJoinDraft(token, draft) {
  try {
    sessionStorage.setItem(KEY_PREFIX + token, JSON.stringify(draft));
  } catch {
    // The form still works without a saved draft.
  }
}

export function clearJoinDraft(token) {
  try {
    sessionStorage.removeItem(KEY_PREFIX + token);
  } catch {
    // Nothing to clear.
  }
}
