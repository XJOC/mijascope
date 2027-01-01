import type { PublicLink } from '../../../api/types';
import { tableFrameClass } from '../../../components/tableStyles';
import { LinkRow } from './LinkRow';
import { LinksHead } from './LinksSkeleton';

interface LinksTableProps {
  links: readonly PublicLink[];
  now: number;
  onRevoked: () => void;
}

export function LinksTable({ links, now, onRevoked }: LinksTableProps) {
  return (
    <div className={tableFrameClass}>
      <table className="w-full border-collapse text-control">
        <LinksHead />
        <tbody>
          {links.map((link) => (
            <LinkRow key={link.id} link={link} now={now} onRevoked={onRevoked} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
