// Two phases for a drop that is not active yet:
//  - "interest": no date announced, we are collecting interest.
//  - "announced": the admin announced the activation date (announced_activation_date).

const MONTHS_SHORT = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const MONTHS_LONG = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

/** Parses a "YYYY-MM-DD" date as a local calendar day (no timezone shift). */
export function parseAnnouncedDate(value?: string | null): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return isNaN(date.getTime()) ? null : date;
}

/** "YYYY-MM-DD" for a local date, as stored in the database. */
export function toAnnouncedDateValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatAnnouncedShort(date: Date): string {
  return `${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`;
}

export function formatAnnouncedLong(date: Date): string {
  return `${date.getDate()} ${MONTHS_LONG[date.getMonth()]}`;
}

/** Whole days from today to the announced day (0 = today, negative = passed). */
export function daysUntil(date: Date, now: Date = new Date()): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((date.getTime() - today.getTime()) / 86400000);
}

/** Countdown shown in the top-right badge of an announced drop. */
export function announcedCountdown(date: Date, now: Date = new Date()): string {
  const days = daysUntil(date, now);
  if (days > 1) return `Tra ${days} giorni`;
  if (days === 1) return 'Domani';
  if (days === 0) return 'Oggi';
  return 'In arrivo';
}

/** Phase label under the drop name. */
export function announcedPill(date: Date, now: Date = new Date()): string {
  const days = daysUntil(date, now);
  if (days === 0) return 'Si attiva oggi';
  if (days === 1) return 'Si attiva domani';
  if (days < 0) return 'Attivazione in arrivo';
  return `Si attiva il ${formatAnnouncedShort(date)}`;
}

export const INTEREST_PILL = 'Lascia il tuo interesse';
export const INTEREST_BADGE = 'Potrebbe attivarsi';
