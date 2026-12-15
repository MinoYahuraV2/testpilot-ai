import { CircleAlert, Inbox, LoaderCircle } from 'lucide-react';
import { ApiError } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-3 py-6 text-sm text-muted-foreground">
      <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
      {label}
    </div>
  );
}
export function EmptyState({ title, description }: { title: string; description?: string }) {
  return (
    <div className="rounded-xl border border-dashed p-8 text-center">
      <Inbox aria-hidden className="mx-auto mb-3 size-6 text-muted-foreground" />
      <h2 className="font-medium">{title}</h2>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
    </div>
  );
}
export function ErrorState({ error, retry }: { error: Error; retry?: () => void }) {
  const id = error instanceof ApiError && error.status >= 500 && error.problem.requestId;
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-xl border border-destructive/25 bg-destructive/5 p-4 text-sm"
    >
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div>
        <p>{error.message}</p>
        {id && <p className="mt-1 break-all font-mono text-xs">Request ID: {id}</p>}
        {retry && (
          <Button className="mt-3" variant="outline" size="sm" onClick={retry}>
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}
