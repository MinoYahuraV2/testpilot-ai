'use client';

import { useQuery } from '@tanstack/react-query';
import type { HealthResponse } from '@testpilot/shared-types';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api-client';

async function fetchHealth(): Promise<HealthResponse> {
  const res = await api.get<HealthResponse>('/health');
  if (!res.data || typeof res.data !== 'object' || !('checks' in res.data)) {
    throw new Error(`API unreachable (HTTP ${res.status})`);
  }
  return res.data;
}

function StatusBadge({ up }: { up: boolean }) {
  return <Badge variant={up ? 'secondary' : 'destructive'}>{up ? 'up' : 'down'}</Badge>;
}

/** Phase 1 placeholder: proves web -> /api rewrite -> NestJS -> Postgres/Redis. */
export function HealthCard() {
  const { data, error, isPending } = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    refetchInterval: 10_000,
  });

  return (
    <Card className="w-full max-w-md" data-testid="health-card">
      <CardHeader>
        <CardTitle>System status</CardTitle>
        <CardDescription>API health via the /api rewrite</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {isPending && <p>Checking…</p>}
        {error && <p className="text-destructive">{(error as Error).message}</p>}
        {data && (
          <dl className="grid grid-cols-2 gap-2">
            <dt>API</dt>
            <dd data-testid="api-status">{data.status}</dd>
            <dt>Database</dt>
            <dd>
              <StatusBadge up={data.checks.database === 'up'} />
            </dd>
            <dt>Redis</dt>
            <dd>
              <StatusBadge up={data.checks.redis === 'up'} />
            </dd>
            <dt>Version</dt>
            <dd>{data.version}</dd>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
