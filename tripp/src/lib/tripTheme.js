// Keep this palette and its ordering aligned with Kvitt's group themes.
export const TRIP_THEMES = [
  { id: 'fjord-teal', base: '#0F766E' },
  { id: 'slate-blue', base: '#4F6D8A' },
  { id: 'moss-green', base: '#5F7D4E' },
  { id: 'clay-rust', base: '#B25D3D' },
  { id: 'dusty-rose', base: '#B46A7A' },
  { id: 'aubergine', base: '#6E4E73' },
  { id: 'mustard-gold', base: '#B38A2E' },
  { id: 'storm-gray', base: '#5C6B73' },
  { id: 'petrol-blue', base: '#2F6F7E' },
  { id: 'terracotta', base: '#C06A4A' },
];

export function getTripTheme(trip) {
  const theme = trip.theme_color
    ? TRIP_THEMES.find((entry) => entry.id === trip.theme_color) ?? TRIP_THEMES[0]
    : TRIP_THEMES[(trip.theme_reference_id ?? trip.id) % TRIP_THEMES.length];
  return {
    ...theme,
    bgSoft: `color-mix(in srgb, ${theme.base} 18%, var(--surface))`,
    borderSoft: `color-mix(in srgb, ${theme.base} 45%, var(--border))`,
  };
}
