'use client';
import { useQuery } from '@tanstack/react-query';
import { Database, Layers, Server, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { LoadingState, ErrorState } from '@/components/states';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

export function HealthCard() {
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: queryKeys.health,
    queryFn: api.health,
    refetchInterval: 10000,
  });
  async function refresh() {
    const result = await refetch();
    if (result.isSuccess) toast.success('Service checks updated');
  }
  if (error) return <ErrorState error={error} retry={refresh} />;
  if (!data) return <LoadingState label="Checking services…" />;
  const services = [
    ['API', Server, data.status],
    ['Database', Database, data.checks.database],
    ['Redis', Layers, data.checks.redis],
  ] as const;
  return (
    <Card className="gap-0 overflow-hidden py-0" data-testid="health-card">
      <dl className="divide-y">
        {services.map(([name, Icon, status]) => {
          const healthy = status === 'ok' || status === 'up';
          return (
            <div key={name} className="flex items-center justify-between px-5 py-5 sm:px-7">
              <dt className="flex items-center gap-3 text-sm font-medium">
                <Icon aria-hidden className="size-5 text-slate-500" />
                {name}
              </dt>
              <dd data-testid={name === 'API' ? 'api-status' : undefined}>
                <Badge
                  variant={healthy ? 'secondary' : 'destructive'}
                  className={healthy ? 'bg-emerald-50 text-emerald-800' : ''}
                >
                  <span className="size-1.5 rounded-full bg-current" />
                  {status}
                </Badge>
              </dd>
            </div>
          );
        })}
      </dl>
      {data.requestId && (
        <p className="break-all px-5 pb-4 font-mono text-xs sm:px-7">
          Request ID: {data.requestId}
        </p>
      )}
      <div className="flex items-center justify-between border-t bg-slate-50/60 px-5 py-3 sm:px-7">
        <span className="font-mono text-xs text-slate-600">Version {data.version}</span>
        <Button variant="outline" size="sm" disabled={isFetching} onClick={refresh}>
          <RefreshCw aria-hidden />
          Refresh
        </Button>
      </div>
    </Card>
  );
}
