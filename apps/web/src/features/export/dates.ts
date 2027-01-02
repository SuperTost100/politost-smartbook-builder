const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

/** "today", "yesterday" or "4 Dec 2026". */
export function day(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000);
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : DAY.format(d);
}

/** "today at 14:10" or "4 Dec 2026 at 14:10". */
export const dayAt = (iso: string, now = new Date()) => `${day(iso, now)} at ${TIME.format(new Date(iso))}`;
