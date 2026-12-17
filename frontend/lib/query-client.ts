import { QueryClient } from '@tanstack/react-query';

/**
 * Shared React Query defaults for the whole app.
 * - staleTime 30s: avoids re-fetching fresh server data on every mount/nav.
 * - refetchOnWindowFocus off: ERP tables/forms keep their in-progress state.
 */
export const queryClientOptions = {
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
};

export function createQueryClient() {
  return new QueryClient(queryClientOptions);
}
