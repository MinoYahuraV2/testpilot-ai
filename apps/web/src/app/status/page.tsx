import { Activity } from 'lucide-react';
import { th } from '@/lib/th';
import { HealthCard } from '../health-card';
import { SessionGate } from '../providers';

export default function Home() {
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-4xl font-semibold tracking-tight">{th.brand}</h1>
      <p className="mt-3 max-w-xl text-base leading-7 text-slate-600">{th.description}</p>
      <section
        aria-labelledby="status-title"
        className="mt-9 overflow-hidden rounded-2xl border bg-white shadow-sm"
      >
        <h2
          id="status-title"
          className="flex items-center gap-3 border-b px-5 py-5 text-lg font-semibold sm:px-7"
        >
          <Activity aria-hidden className="size-5 text-teal-700" />
          {th.status}
        </h2>
        <SessionGate>
          <HealthCard />
        </SessionGate>
      </section>
    </div>
  );
}
