import { HealthCard } from './health-card';
export default function Home() {
  return (
    <section className="mx-auto max-w-2xl">
      <h1 className="text-3xl font-semibold tracking-tight">System status</h1>
      <p className="mb-7 mt-2 text-sm text-slate-600">Service checks refresh every 10 seconds.</p>
      <HealthCard />
    </section>
  );
}
