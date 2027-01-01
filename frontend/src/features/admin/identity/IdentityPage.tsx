import { Button } from '../../../components/Button';
import { t } from '../../../i18n';
import { useSettings } from '../../dashboards/useBoardLayout';
import { useIdentity } from '../../identity/useIdentity';
import { IdentityEditor } from './IdentityEditor';
import { IdentityLoading } from './IdentityLoading';
import { PageHead } from './PageHead';

const nothing = () => undefined;

function Head({ note }: { note: string }) {
  return <PageHead note={{ tone: 'muted', text: note }} busy={false} canSave={false} canCancel={false} onSave={nothing} onCancel={nothing} onPreview={nothing} />;
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex max-w-prose flex-col items-start gap-2.5 px-6 py-8 max-phone:px-3.5">
      <p className="text-control text-ink-2">{t('identity.load_failed')}</p>
      <Button onClick={onRetry}>{t('action.retry')}</Button>
    </div>
  );
}

/** Settings › الهوية والمظهر: the organization's name, logo, colours and card shape. */
export function IdentityPage() {
  const identity = useIdentity();
  const settings = useSettings();
  if (identity.data !== undefined && settings.data !== undefined) {
    return <IdentityEditor identity={identity.data} layout={settings.data.board_layout} />;
  }
  const failed = identity.isError || settings.isError;
  const retry = () => {
    for (const query of [identity, settings]) {
      if (query.isError) {
        void query.refetch();
      }
    }
  };
  return (
    <div className="flex h-full min-h-0 flex-col max-phone:h-auto">
      <Head note={failed ? '' : t('state.loading')} />
      {failed ? <LoadFailed onRetry={retry} /> : <IdentityLoading />}
    </div>
  );
}
