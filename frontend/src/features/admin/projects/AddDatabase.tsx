import { Link } from 'react-router';

import { buttonClass } from '../../../components/Button';
import { EmptyBlock } from '../../../components/EmptyState';
import { Icon } from '../../../components/icons';
import { t } from '../../../i18n';

/** An admin's way to add a database. */
export function AddDatabaseLink() {
  return (
    <Link to="/settings/databases/new" className={`${buttonClass('primary')} no-underline`}>
      <Icon name="plus" />
      {t('projects.add')}
    </Link>
  );
}

/** An admin's first step, on every page that has nothing to show before it. */
export function FirstDatabase() {
  return (
    <EmptyBlock title={t('projects.empty')} message={t('projects.empty_hint')}>
      <AddDatabaseLink />
    </EmptyBlock>
  );
}
