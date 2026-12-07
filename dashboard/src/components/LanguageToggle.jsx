import { Languages } from 'lucide-react';
import { getLang, setLang } from '../i18n/index.js';

/**
 * English / العربية switch. The page reloads so every screen, chart and
 * menu is rebuilt in the new language and direction (Arabic = right-to-left).
 * The choice is remembered on this browser.
 */
export function LanguageToggle({ className = 'btn ghost small' }) {
  const next = getLang() === 'ar' ? 'en' : 'ar';
  return (
    <button
      type="button"
      className={`${className} lang-toggle`}
      lang={next}
      title={next === 'ar' ? 'عرض لوحة التحكم بالعربية' : 'Show the dashboard in English'}
      onClick={() => {
        setLang(next);
        window.location.reload();
      }}
    >
      <Languages size={16} />
      <span>{next === 'ar' ? 'العربية' : 'English'}</span>
    </button>
  );
}
