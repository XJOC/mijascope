import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { t } from '../../i18n';
import { ResultRow } from './ResultRow';

const found = (approxRows: number | null) =>
  renderToStaticMarkup(
    <ResultRow
      row={{ kind: 'table', key: 't7:orders', databaseId: 7, name: 'orders', approxRows }}
      id="row" words={[]} active={false} retrying={false} onHover={() => undefined} onChoose={() => undefined}
    />,
  );

it('says how many rows a found table has, and only that it is a table where nobody counted them', () => {
  expect(found(3000)).toContain('3,000');
  expect(found(3000)).not.toContain(t('find.kind_table'));
  expect(found(null)).toContain(`>${t('find.kind_table')}</span>`);
});
