import { useEffect, useState } from 'react';
import {
  Banknote, BanknoteX, Beer, CableCar, Car, CarFront, CheckCircle2, Compass, CreditCard,
  HandCoins, Hamburger, Helicopter, House, Luggage, MapPlus, Mountain, MountainSnow,
  Plane, Shapes, Ship, Utensils, UtensilsCrossed, Wine,
} from 'lucide-react';
import { get } from '../api/client.js';
import { formatCurrency } from '../lib/format.js';
import { t } from '../lib/i18n.js';
import Avatar from './Avatar.jsx';
import ErrorText from './ErrorText.jsx';

const dateTime = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
const categoryIcons = {
  shapes: Shapes, car: Car, 'car-front': CarFront, compass: Compass, hamburger: Hamburger,
  banknote: Banknote, 'credit-card': CreditCard, 'map-plus': MapPlus, helicopter: Helicopter,
  ship: Ship, utensils: Utensils, luggage: Luggage, 'mountain-snow': MountainSnow,
  mountain: Mountain, 'cable-car': CableCar, plane: Plane, beer: Beer,
  'utensils-crossed': UtensilsCrossed, wine: Wine, house: House, 'banknote-x': BanknoteX,
};

function initials(person) {
  if (person.initials?.trim().length === 2) return person.initials.trim().toUpperCase();
  const name = person.full_name?.trim() || '';
  const parts = name.split(/\s+/u).filter(Boolean);
  return parts.length >= 2 ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase() : (name.slice(0, 2) || '??').toUpperCase();
}

function TransactionAvatar({ person, size }) {
  return (
    <span title={person.full_name} className={size === 20 ? 'inline-flex shrink-0 rounded-full ring-1 ring-black/35 [&>span]:text-[9px]' : 'inline-flex shrink-0 rounded-full ring-1 ring-black/35 [&>span]:text-sm'}>
      <Avatar person={{ ...person, initials: initials(person) }} size={size} />
    </span>
  );
}

function TransactionContent({ transaction }) {
  if (transaction.kind === 'settlement') {
    const payer = { full_name: transaction.payer_full_name, initials: transaction.payer_initials, avatar_url: transaction.payer_avatar_url };
    const receiver = { full_name: transaction.receiver_full_name, initials: transaction.receiver_initials, avatar_url: transaction.receiver_avatar_url };
    return (
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-secondary">
          <CheckCircle2 size={20} aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h3 className="m-0 flex items-center gap-1.5 text-base font-semibold">
            <HandCoins size={16} className="shrink-0 text-secondary" aria-hidden="true" />
            <span className="min-w-0 break-words">{t('trip.kvittSettlement', { from: payer.full_name, to: receiver.full_name })}</span>
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <TransactionAvatar person={payer} size={20} />
            <TransactionAvatar person={receiver} size={20} />
          </div>
        </div>
      </div>
    );
  }

  const payer = {
    user_id: transaction.paid_by_user_id,
    full_name: transaction.paid_by_full_name,
    initials: transaction.paid_by_initials,
    avatar_url: transaction.paid_by_avatar_url,
  };
  const participants = [...new Map([payer, ...(transaction.splits || [])].map((person) => [person.user_id, person])).values()]
    .sort((a, b) => initials(a).localeCompare(initials(b), 'sv'));
  const icon = String(transaction.category_icon || '').trim().toLowerCase().replace(/[_\s]+/gu, '-');
  const CategoryIcon = Object.hasOwn(categoryIcons, icon) ? categoryIcons[icon] : Shapes;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <TransactionAvatar person={payer} size={48} />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex items-center gap-2">
          <CategoryIcon size={16} className="shrink-0 text-secondary" aria-hidden="true" />
          <h3 className="m-0 min-w-0 break-words text-base font-semibold">{transaction.title}</h3>
        </div>
        {transaction.notes && <p className="m-0 whitespace-pre-wrap break-words text-sm text-secondary">{transaction.notes}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {participants.map((person) => <TransactionAvatar key={person.user_id} person={person} size={20} />)}
        </div>
      </div>
    </div>
  );
}

function timestamp(value, assumeUtc = false) {
  if (!value) return NaN;
  const text = value.replace(' ', 'T');
  const naive = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/u.test(text);
  return Date.parse(assumeUtc && naive ? `${text}Z` : text);
}

function compareTransactions(a, b) {
  const minuteA = Math.floor(a.timestamp / 60_000);
  const minuteB = Math.floor(b.timestamp / 60_000);
  if (Number.isFinite(minuteA) && Number.isFinite(minuteB) && minuteA !== minuteB) return minuteB - minuteA;
  if (Number.isFinite(a.tieBreaker) && Number.isFinite(b.tieBreaker) && a.tieBreaker !== b.tieBreaker) return b.tieBreaker - a.tieBreaker;
  return b.id - a.id;
}

export function KvittTransactionList({ expenses, settlements }) {
  const transactions = [
    ...expenses.map((expense) => ({
      ...expense,
      kind: 'expense',
      timestamp: timestamp(expense.occurred_at || expense.created_at),
      tieBreaker: timestamp(expense.created_at || expense.occurred_at, true),
    })),
    ...settlements.map((settlement) => ({
      ...settlement,
      kind: 'settlement',
      timestamp: timestamp(settlement.settled_at),
      tieBreaker: timestamp(settlement.settled_at),
    })),
  ].sort(compareTransactions);

  if (!transactions.length) return <p className="m-0 mt-3 text-sm text-secondary">{t('trip.kvittTransactionsEmpty')}</p>;

  return (
    <>
      <ul className="m-0 mt-2 list-none p-0">
        {transactions.slice(0, 10).map((transaction) => (
          <li key={`${transaction.kind}-${transaction.id}`} className="flex flex-col gap-4 border-b border-[var(--border)] px-2 py-5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <TransactionContent transaction={transaction} />
            <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-4 text-right sm:w-auto sm:shrink-0 sm:grid-cols-[9.5rem_6.5rem]">
              <p className="m-0 whitespace-nowrap text-xs tabular-nums text-secondary">
                {Number.isFinite(transaction.timestamp) ? dateTime.format(transaction.timestamp) : t('trip.kvittTransactionDateUnknown')}
              </p>
              <p className="m-0 text-lg font-semibold tabular-nums">{formatCurrency(transaction.amount)}</p>
            </div>
          </li>
        ))}
      </ul>
      {transactions.length > 10 && <p className="m-0 mt-2 text-sm text-secondary">{t('trip.kvittTransactionsMore')}</p>}
    </>
  );
}

export default function KvittTransactions({ groupId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    Promise.all([get(`/api/expenses/${groupId}`), get(`/api/settlements/${groupId}`)])
      .then(([expenses, settlements]) => {
        if (active) setData({ expenses, settlements });
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => { active = false; };
  }, [groupId]);

  return (
    <section className="trip-summary-panel w-full rounded-[1.75rem] border p-4" aria-labelledby="trip-kvitt-transactions">
      <h2 id="trip-kvitt-transactions" className="m-0 text-sm font-semibold uppercase tracking-wide text-secondary">{t('trip.kvittTransactions')}</h2>
      {error ? <ErrorText message={error} /> : data
        ? <KvittTransactionList expenses={data.expenses} settlements={data.settlements} />
        : <p className="m-0 mt-3 text-sm text-secondary">{t('common.loading')}</p>}
    </section>
  );
}
