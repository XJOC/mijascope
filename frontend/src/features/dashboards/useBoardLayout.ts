import { useQuery, useQueryClient } from '@tanstack/react-query';

import { apiGet } from '../../api/client';
import type { Settings } from '../../api/navigation';
import type { Layout } from '../../api/types';
import { ME_QUERY_KEY } from '../auth/useMe';

export const SETTINGS_KEY = ['settings'] as const;

/** Joined until the settings arrive, which is DESIGN.md's default and the stored one on a new install. */
const DEFAULT_LAYOUT: Layout = 'seamed';

/** GET /settings, once per session: the sign-in keeps it until a save replaces it. */
export function useSettings() {
  const client = useQueryClient();
  return useQuery({
    // The application's shape is drawn before it is known who is signed in, and must not ask in their place.
    enabled: () => client.getQueryData(ME_QUERY_KEY) !== undefined,
    queryKey: SETTINGS_KEY,
    queryFn: ({ signal }) => apiGet<Settings>('/settings', signal),
    staleTime: Infinity,
  });
}

/** The organization's card shape; every board draws its cards with it. */
export function useBoardLayout(): Layout {
  const settings = useSettings();
  return settings.data?.board_layout ?? DEFAULT_LAYOUT;
}
