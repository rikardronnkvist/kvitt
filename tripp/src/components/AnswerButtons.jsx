const STYLES = {
  yes: { color: 'var(--yes)', background: 'var(--yes-soft)' },
  maybe: { color: 'var(--maybe)', background: 'var(--maybe-soft)' },
  no: { color: 'var(--no)', background: 'var(--no-soft)' },
};

// By default, pressing the selected answer again clears it.
export default function AnswerButtons({ value, labels, onChange, disabled, label, allowClear = true, renderAnswerDetails }) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-3 gap-2">
      {['yes', 'maybe', 'no'].map((answer) => {
        const selected = value === answer;
        return (
          <button
            key={answer}
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onChange(selected && allowClear ? null : answer)}
            className="min-h-11 rounded-lg border px-2 text-sm font-semibold"
            style={selected
              ? { ...STYLES[answer], borderColor: STYLES[answer].color }
              : { borderColor: 'var(--border)', background: 'var(--surface)', color: 'var(--text)' }}
          >
            {labels[answer]}
          </button>
        );
      })}
      {renderAnswerDetails && ['yes', 'maybe', 'no'].map((answer) => (
        <div key={answer} className="min-w-0">{renderAnswerDetails(answer)}</div>
      ))}
    </div>
  );
}
