export default function ErrorText({ message }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg px-3 py-2 text-sm" style={{ background: 'var(--no-soft)', color: 'var(--no)' }}>
      {message}
    </p>
  );
}
