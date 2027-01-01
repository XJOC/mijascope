import { useState } from 'react';
import { Outlet, useLocation } from 'react-router';

import type { Me } from '../api/types';
import { useFullBoardExits } from '../features/dashboards/fullBoard';
import { useAppFrame } from '../features/workspace/appFrame';
import { readColumnHidden, saveColumnHidden } from '../features/workspace/columnPref';
import { Drawer } from '../features/workspace/Drawer';
import { PageCredit } from '../features/workspace/PageCredit';
import { ShellContext, type Shell } from '../features/workspace/shell';
import { Sidebar } from '../features/workspace/Sidebar';
import { TopBar } from '../features/workspace/TopBar';
import { useDrawer } from '../features/workspace/useDrawer';
import { useWorkspaceTree } from '../features/workspace/useWorkspaceTree';
import { ToastHost } from './ToastHost';

/**
 * The top bar over the sidebar and the page, each scrolling on its own. The
 * person may hide the sidebar; the phone drawer always holds it.
 */
export function AppLayout({ user }: { user: Me }) {
  const location = useLocation();
  const tree = useWorkspaceTree();
  const drawer = useDrawer(location.key);
  const [hidden, setHidden] = useState(readColumnHidden);
  const { bare, fullBleed, full, shown, grid, page } = useAppFrame(hidden);
  useFullBoardExits(location.pathname);

  function changeHidden(next: boolean) {
    setHidden(next);
    saveColumnHidden(next);
  }
  const shell: Shell = { columnShown: shown, showColumn: !bare && hidden && !full ? () => changeHidden(false) : null };

  return (
    <div className={grid}>
      {!full && (
        <TopBar user={user} menuId={drawer.id} menuOpen={drawer.open} onMenu={drawer.toggle} menuButtonRef={drawer.button} />
      )}
      {!full && (
        <>
          <Drawer id={drawer.id} open={drawer.open} onClose={drawer.close}>
            <Sidebar user={user} tree={tree} onHide={() => changeHidden(true)} hidden={hidden || bare} />
          </Drawer>
          <div
            aria-hidden="true"
            onClick={drawer.dismiss}
            className={`fixed inset-0 z-15 hidden bg-scrim transition-opacity duration-200 ease-standard max-phone:block ${drawer.open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
          />
        </>
      )}
      <ShellContext value={shell}>
        {/* Labels only a screen reader hears are placed absolutely. Unless the page is their frame, they stretch the document
            past the window and a jump to a field scrolls the top bar away. */}
        <main className={page}>
          <Outlet />
          {!fullBleed && !full && <PageCredit className="mt-6" />}
        </main>
      </ShellContext>
      <ToastHost />
    </div>
  );
}
