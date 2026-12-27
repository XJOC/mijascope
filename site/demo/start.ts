import { LANGUAGES } from '../src/i18n/languages';
import './notice.css';

const url = new URL(location.href);
const lang = url.searchParams.get('lang');
const theme = url.searchParams.get('theme');
const nav = performance.getEntriesByType('navigation')[0];
const reload = nav instanceof PerformanceNavigationTiming && nav.type === 'reload';
try {
  if (lang && LANGUAGES.some(l => l.code === lang) && (!reload || !localStorage.getItem('mijhar.language'))) {
    localStorage.setItem('mijhar.language', lang);
  }
  if (theme === 'light' || theme === 'dark') localStorage.setItem('mijhar.theme', theme);
} catch { /* The app supports blocked storage. */ }

// Bind requests before importing the original entry, including its startup requests.
const [{ request }, { state }, { localizeRoute }, { queryClient }, { SETTINGS_KEY }, { notice }] = await Promise.all([
  import('./api'), import('./state'), import('../demo/store'), import('../src/api/queryClient'),
  import('../src/features/dashboards/useBoardLayout'), import('./notice'),
]);
globalThis.fetch = async (input, init) => {
  if (typeof input !== 'string' || !input.startsWith('/api/v1/')) return new Response(null, { status: 404 });
  return request(input.slice('/api/v1'.length), init ?? {});
};
const current = document.documentElement.lang;
url.search = '?lang=' + current;
url.hash = localizeRoute(url.hash || '#/dashboards/1');
history.replaceState(lang === current ? history.state : null, '', url);
queryClient.setQueryData(SETTINGS_KEY, state.settings);
document.documentElement.dataset.currency = state.identity.currency;
notice();
await import('../src/main');
