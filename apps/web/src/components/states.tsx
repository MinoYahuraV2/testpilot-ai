import { CircleAlert, Inbox, LoaderCircle } from 'lucide-react';
import { ApiError, NetworkError } from '@/lib/api-client';
import { th } from '@/lib/th';
import { ThaiText } from './thai-text';
import { Button } from '@/components/ui/button';

export function LoadingState({ label = th.loading }: { label?: string }) {
  return (
    <div
      role="status"
      className="flex items-center gap-3 px-5 py-7 text-sm text-muted-foreground sm:px-7"
    >
      <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
      <span className="min-w-0">
        <ThaiText text={label} />
      </span>
    </div>
  );
}
export function EmptyState({
  title = th.empty,
  description,
}: {
  title?: string;
  description?: string;
}) {
  return (
    <div className="rounded-xl border border-dashed p-8 text-center">
      <Inbox aria-hidden className="mx-auto mb-3 size-6 text-muted-foreground" />
      <h2 className="font-medium">
        <ThaiText text={title} />
      </h2>
      {description && (
        <p className="mt-1 text-sm text-muted-foreground">
          <ThaiText text={description} />
        </p>
      )}
    </div>
  );
}
export function errorMessage(error: Error) {
  if (error instanceof NetworkError) return th.offline;
  if (error instanceof ApiError) {
    if (error.gatewayFailure) return th.offline;
    const { code, details } = error.problem;
    if (
      code === 'TEXT_TOO_LONG' &&
      details &&
      typeof details === 'object' &&
      'field' in details &&
      details.field === 'items'
    )
      return th.itemsTooLong;
    if (Object.hasOwn(th.errors, error.problem.code)) return th.errors[error.problem.code];
    if (error.status >= 500) return th.errors.INTERNAL_ERROR;
  }
  return th.unexpected;
}
export function ErrorState({ error, retry }: { error: Error; retry?: () => void }) {
  const id = error instanceof ApiError && error.status >= 500 && error.problem.requestId;
  return (
    <div role="alert" className="flex items-start gap-3 px-5 py-6 sm:px-7">
      <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-red-600" />
      <div className="min-w-0">
        <p className="leading-7">
          <ThaiText text={errorMessage(error)} />
        </p>
        {id && (
          <p className="mt-1 text-xs text-slate-600">
            {th.reference} <span className="font-mono wrap-anywhere">{id}</span>
          </p>
        )}
        {retry && (
          <Button className="mt-4 bg-teal-800 text-white hover:bg-teal-900" onClick={retry}>
            {th.retry}
          </Button>
        )}
      </div>
    </div>
  );
}
