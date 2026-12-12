import Avatar from './Avatar.jsx';
import { formatCurrency } from '../lib/format.js';
import { t } from '../lib/i18n.js';

export default function KvittBalancePanel({ balances, people }) {
  const members = [...balances].sort((a, b) => a.full_name.localeCompare(b.full_name, 'sv-SE'));
  const maximum = members.reduce((max, member) => Math.max(max, Math.abs(member.balance)), 0);

  return (
    <section className="trip-summary-panel rounded-[1.75rem] border p-4 md:col-span-2" aria-labelledby="trip-kvitt-balances">
      <h2 id="trip-kvitt-balances" className="m-0 text-sm font-semibold uppercase tracking-wide text-secondary">{t('trip.kvittBalance')}</h2>
      <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
        {members.map((member) => {
          const color = member.balance < 0 ? 'var(--no)' : member.balance > 0 ? 'var(--yes)' : 'var(--text-secondary)';
          const width = maximum > 0 ? `max(${Math.abs(member.balance) / maximum * 100}%, 0.85rem)` : '0%';
          return (
            <li key={member.id} className="grid grid-cols-[minmax(0,1fr)_minmax(3rem,1fr)_auto] items-center gap-2 py-1 text-sm sm:grid-cols-[8.75rem_minmax(0,1fr)_5.5rem]">
              <span className="flex min-w-0 items-center gap-2">
                <span className="shrink-0"><Avatar person={people.get(member.id) ?? member} size={20} /></span>
                <span className="min-w-0 break-words font-medium">{member.full_name}</span>
              </span>
              <div className="relative grid h-6 min-w-0 grid-cols-2" aria-hidden="true">
                <span className="absolute inset-y-0 left-1/2 w-px bg-[var(--border)]" />
                <div className="relative">
                  {member.balance < 0 && <span className="absolute right-0 top-1/2 h-5 -translate-y-1/2 rounded-l-[5px]" style={{ width, background: color }} />}
                </div>
                <div className="relative">
                  {member.balance > 0 && <span className="absolute left-0 top-1/2 h-5 -translate-y-1/2 rounded-r-[5px]" style={{ width, background: color }} />}
                </div>
              </div>
              <span className="whitespace-nowrap text-right font-semibold tabular-nums" style={{ color }}>{formatCurrency(member.balance)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
