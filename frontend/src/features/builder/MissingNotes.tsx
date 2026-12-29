import { t, type MessageKey } from '../../i18n';
import { useSubjectText } from '../questions/words';
import { useBuilderEnv } from './BuilderContext';
import type { SqlSource } from './generate';
import type { Missing } from './missing';
import { Id, Sentence, StepError } from './ui';

const REMEDY: Record<SqlSource['kind'], MessageKey> = {
  table: 'builder.remedy.table',
  join: 'builder.remedy.join',
  condition: 'builder.remedy.condition',
  measure: 'builder.remedy.measure',
  breakdown: 'builder.remedy.breakdown',
  column: 'builder.remedy.column',
  sort: 'builder.remedy.sort',
  limit: 'builder.remedy.table',
};

const WHAT: Record<Missing['what'], MessageKey> = {
  table: 'builder.missing_table',
  column: 'builder.missing_column',
  filter: 'builder.missing_filter',
  filter_kind: 'builder.missing_filter_kind',
};

/** One missing part, explained in coral: what left, and what to do about it. */
function Note({ missing }: { missing: Missing }) {
  const words = useSubjectText();
  // A filter that is still there goes by its label, as on its pill. Quotes set a label off, as code sets off a name.
  const label = useBuilderEnv().filters.find((filter) => filter.name === missing.filter)?.label;
  const slots = {
    table: <Id>{missing.table ?? ''}</Id>,
    column: <Id>{missing.column ?? ''}</Id>,
    filter: label === undefined ? <Id>{missing.filter ?? ''}</Id> : <Sentence text={t('roles.quoted')} slots={{ name: <bdi>{label}</bdi> }} />,
  };
  return (
    <StepError>
      <Sentence text={words(WHAT[missing.what])} slots={slots} /> {t(missing.filter === undefined ? REMEDY[missing.source.kind] : 'builder.remedy.filter')}
    </StepError>
  );
}

/** The explanations for the parts of one step that the database or the dashboard no longer has. */
export function MissingNotes({ missing, kinds }: { missing: Missing[]; kinds: SqlSource['kind'][] }) {
  return missing
    .filter((item) => kinds.includes(item.source.kind))
    .map((item) => <Note key={`${item.source.kind}:${'index' in item.source ? String(item.source.index) : ''}:${item.what}`} missing={item} />);
}
