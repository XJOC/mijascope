import { SkeletonBar } from '../../../components/Skeleton';
import { bodyCellClass, bodyRowClass, headCellClass, tableFrameClass } from '../../../components/tableStyles';
import { t } from '../../../i18n';

export function LinksHead() {
  return (
    <thead className="max-phone:hidden">
      <tr>
        <th scope="col" className={headCellClass}>{t('links.col_dashboard')}</th>
        <th scope="col" className={headCellClass}>{t('links.col_filters')}</th>
        <th scope="col" className={headCellClass}>{t('links.col_by')}</th>
        <th scope="col" className={headCellClass}>{t('links.col_created')}</th>
        <th scope="col" className={headCellClass}>{t('links.col_opened')}</th>
        <th scope="col" className={headCellClass}>
          <span className="sr-only">{t('links.col_actions')}</span>
        </th>
      </tr>
    </thead>
  );
}

/** Four rows in the table's own shape while the list loads. */
export function LinksSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label={t('state.loading')} className={tableFrameClass}>
      <table className="w-full border-collapse">
        <LinksHead />
        <tbody>
          {['w-3/4', 'w-1/2', 'w-4/5', 'w-3/5'].map((width) => (
            <tr key={width} className={bodyRowClass}>
              <td className={bodyCellClass}>
                <SkeletonBar className={`h-3.5 ${width}`} />
                <SkeletonBar className="mt-2 w-2/5" />
              </td>
              <td className={`${bodyCellClass} max-phone:hidden`}>
                <SkeletonBar className="w-4/5" />
              </td>
              <td className={`${bodyCellClass} max-phone:hidden`}>
                <SkeletonBar className="w-3/5" />
              </td>
              <td className={`${bodyCellClass} max-phone:hidden`}>
                <SkeletonBar className="w-2/3" />
              </td>
              <td className={`${bodyCellClass} max-phone:hidden`}>
                <SkeletonBar className="w-3/5" />
              </td>
              <td className={bodyCellClass} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
