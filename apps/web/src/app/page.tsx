'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import type { Project } from '@testpilot/api-contract';
import { ArrowUpRight, Clock3, FolderOpen, Plus, LayoutGrid } from 'lucide-react';
import { th, numberTH, dateTH } from '@/lib/th';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { ProjectDialog, primary } from '@/components/project-dialog';
import { SessionGate } from './providers';

function ProjectList() {
  const { data, error, refetch } = useQuery({
    queryKey: queryKeys.projects,
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => (await api.request<Project[]>({ url: '/projects' })).data,
  });
  if (error) return <ErrorState error={error} retry={() => void refetch()} />;
  if (!data) return <LoadingState />;
  if (!data.length)
    return (
      <div className="p-5">
        <EmptyState title={th.noProjects} description={th.firstProject} />
      </div>
    );
  const sorted = [...data].sort(
    (a, b) => Date.parse(b.lastAccessedAt) - Date.parse(a.lastAccessedAt),
  );
  return (
    <>
      <section className="bg-slate-50/60 p-5 sm:px-7">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-medium text-slate-600">
          <Clock3 aria-hidden className="size-4" />
          {th.recent}
        </h3>
        <div className="grid gap-3 sm:grid-cols-3">
          {sorted.slice(0, 3).map((project) => (
            <Link
              key={project.id}
              href={'/projects/' + project.id}
              className="flex min-w-0 items-center gap-3 rounded-xl border bg-white p-4 hover:border-teal-600"
            >
              <FolderOpen className="size-5 shrink-0 text-teal-700" aria-hidden />
              <div className="min-w-0">
                <p className="wrap-anywhere font-semibold">{project.name}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {dateTH.format(new Date(project.lastAccessedAt))}
                </p>
              </div>
            </Link>
          ))}
        </div>
      </section>
      <ul className="divide-y">
        {sorted.map((project) => (
          <li key={project.id}>
            <Link
              className="group flex items-center gap-4 px-5 py-5 hover:bg-teal-50/50 sm:px-7"
              href={'/projects/' + project.id}
            >
              <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-[1fr_1.2fr] sm:items-center">
                <div className="min-w-0">
                  <h3 className="font-semibold wrap-anywhere group-hover:text-teal-800">
                    {project.name}
                  </h3>
                  {project.description && (
                    <p className="mt-1 wrap-anywhere text-sm leading-6 text-slate-500">
                      {project.description}
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-sm font-medium">
                    {th.requirements} {numberTH.format(project.requirementCount)} · {th.cases}{' '}
                    {numberTH.format(project.testCaseCounts.total)}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-slate-600">
                    {th.draft} {numberTH.format(project.testCaseCounts.draft)} · {th.approved}{' '}
                    {numberTH.format(project.testCaseCounts.approved)} · {th.rejected}{' '}
                    {numberTH.format(project.testCaseCounts.rejected)}
                  </p>
                </div>
              </div>
              <ArrowUpRight aria-hidden className="size-5 shrink-0 text-teal-700" />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function Home() {
  const [creating, setCreating] = useState(false);
  return (
    <>
      <section className="relative isolate overflow-hidden rounded-3xl bg-[#073f42] px-6 py-8 text-white sm:px-10 sm:py-10">
        <svg
          aria-hidden
          viewBox="0 0 360 220"
          className="absolute inset-y-0 right-4 -z-10 hidden h-full lg:block"
          fill="none"
        >
          <defs>
            <pattern id="grid" width="18" height="18" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1" fill="#76d6c9" opacity=".32" />
            </pattern>
          </defs>
          <path fill="url(#grid)" d="M0 0h360v220H0z" />
          <circle cx="190" cy="110" r="100" stroke="#287276" />
          <circle cx="190" cy="110" r="78" fill="#105659" />
          <g transform="rotate(10 200 110)">
            <rect x="155" y="39" width="118" height="145" rx="14" fill="#1b7976" stroke="#4eb7a9" />
          </g>
          <g transform="rotate(-8 176 110)">
            <rect x="112" y="35" width="125" height="150" rx="14" fill="#ecfdf8" />
            <path d="M132 60h56" stroke="#196561" strokeWidth="7" strokeLinecap="round" />
            {[87, 116, 145].map((y) => (
              <g key={y} transform={'translate(132 ' + y + ')'}>
                <rect width="15" height="15" rx="4" fill="#abe8d8" />
                <path d="m4 7 3 3 5-6" stroke="#10776d" strokeWidth="2" />
                <path d="M25 7h55" stroke="#83bfb5" strokeWidth="5" strokeLinecap="round" />
              </g>
            ))}
          </g>
          <circle cx="245" cy="155" r="32" fill="#aff2cd" stroke="#073f42" strokeWidth="5" />
          <path
            d="m231 155 10 10 18-21"
            stroke="#075951"
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <h1 className="text-3xl font-semibold leading-snug sm:text-4xl">{th.myProjects}</h1>
        <p className="mt-2 max-w-lg text-pretty text-sm leading-6 text-teal-50 sm:text-base">
          {th.description}
        </p>
        <Button
          className={primary + ' mt-6 !bg-white !text-teal-950 hover:!bg-teal-50'}
          onClick={() => setCreating(true)}
        >
          <Plus />
          {th.create}
        </Button>
      </section>
      <section className="mt-7 overflow-hidden rounded-2xl border bg-white shadow-sm">
        <h2 className="flex items-center gap-3 border-b px-5 py-5 text-lg font-semibold sm:px-7">
          <LayoutGrid aria-hidden className="size-5 text-teal-700" />
          {th.all}
        </h2>
        <SessionGate>
          <ProjectList />
        </SessionGate>
      </section>
      {creating && <ProjectDialog mode="create" close={() => setCreating(false)} />}
    </>
  );
}
