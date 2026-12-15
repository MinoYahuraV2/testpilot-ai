'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  exchangeAccessLinkSchema,
  exchangeAccessLinkResponseSchema,
} from '@testpilot/api-contract';
import { api, ApiError } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';
import { th } from '@/lib/th';
import { ErrorState, LoadingState } from '@/components/states';

async function exchange() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const input = exchangeAccessLinkSchema.safeParse({ token: params.get('t') });
  try {
    if (!input.success || params.getAll('t').length !== 1) return null;
    const { data } = await api.request<unknown>({
      method: 'post',
      url: '/access-links/exchange',
      data: input.data,
    });
    return exchangeAccessLinkResponseSchema.parse(data).projectId;
  } finally {
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }
}

export default function AccessPage() {
  const router = useRouter();
  const cache = useQueryClient();
  const pending = useRef<Promise<string | null> | null>(null);
  const [error, setError] = useState<Error | null>();
  useEffect(() => {
    let active = true;
    // React Strict Mode remounts effects. Exchange each fragment just once.
    pending.current ??= exchange();
    void pending.current.then(
      (id) => {
        if (!active) return;
        if (!id) {
          setError(null);
          return;
        }
        cache.removeQueries({ queryKey: queryKeys.projects });
        router.replace('/projects/' + id);
      },
      (reason) => {
        if (active)
          setError(
            reason instanceof ApiError && reason.status === 404
              ? null
              : reason instanceof Error
                ? reason
                : new Error(),
          );
      },
    );
    return () => {
      active = false;
    };
  }, [router, cache]);
  return (
    <section className="mx-auto max-w-lg rounded-2xl border bg-white p-6 shadow-sm">
      <h1 className="text-xl font-semibold">{th.link}</h1>
      {error === undefined ? (
        <LoadingState label={th.opening} />
      ) : (
        <>
          {error ? (
            <ErrorState error={error} />
          ) : (
            <p role="alert" className="my-4">
              {th.invalidLink}
            </p>
          )}
          <Link className="text-sm font-medium text-teal-800 underline" href="/">
            {th.back}
          </Link>
        </>
      )}
    </section>
  );
}
