'use client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';
import { LoadingState, ErrorState } from '@/components/states';
import { Toaster } from '@/components/ui/sonner';

function SessionGate({ children }: { children: ReactNode }) {
  const session = useQuery({
    queryKey: queryKeys.session,
    queryFn: api.bootstrap,
    staleTime: Infinity,
    enabled: typeof window !== 'undefined',
  });
  if (session.isPending) return <LoadingState label="Starting session…" />;
  if (session.isError)
    return <ErrorState error={session.error} retry={() => void session.refetch()} />;
  return children;
}
export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30000, retry: false, refetchOnWindowFocus: false },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <SessionGate>{children}</SessionGate>
      <Toaster />
    </QueryClientProvider>
  );
}
