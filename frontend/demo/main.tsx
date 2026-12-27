import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { createHashRouter, Navigate, Outlet, RouterProvider, ScrollRestoration } from 'react-router';
import { LANGUAGES } from '../src/i18n/languages';
import '../src/styles/tokens.css';

// A shared URL chooses the language on arrival. The account menu saves a new choice and reloads.
const url = new URL(location.href);
const lang = url.searchParams.get('lang');
const theme = url.searchParams.get('theme');
const navigation = performance.getEntriesByType('navigation')[0];
const reload = navigation instanceof PerformanceNavigationTiming && navigation.type === 'reload';
try {
  if (lang && LANGUAGES.some(l => l.code === lang) && (!reload || !localStorage.getItem('mijhar.language'))) {
    localStorage.setItem('mijhar.language', lang);
  }
  if (theme === 'light' || theme === 'dark') localStorage.setItem('mijhar.theme', theme);
} catch { /* The reader also supports disabled storage. */ }

// The application reads its language when the first module is loaded.
const [
  { queryClient }, { initTheme }, { AuthGuard }, { DashboardPage }, { LazyRowsPage },
  { LazyAssistantPage, LazyHomePage, LazyFolderBrowsePage, LazyDatabasesPage, LazyDatabasePage, LazyDataTablePage },
  { IdentitySync }, { identity, settings }, { SETTINGS_KEY }, { localizeRoute }, { DataGuard }, { LazyQuestionPage },
] = await Promise.all([
  import('../src/api/queryClient'), import('../src/components/theme'), import('../src/features/auth/AuthGuard'),
  import('../src/features/dashboards/DashboardPage'), import('../src/features/dashboards/lazyRows'),
  import('../src/features/workspace/lazyPages'), import('../src/features/identity/IdentitySync'), import('./api'),
  import('../src/features/dashboards/useBoardLayout'), import('./store'),
  import('../src/features/workspace/DataGuard'), import('../src/features/questions/lazyPage'),
]);

const current = document.documentElement.lang;
url.search = '?lang=' + current;
url.hash = localizeRoute(url.hash || '#/dashboards/1');
// A figure kept in history is already formatted with the previous currency.
history.replaceState(lang === current ? history.state : null, '', url);
initTheme();
queryClient.setQueryData(SETTINGS_KEY, settings);
document.documentElement.dataset.currency = identity.currency;
const router = createHashRouter([{
  element: <><IdentitySync /><Outlet /><ScrollRestoration /></>,
  children: [{
    element: <AuthGuard />,
    children: [
      { index: true, element: <LazyHomePage /> },
      { path: 'folders/:id', element: <LazyFolderBrowsePage /> },
      { path: 'dashboards/:id', element: <DashboardPage /> },
      { path: 'dashboards/:id/rows', element: <LazyRowsPage /> },
      { path: 'questions/:id', element: <LazyQuestionPage /> },
      { path: 'data', element: <LazyDatabasesPage /> },
      {
        element: <DataGuard />,
        children: [
          { path: 'data/:id', element: <LazyDatabasePage /> },
          { path: 'data/:id/:table', element: <LazyDataTablePage /> },
        ],
      },
      { path: 'assistant', element: <LazyAssistantPage /> },
      { path: '*', element: <Navigate to="/dashboards/1" replace /> },
    ],
  }],
}]);

const container = document.getElementById('root');
if (!container) throw new Error('Missing demo root');
createRoot(container).render(
  <QueryClientProvider client={queryClient}>
    <RouterProvider router={router} />
  </QueryClientProvider>,
);
