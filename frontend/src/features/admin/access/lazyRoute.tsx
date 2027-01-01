import { lazy, Suspense, type ReactNode } from 'react';

import { t } from '../../../i18n';
import { RowsLoading } from '../RowsLoading';
import { PageSkeleton } from '../../workspace/PageSkeleton';

// The people and permissions page is opened now and then, so none of it is in the first bundle.
const AccessPage = lazy(() => import('./AccessPage').then((module) => ({ default: module.AccessPage })));
const UsersPage = lazy(() => import('../users/UsersPage').then((module) => ({ default: module.UsersPage })));
const RolesPage = lazy(() => import('../roles/RolesPage').then((module) => ({ default: module.RolesPage })));
const FieldsPage = lazy(() => import('../fields/FieldsPage').then((module) => ({ default: module.FieldsPage })));
const FoldersPage = lazy(() => import('./FoldersPage').then((module) => ({ default: module.FoldersPage })));
const RoleEditorPage = lazy(() => import('../roles/RoleEditorPage').then((module) => ({ default: module.RoleEditorPage })));

function Loading({ children }: { children: ReactNode }) {
  return <Suspense fallback={<PageSkeleton />}>{children}</Suspense>;
}

/** One of the page's three views, under a head and tabs that are already drawn. */
function View({ children }: { children: ReactNode }) {
  return <Suspense fallback={<RowsLoading />}>{children}</Suspense>;
}

export const LazyAccessPage = () => <Loading><AccessPage /></Loading>;
export const LazyUsersPage = () => <View><UsersPage /></View>;
export const LazyRolesPage = () => <View><RolesPage /></View>;
export const LazyFieldsPage = () => (
  <section aria-label={t('fieldNav.title')}>
    <Loading><FieldsPage /></Loading>
  </section>
);
export const LazyFoldersPage = () => <View><FoldersPage /></View>;
export const LazyRoleEditorPage = () => <Loading><RoleEditorPage /></Loading>;
