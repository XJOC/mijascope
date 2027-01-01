import { hashKey, isCancelledError, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ApiError, apiGet } from '../../api/client';
import type { Me } from '../../api/types';
import { ME_QUERY_KEY, watchReturn } from './useMe';

const RETURN_QUERY_KEY = ['auth', 'return'] as const;

// A computer that wakes up is often back before its network: about seven seconds of tries.
const TRIES = 3;
const unanswered = (error: unknown) => !(error instanceof ApiError) || error.status >= 500;

/**
 * Asks again who is signed in, in a query of its own: the screens that watch the session close while it is checked, and
 * here they must hear of it only when something about the person changed.
 */
async function confirmMe(client: QueryClient): Promise<void> {
  const user = await client.fetchQuery({
    queryKey: RETURN_QUERY_KEY,
    queryFn: ({ signal }) => apiGet<Me>('/auth/me', signal),
    staleTime: 0,
    gcTime: 0,
    retry: (failures, error) => failures < TRIES && unanswered(error),
  });
  if (hashKey([user]) !== hashKey([client.getQueryData(ME_QUERY_KEY)])) {
    client.setQueryData(ME_QUERY_KEY, user);
  }
}

/** Why the page is covered: nothing is known yet, or the check failed with this error. */
export interface Cover {
  error: unknown;
}

const UNKNOWN: Cover = { error: null };

type SetCover = (cover: Cover | null) => void;

function check(client: QueryClient, setCover: SetCover) {
  confirmMe(client).then(
    () => setCover(null),
    (error: unknown) => {
      // Left again before the answer: the next return asks anew.
      if (!isCancelledError(error)) setCover({ error });
    },
  );
}

/**
 * Checks the session each time the person comes back. The screen stays as they left it meanwhile, because many people
 * read a dashboard beside another program. It is covered only when the check fails, or when the browser brings the page
 * back from its memory, where someone else may have signed in since.
 */
export function followReturns(client: QueryClient, setCover: SetCover): () => void {
  const hide = () => setCover(UNKNOWN);
  window.addEventListener('pagehide', hide);
  const stop = watchReturn(
    () => void client.cancelQueries({ queryKey: RETURN_QUERY_KEY, exact: true }),
    () => check(client, setCover),
  );
  return () => {
    window.removeEventListener('pagehide', hide);
    stop();
  };
}

export function useReturnCheck(): { cover: Cover | null; retry: () => void } {
  const client = useQueryClient();
  const [cover, setCover] = useState<Cover | null>(null);
  useEffect(() => followReturns(client, setCover), [client]);
  return {
    cover,
    retry: () => {
      setCover(UNKNOWN);
      check(client, setCover);
    },
  };
}
