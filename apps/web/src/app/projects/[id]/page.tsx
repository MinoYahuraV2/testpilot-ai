'use client';
import { Suspense, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { type Project, type RequirementSummary, idParamSchema } from '@testpilot/api-contract';
import { ArrowLeft, FileText, KeyRound, Pencil, Trash2, Sparkles } from 'lucide-react';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';
import { th, numberTH, dateTH } from '@/lib/th';
import { SessionGate } from '../../providers';
import { Button } from '@/components/ui/button';
import { ProjectDialog } from '@/components/project-dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';

function Requirements({ id }: { id: string }) {
  const { data, error, refetch } = useQuery({
    queryKey: queryKeys.requirements(id),
    staleTime: 0,
    gcTime: 0,
    queryFn: async () =>
      (await api.request<RequirementSummary[]>({ url: '/projects/' + id + '/requirements' })).data,
  });
  if (error) return <ErrorState error={error} retry={() => void refetch()} />;
  if (!data) return <LoadingState />;
  if (!data.length) return <EmptyState title={th.noRequirements} />;
  return (
    <ul className="divide-y">
      {data.map((row) => (
        <li key={row.id} className="flex items-center gap-3 py-4">
          <FileText aria-hidden className="size-5 shrink-0 text-teal-700" />
          <div className="min-w-0">
            <h3 className="font-medium wrap-anywhere">{row.title}</h3>
            <p className="mt-1 text-xs text-slate-600">
              {numberTH.format(row.itemCount)} {th.items} · {dateTH.format(new Date(row.updatedAt))}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Workspace({ id }: { id: string }) {
  const [mode, setMode] = useState<'edit' | 'rotate' | 'remove'>();
  const valid = idParamSchema.safeParse({ id }).success;
  const { data, error, refetch } = useQuery({
    queryKey: queryKeys.project(id),
    enabled: valid,
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => (await api.request<Project>({ url: '/projects/' + id })).data,
  });
  if (!valid) return <p role="alert">{th.errors.INVALID_ID}</p>;
  if (error) return <ErrorState error={error} retry={() => void refetch()} />;
  if (!data) return <LoadingState />;
  return (
    <>
      <section className="rounded-2xl border bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-3xl font-semibold leading-snug wrap-anywhere">{data.name}</h1>
        {data.description && (
          <p className="mt-3 whitespace-pre-wrap text-slate-600 wrap-anywhere">
            {data.description}
          </p>
        )}
        <p className="mt-4 text-sm text-slate-600">
          {th.language} · {th.languages[data.outputLanguage]}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button variant="outline" onClick={() => setMode('edit')}>
            <Pencil />
            {th.edit}
          </Button>
          <Button variant="outline" onClick={() => setMode('rotate')}>
            <KeyRound />
            {th.newLink}
          </Button>
          <Button variant="destructive" onClick={() => setMode('remove')}>
            <Trash2 />
            {th.remove}
          </Button>
        </div>
      </section>
      <section className="mt-6 rounded-2xl border bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">
            {th.requirements} ({numberTH.format(data.requirementCount)})
          </h2>
          <Button disabled aria-describedby="later">
            <Sparkles />
            {th.generate}
          </Button>
        </div>
        <p id="later" className="mb-5 text-sm text-slate-600">
          {th.later}
        </p>
        <Requirements id={id} />
      </section>
      {mode && <ProjectDialog mode={mode} project={data} close={() => setMode(undefined)} />}
    </>
  );
}
function CurrentProject() {
  const { id } = useParams<{ id: string }>();
  return <Workspace key={id} id={id} />;
}
export default function ProjectPage() {
  return (
    <>
      <Link
        className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-teal-800"
        href="/"
      >
        <ArrowLeft className="size-4" />
        {th.back}
      </Link>
      <SessionGate>
        <Suspense fallback={<LoadingState />}>
          <CurrentProject />
        </Suspense>
      </SessionGate>
    </>
  );
}
