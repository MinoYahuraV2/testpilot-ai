'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Copy, KeyRound, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import type {
  AccessLink,
  CreateProjectResponse,
  Project,
  CreateProjectInput,
} from '@testpilot/api-contract';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';
import { th } from '@/lib/th';
import { useProjectForm } from '@/lib/use-project-form';
import { Button } from './ui/button';
import { ThaiText } from './thai-text';
import { ErrorState } from './states';

type Action =
  { mode: 'create'; project?: never } | { mode: 'edit' | 'remove' | 'rotate'; project: Project };
type Props = Action & { close: () => void };
const field =
  'mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base font-normal outline-teal-700 placeholder:text-slate-400 aria-invalid:border-red-600';
export const primary = 'h-10 bg-teal-800 px-4 text-white hover:bg-teal-900';

function LinkResult({
  url,
  finish,
  created,
}: {
  url: string;
  finish: () => void;
  created: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <>
      <KeyRound className="mb-4 text-teal-800" aria-hidden />
      <h2 id="dialog-title" className="text-xl font-semibold">
        {th.linkTitle}
      </h2>
      <p className="mt-3 text-sm leading-6">
        <ThaiText text={th.once} />
      </p>
      <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-950">
        <ThaiText text={th.rights} />
      </p>
      <label className="mt-5 block text-sm font-medium">
        {th.link}
        <input
          className={field}
          readOnly
          spellCheck={false}
          value={url}
          onFocus={(event) => event.target.select()}
        />
      </label>
      {failed && (
        <p className="mt-2 text-sm text-red-700" role="alert">
          <ThaiText text={th.copyFailed} />
        </p>
      )}
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button variant="outline" className="h-10" onClick={copy}>
          {copied ? <Check /> : <Copy />}
          {copied ? th.copied : th.copy}
        </Button>
        <Button className={primary} onClick={finish}>
          {created ? th.open : th.done}
        </Button>
      </div>
    </>
  );
}

export function ProjectDialog({ mode, project, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const cache = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error>();
  // Keep the one-time secret out of the query and mutation caches.
  const [result, setResult] = useState<{ url: string; id: string }>();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useProjectForm(project);
  const form = mode === 'create' || mode === 'edit';
  const title = { create: th.create, edit: th.edit, remove: th.confirmDelete, rotate: th.newLink }[
    mode
  ];
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    if (result) dialog.current?.querySelector('input')?.focus();
  }, [result]);
  function showLink(id: string, token: string) {
    setResult({ id, url: window.location.origin + '/access#t=' + token });
  }
  async function submit(input?: CreateProjectInput) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (mode === 'create') {
        const { data } = await api.request<CreateProjectResponse>({
          method: 'post',
          url: '/projects',
          data: input,
        });
        showLink(data.project.id, data.accessLink.token);
        void cache.invalidateQueries({ queryKey: queryKeys.projects, exact: true });
      } else {
        const path = '/projects/' + project.id;
        if (mode === 'rotate') {
          const { data } = await api.request<AccessLink>({
            method: 'post',
            url: path + '/access-links',
          });
          showLink(project.id, data.token);
        } else if (mode === 'remove') {
          await api.remove(path);
          // The workspace uses gcTime: 0. Removing an observed query before navigation
          // makes the mounted page fetch the deleted project again.
          void cache.invalidateQueries({ queryKey: queryKeys.projects, exact: true });
          toast.success(th.deleted);
          close();
          router.replace('/');
        } else {
          const { data } = await api.request<Project>({ method: 'patch', url: path, data: input });
          cache.setQueryData(queryKeys.project(project.id), data);
          void cache.invalidateQueries({ queryKey: queryKeys.projects, exact: true });
          toast.success(th.saved);
          close();
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e : new Error());
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy && !result) close();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl bg-white p-6 text-slate-950 shadow-2xl sm:p-8"
    >
      {result ? (
        <LinkResult
          url={result.url}
          created={mode === 'create'}
          finish={() => {
            close();
            if (mode === 'create') router.push('/projects/' + result.id);
          }}
        />
      ) : (
        <form
          noValidate
          onSubmit={
            form
              ? handleSubmit((values) => submit(values))
              : (e) => {
                  e.preventDefault();
                  void submit();
                }
          }
        >
          <h2 id="dialog-title" className="text-xl font-semibold">
            {title}
          </h2>
          {form ? (
            <fieldset disabled={busy} className="mt-6 space-y-5 text-sm font-medium">
              <div>
                <label htmlFor="project-name">{th.name}</label>
                <input
                  id="project-name"
                  className={field}
                  placeholder={th.nameHint}
                  required
                  aria-invalid={!!errors.name}
                  aria-describedby={errors.name ? 'name-error' : undefined}
                  {...register('name')}
                />
                {errors.name && (
                  <p id="name-error" className="mt-1 text-red-700" role="alert">
                    {errors.name.type === 'too_big' ? th.longName : th.nameError}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="project-description">
                  {th.desc} <span className="font-normal text-slate-500">({th.optional})</span>
                </label>
                <textarea
                  rows={3}
                  id="project-description"
                  className={field}
                  placeholder={th.descHint}
                  aria-invalid={!!errors.description}
                  {...register('description')}
                />
                {errors.description && (
                  <p className="text-red-700" role="alert">
                    {th.longDescription}
                  </p>
                )}
              </div>
              <fieldset>
                <legend>{th.language}</legend>
                <div className="mt-2 grid grid-cols-2 gap-3">
                  {(['EN', 'TH'] as const).map((lang) => (
                    <label
                      key={lang}
                      className="flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 has-checked:border-teal-700 has-checked:bg-teal-50"
                    >
                      <input
                        type="radio"
                        value={lang}
                        {...register('outputLanguage')}
                        className="size-4 accent-teal-800"
                      />
                      {th.languages[lang]}
                    </label>
                  ))}
                </div>
                {errors.outputLanguage && <p role="alert">{th.languageError}</p>}
              </fieldset>
            </fieldset>
          ) : (
            <>
              <p className="mt-4 font-medium wrap-anywhere">{project?.name}</p>
              <p className="mt-4 flex gap-3 rounded-xl bg-amber-50 p-4 text-sm leading-6 text-amber-950">
                <TriangleAlert className="size-5 shrink-0" aria-hidden />
                <span className="min-w-0">
                  <ThaiText text={mode === 'remove' ? th.deleteWarning : th.rotateWarning} />
                </span>
              </p>
            </>
          )}
          {error && <ErrorState error={error} />}
          <div className="mt-7 flex justify-end gap-3">
            <Button
              type="button"
              disabled={busy}
              variant="outline"
              className="h-10 px-4"
              onClick={close}
            >
              {th.cancel}
            </Button>
            <Button
              type="submit"
              disabled={busy}
              className={
                mode === 'remove' ? 'h-10 bg-red-700 px-4 text-white hover:bg-red-800' : primary
              }
            >
              {busy
                ? th.busy
                : mode === 'edit'
                  ? th.save
                  : mode === 'rotate'
                    ? th.newLink
                    : mode === 'remove'
                      ? th.remove
                      : th.create}
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
}
