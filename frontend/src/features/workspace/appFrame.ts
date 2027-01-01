import { useLocation } from 'react-router';

import { useFullBoard } from '../dashboards/fullBoard';
import { useBoardLayout } from '../dashboards/useBoardLayout';
import { joinsSheet, pageLayout } from './pageLayout';

// The grid under the top bar: the 240px sidebar (228px at 1240px and
// below), then the page. A bare page has the page alone. At 760px and below
// the page scrolls as one document.
const GRID = {
  sidebar: 'grid-cols-[240px_minmax(0,1fr)] max-sheet:grid-cols-[228px_minmax(0,1fr)]',
  bare: 'grid-cols-[minmax(0,1fr)]',
} as const;

const PADDED = 'overflow-auto bg-page px-6 pt-4.5 pb-6 max-phone:overflow-visible max-phone:px-3.5 max-phone:pt-3.5';
// The sheet fills a phone's screen under the 52px top bar, however short the page is.
const SHEET = 'on-sheet phone:rounded-ss-sheet max-phone:min-h-[calc(100dvh-52px)]';

/** Where the top bar, the sidebar and the page stand, for the application and for its shape while it loads. */
export function useAppFrame(hidden: boolean) {
  const { pathname } = useLocation();
  const { bare, fullBleed } = pageLayout(pathname);
  const joined = useBoardLayout() === 'seamed' && joinsSheet(pathname);
  // A board that fills the screen is the page alone.
  const full = useFullBoard(pathname);
  const shown = !bare && !hidden && !full;
  return {
    bare,
    fullBleed,
    full,
    shown,
    grid: `grid h-dvh ${full ? 'grid-rows-[minmax(0,1fr)]' : 'grid-rows-[var(--spacing-topbar)_minmax(0,1fr)]'} max-phone:block max-phone:h-auto ${shown ? GRID.sidebar : GRID.bare}`,
    page: `relative min-h-0 min-w-0 ${fullBleed ? 'overflow-hidden max-phone:overflow-visible' : `${PADDED} ${joined ? SHEET : ''}`}`,
  };
}
