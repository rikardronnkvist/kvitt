export const AVATAR_ICON_IDS = Object.freeze([
  'karbin', 'kamkil', 'kil', 'isyxa', 'hjalm',
  'kalkpase', 'rep', 'slinga', 'pannlampa', 'talt',
  'topp', 'block', 'kasa', 'kompass', 'gran',
  'stenrose', 'ryggsack', 'kanga', 'natt', 'lagereld',
  'toppflagga', 'snoflinga', 'karta', 'bult', 'sol',
]);

export function toAvatarIconUrl(iconId) {
  return AVATAR_ICON_IDS.includes(iconId) ? `/uploads/avatar-icons/${iconId}.svg` : '';
}

/** Random icon that nobody else uses, falling back to any icon other than the current one. */
export function pickRandomFreeIcon(takenIcons, currentIcon, random = Math.random) {
  const taken = new Set(takenIcons);
  const free = AVATAR_ICON_IDS.filter((iconId) => !taken.has(iconId) && iconId !== currentIcon);
  const candidates = free.length ? free : AVATAR_ICON_IDS.filter((iconId) => iconId !== currentIcon);
  return candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
}
