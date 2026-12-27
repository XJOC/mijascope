import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { createHashRouter, Navigate, Outlet, RouterProvider, ScrollRestoration } from 'react-router';
import '../src/styles/tokens.css';

// Consume the landing page's choices once. Later reloads must respect the account menu.
const url = new URL(location.href);
const lang = url.searchParams.get('lang');
const theme = url.searchParams.get('theme');
try {
  if (lang === 'ar' || lang === 'en') localStorage.setItem('mijhar.language', lang);
  if (theme === 'light' || theme === 'dark') localStorage.setItem('mijhar.theme', theme);
} catch { /* The reader also supports disabled storage. */ }
history.replaceState(history.state, '', url.pathname + (url.hash || '#/dashboards/1'));

// The application reads its language when the first module is loaded.
const [
  { queryClient }, { initTheme }, { AuthGuard }, { DashboardPage }, { LazyRowsPage },
  { LazyAssistantPage, LazyHomePage, LazyFolderBrowsePage }, { IdentitySync }, { identity, settings }, { SETTINGS_KEY },
] = await Promise.all([
  import('../src/api/queryClient'), import('../src/components/theme'), import('../src/features/auth/AuthGuard'),
  import('../src/features/dashboards/DashboardPage'), import('../src/features/dashboards/lazyRows'),
  import('../src/features/workspace/lazyPages'), import('../src/features/identity/IdentitySync'), import('./api'),
  import('../src/features/dashboards/useBoardLayout'),
]);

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
