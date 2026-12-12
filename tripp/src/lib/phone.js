// Kept in sync with Kvitt's phone formatting; the apps have separate Docker build contexts.
export function sanitizePhoneInput(value) {
  return String(value ?? '').replace(/[^\d+\-\s]/g, '');
}

export function formatPhoneNumber(value, format = 'swedish') {
  const raw = sanitizePhoneInput(value).trim();
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';

  if (format === 'norwegian') {
    if (digits.startsWith('0047')) digits = digits.slice(4);
    else if (digits.startsWith('47')) digits = digits.slice(2);
    else if (digits.startsWith('0') && digits.length === 9) digits = digits.slice(1);
    return digits.length === 8 ? `+47 ${digits.slice(0, 3)} ${digits.slice(3, 5)} ${digits.slice(5, 8)}` : raw;
  }

  if (digits.startsWith('0046')) digits = digits.slice(2);
  if (digits.startsWith('46')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length !== 9) return raw;
  if (format === 'international') return `+46 ${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 7)} ${digits.slice(7, 9)}`;
  if (format === 'national') return `0${digits.slice(0, 2)}-${digits.slice(2, 5)} ${digits.slice(5, 7)} ${digits.slice(7, 9)}`;
  return `+46-${digits.slice(0, 2)}-${digits.slice(2, 5)} ${digits.slice(5, 7)} ${digits.slice(7, 9)}`;
}

export function getPhonePlaceholder(format = 'swedish') {
  if (format === 'norwegian') return '+47 123 45 678';
  if (format === 'international') return '+46 70 123 45 67';
  if (format === 'national') return '070-123 45 67';
  return '+46-70-123 45 67';
}
