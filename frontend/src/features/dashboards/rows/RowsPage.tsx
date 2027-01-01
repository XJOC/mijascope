import { useParams } from 'react-router';

import { NotFound } from '../../../components/ErrorState';
import { QueryView } from '../../../components/QueryView';
import { t } from '../../../i18n';
import { PageSkeleton } from '../../workspace/PageSkeleton';
import { PagePadding } from '../PagePadding';
import { useDashboard } from '../useDashboard';
import { RowsScreen } from './RowsScreen';

/** `/dashboards/:id/rows`: loads the dashboard (the card, its filters, who may edit), then the rows. */
export function RowsPage() {
  const { id } = useParams();
  const dashboardId = Number(id);
  const valid = Number.isSafeInteger(dashboardId) && dashboardId > 0;
  const dashboard = useDashboard(dashboardId, valid);
  if (!valid) {
    return (
      <PagePadding>
        <NotFound message={t('page.not_found')} />
      </PagePadding>
    );
  }
  return (
    <QueryView query={dashboard} loading={<PageSkeleton />}>
      {(data) => <RowsScreen dashboard={data} />}
    </QueryView>
  );
}
