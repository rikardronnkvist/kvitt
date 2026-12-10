const STYLES = {
  yes: { color: 'var(--yes)', background: 'var(--yes-soft)' },
  maybe: { color: 'var(--maybe)', background: 'var(--maybe-soft)' },
  no: { color: 'var(--no)', background: 'var(--no-soft)' },
};

// Three-way answer; clicking the selected answer clears it.
export default function AnswerButtons({ value, labels, onChange, disabled, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-2">
      {['yes', 'maybe', 'no'].map((answer) => {
        const selected = value === answer;
        return (
          <button
            key={answer}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(selected ? null : answer)}
            className="min-h-11 flex-1 rounded-lg border px-2 text-sm font-semibold"
            style={selected
              ? { ...STYLES[answer], borderColor: STYLES[answer].color }
              : { borderColor: 'var(--border)', background: 'var(--surface)', color: 'var(--text)' }}
          >
            {labels[answer]}
          </button>
        );
      })}
    </div>
  );
}
