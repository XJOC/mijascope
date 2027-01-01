import type { ReactNode } from 'react';
import { useLocation } from 'react-router';

import { ON_GROUND, SkeletonBar } from '../../components/Skeleton';
import { t } from '../../i18n';
import { useBoardLayout } from '../dashboards/useBoardLayout';
import { joinsSheet } from './pageLayout';

const FIELDS = ['w-20', 'w-28', 'w-16', 'w-24'] as const;

export function Busy({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div role="status" aria-label={t('state.loading')} aria-busy="true" className={className}>{children}</div>;
}

/** Where the page stands on the frame's ground, and not on the one sheet, its loose bars are darker. */
export function useGround(): string {
  const { pathname } = useLocation();
  const layout = useBoardLayout();
  return layout === 'seamed' && joinsSheet(pathname) ? '' : ON_GROUND;
}

/** The way back where the page has one, the headline, and at the end of its line what is done to the page. */
export function Head({ crumb = false, action = true }: { crumb?: boolean; action?: boolean }) {
  return (
    <div className={useGround()}>
      {crumb && <SkeletonBar className="mt-1 mb-3 w-44" />}
      <div className="flex min-h-control items-center justify-between gap-4">
        <SkeletonBar className="h-8 w-56 max-w-2/3" />
        {action && <SkeletonBar className="h-control w-32 rounded-sm max-phone:hidden" />}
      </div>
    </div>
  );
}

export function Fields() {
  return FIELDS.map((width) => (
    <div key={width} className="flex flex-col gap-2.5">
      <SkeletonBar className={width} />
      <SkeletonBar className="h-field rounded-md" />
    </div>
  ));
}
