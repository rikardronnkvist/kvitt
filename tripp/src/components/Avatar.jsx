export default function Avatar({ person, size = 32 }) {
  const initials = person.initials || (person.full_name || '?').split(/\s+/u).map((part) => part[0]).join('').slice(0, 2).toUpperCase();
  if (person.avatar_url) {
    return <img src={person.avatar_url} alt="" width={size} height={size} className="rounded-full object-cover" style={{ width: size, height: size }} />;
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center justify-center rounded-full text-xs font-semibold"
      style={{ width: size, height: size, background: 'var(--accent-soft)', color: 'var(--accent)' }}
    >
      {initials}
    </span>
  );
}
