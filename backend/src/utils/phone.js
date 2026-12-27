export function normalizePhoneForComparison(phone, format) {
  if (!phone) return null;
  const compact = phone.replace(/[\s-]/gu, '');
  if (!/^\+?\d+$/u.test(compact)) return null;

  if (compact.startsWith('+')) return compact;
  if (compact.startsWith('00')) return `+${compact.slice(2)}`;
  if (compact.startsWith('46') && compact.length === 11) return `+${compact}`;
  if (compact.startsWith('47') && compact.length === 10) return `+${compact}`;
  if (format === 'norwegian') {
    if (compact.length === 8) return `+47${compact}`;
    if (compact.length === 9 && compact.startsWith('0')) return `+47${compact.slice(1)}`;
  } else if (compact.length > 1 && compact.startsWith('0')) {
    return `+46${compact.slice(1)}`;
  }
  return compact;
}
