'use client';
import { th, dateTH } from '@/lib/th';

import { useQuery } from '@tanstack/react-query';
import { Database, Layers, Server, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

import { Badge } from '@/components/ui/badge';
import { LoadingState, ErrorState } from '@/components/states';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

const intervalSeconds = 10;

export function HealthCard() {
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: queryKeys.health,
    queryFn: api.health,
    refetchInterval: intervalSeconds * 1000,
  });
  async function refresh() {
    const result = await refetch();
    if (result.isSuccess) toast.success(th.updated);
  }
  if (error) return <ErrorState error={error} retry={refresh} />;
  if (!data) return <LoadingState label={th.checking} />;
  const services = [
    [th.api, Server, data.status],
    [th.database, Database, data.checks.database],
    [th.cache, Layers, data.checks.redis],
  ] as const;
  return (
    <div data-testid="health-card">
      <dl className="divide-y">
        {services.map(([name, Icon, status]) => {
          const healthy = status === 'ok' || status === 'up';
          return (
            <div key={name} className="flex items-center justify-between px-5 py-5 sm:px-7">
              <dt className="flex items-center gap-3 text-sm font-medium">
                <Icon aria-hidden className="size-5 text-slate-500" />
                {name}
              </dt>
              <dd data-testid={name === th.api ? 'api-status' : undefined}>
                <Badge
                  variant={healthy ? 'secondary' : 'destructive'}
                  className={healthy ? 'bg-emerald-50 text-emerald-800' : ''}
                >
                  <span className="size-1.5 rounded-full bg-current" />
                  {th.states[status]}
                </Badge>
              </dd>
            </div>
          );
        })}
      </dl>
      {data.requestId && (
        <p className="px-5 pb-4 text-xs sm:px-7">
          {th.reference} <span className="wrap-anywhere">{data.requestId}</span>
        </p>
      )}
      <div className="flex flex-wrap gap-3 items-center justify-between border-t bg-slate-50/60 px-5 py-3 sm:px-7">
        <div className="text-xs leading-5 text-slate-600">
          <p>
            {th.checked} {dateTH.format(new Date(data.timestamp))}
          </p>
          <p>
            {th.interval(intervalSeconds)} · {th.version} {data.version}
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={isFetching} onClick={refresh}>
          <RefreshCw aria-hidden />
          {th.refresh}
        </Button>
      </div>
    </div>
  );
}
