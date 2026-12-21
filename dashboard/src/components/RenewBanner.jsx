// 1.48.0 (owner, 2026-12-21): what a store sees about renewing its package:
// a reminder a few days before the end, then a yellow, orange or red warning
// once it ended, and a "stopped" message when the admin stopped the store.
import { CalendarClock, CreditCard, OctagonAlert, CirclePause, TriangleAlert } from 'lucide-react';
import { formatCurrencyStr } from '../lib/formatters.jsx';
import { t } from '../i18n/index.js';

export function RenewBanner({ d, onRenew, busy, price, waiting }) {
  const late = d?.late;
  if (!late) return null;
  let tone;
  let Icon;
  let title;
  let text;
  if (d.stopped) {
    tone = 'stopped'; Icon = CirclePause;
    title = t("Your subscription is stopped.");
    text = t("Your store is hidden in the app. Pay and Lavish Look will turn it on again.");
  } else if (late.level) {
    tone = late.level;
    Icon = late.level === 'red' ? OctagonAlert : TriangleAlert;
    title = late.daysLate === 1 ? t("Your package ended yesterday.") : t("Your package ended {0} days ago.", { 0: late.daysLate });
    text = late.level === 'red'
      ? t("Lavish Look may stop your store soon. Pay now to keep it open.")
      : late.level === 'orange' ? t("Please pay soon.") : t("Your store is still open. Please pay to renew.");
  } else if (late.endsInDays != null) {
    tone = 'soon'; Icon = CalendarClock;
    title = late.endsInDays === 0 ? t("Your package ends today.") : t("Your package ends in {0} days.", { 0: late.endsInDays });
    text = t("Pay now to keep it running.");
  } else return null;
  return (
    <div className={`renew-banner ${tone}`} role="status">
      <Icon size={20} />
      <span className="sub-main"><b>{title}</b><span>{text}</span></span>
      {d.plan && !waiting ? (
        <button type="button" className="btn small brand" disabled={busy} onClick={onRenew}>
          <CreditCard size={14} /> {price != null ? t("Pay {0}", { 0: formatCurrencyStr(price) }) : t("Pay now")}
        </button>
      ) : null}
    </div>
  );
}
