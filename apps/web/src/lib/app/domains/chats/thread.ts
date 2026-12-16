// Presentation only for a Standard thread already cleared by chats.ts:
// day separators, native bubble runs and concise times. No API, no state,
// and nothing here ever sees an encrypted conversation's messages.
import type { ChatMessage } from "./chats";

const at = (iso: string) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d : null;
};
const fmt = (d: Date, o: Intl.DateTimeFormatOptions, tz?: string) =>
  new Intl.DateTimeFormat("en-GB", { ...o, timeZone: tz }).format(d);
export const dayKey = (iso: string, tz?: string) => {
  const d = at(iso);
  return d ? fmt(d, { year: "numeric", month: "2-digit", day: "2-digit" }, tz) : "";
};
export const clock = (iso: string, tz?: string) => {
  const d = at(iso);
  return d ? fmt(d, { hour: "2-digit", minute: "2-digit" }, tz) : "";
};
/** List time: clock today, date otherwise — never a full timestamp slab. */
export function listTime(iso: string, now = new Date(), tz?: string) {
  const d = at(iso);
  if (!d) return "";
  return dayKey(iso, tz) === dayKey(now.toISOString(), tz)
    ? clock(iso, tz)
    : fmt(d, { day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }, tz);
}
export function dayLabel(iso: string, now = new Date(), tz?: string) {
  const d = at(iso);
  if (!d) return "";
  if (dayKey(iso, tz) === dayKey(now.toISOString(), tz)) return "Today";
  if (dayKey(iso, tz) === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12).toISOString(), tz)) return "Yesterday";
  return fmt(d, { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }, tz);
}
const who = (m: ChatMessage) => m.isOwn ? "you" : m.sender.id || m.sender.handle || m.sender.displayName;
/** A run is consecutive messages from one sender on one day, each within
 *  five minutes of the one before; the joined corners tighten to 8, the
 *  avatar and meta sit on its last bubble. A longer pause starts a new
 *  run, so an earlier time is never hidden behind a whole day of bubbles.
 *  The five minutes are between neighbours, honestly: a steady chain
 *  (10:00, 10:04, 10:08) stays one run spanning longer, meta on its
 *  last bubble. Midnight always breaks a run, even within five. */
export const joins = (a?: ChatMessage, b?: ChatMessage) => {
  const x = a && at(a.sentAt), y = b && at(b.sentAt);
  if (!a || !b || !x || !y || who(a) !== who(b)) return false;
  const gap = y.getTime() - x.getTime();
  return dayKey(a.sentAt) === dayKey(b.sentAt) && gap >= 0 && gap <= 5 * 60_000;
};
/** Native unread: nothing, a dot for one, a capped capsule for more. */
export const unreadLabel = (n: number) => (n > 99 ? "99+" : String(n));
