import { ar } from '../demo/store';
import { reset } from './state';

export function notice() {
  const bar = document.createElement('aside');
  bar.id = 'demo-notice';
  const caption = document.createElement('strong');
  caption.textContent = ar ? 'تجربة محلية' : 'Local demo';
  const note = document.createElement('span');
  note.textContent = ar ? 'بيانات تجريبية في هذا التبويب فقط' : 'Sample data in this tab only';
  const button = document.createElement('button');
  button.textContent = ar ? 'إعادة ضبط' : 'Reset demo';
  button.onclick = () => {
    if (confirm(ar ? 'حذف تعديلات التجربة واستعادة العينة؟' : 'Discard demo changes and restore the sample?')) reset();
  };
  const home = document.createElement('a');
  home.href = ar ? '/?lang=ar' : '/?lang=en';
  home.textContent = ar ? 'الموقع' : 'Website';
  bar.append(caption, note, button, home);
  document.body.prepend(bar);
  function explain() {
    const settings = location.hash.startsWith('#/settings');
    caption.textContent = settings ? (ar ? 'تجربة فقط' : 'Demo only') : (ar ? 'تجربة محلية' : 'Local demo');
    note.textContent = settings
      ? (ar ? 'لا تدخل أسرارًا أو بيانات حقيقية. الاتصال والبريد معطّلان.' : 'Use fictional details. Connections and mail are disabled.')
      : (ar ? 'بيانات تجريبية في هذا التبويب فقط' : 'Sample data in this tab only');
    bar.classList.toggle('demo-settings', settings);
  }
  explain();
  window.addEventListener('hashchange', explain);
  window.addEventListener('popstate', explain);
  for (const action of ['pushState', 'replaceState'] as const) {
    const update = history[action].bind(history);
    history[action] = (...args: Parameters<History['pushState']>) => { update(...args); explain(); };
  }
  document.addEventListener('demo-unavailable', () => {
    note.textContent = ar ? 'هذه العملية تحتاج النسخة المثبّتة' : 'This action requires a self-hosted instance';
    bar.classList.add('demo-settings');
    setTimeout(explain, 5000);
  });
}
