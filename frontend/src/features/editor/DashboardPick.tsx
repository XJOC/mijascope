import { useEffect, useId, useRef } from 'react';

import { Button } from '../../components/Button';
import { Icon } from '../../components/icons';
import { t } from '../../i18n';
import { folderOf, pathName, type FolderPath } from '../workspace/treeModel';

interface DashboardPickProps {
  /** The folders the person builds in. */
  folders: readonly FolderPath[];
  value: number | null;
  onChange: (id: number | null) => void;
  /** The dialog that makes a dashboard is open. It stands outside the editor, which is one form. */
  creating: boolean;
  onCreate: () => void;
}

/**
 * A card opened from the table explorer is on no dashboard yet, so "اللوحة" is required before it is saved
 * (PROJECT_PLAN section 8, "المحرر والمنشئ"): one of theirs, or a new one, which is the only choice before the first.
 * The select is warn-bordered until one is chosen.
 */
export function DashboardPick({ folders, value, onChange, creating, onCreate }: DashboardPickProps) {
  const id = useId();
  const select = useRef<HTMLSelectElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const wasCreating = useRef(false);
  // The focus the dialog took: to the dashboard it made, or back to what opened it.
  useEffect(() => {
    if (wasCreating.current && !creating) {
      (value === null ? button : select).current?.focus();
    }
    wasCreating.current = creating;
  }, [creating, value]);
  const holding = folders.filter((path) => folderOf(path).dashboards.length > 0);
  return (
    <span className="mt-1 flex max-w-full flex-wrap items-center gap-2">
      {holding.length > 0 && (
        <label
          htmlFor={id}
          className={`inline-flex h-field max-w-full items-center gap-2 rounded-md border bg-panel ps-2.5 text-control focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${value === null ? 'border-warn' : 'border-seam'}`}
        >
          <span className="shrink-0 text-muted">{t('builder.dashboard')}</span>
          <select
            ref={select}
            id={id}
            value={value ?? ''}
            onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}
            aria-label={t('builder.dashboard_label')}
            className="h-full min-w-0 cursor-pointer bg-transparent text-ink outline-none"
          >
            <option value="">{t('builder.dashboard_pick')}</option>
            {holding.map((path) => (
              <optgroup key={folderOf(path).id} label={pathName(path)}>
                {folderOf(path).dashboards.map((dashboard) => (
                  <option key={dashboard.id} value={dashboard.id}>
                    {dashboard.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      )}
      <Button ref={button} aria-haspopup="dialog" onClick={onCreate} className="min-h-field">
        <Icon name="plus" />
        {t('browse.new_dashboard')}
      </Button>
    </span>
  );
}
