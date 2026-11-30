import { HealthCard } from './health-card';

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-8 p-8">
      <div className="text-center">
        <h1 className="text-3xl font-semibold tracking-tight">TestPilot AI</h1>
        <p className="mt-2 text-muted-foreground">
          Turn software requirements into reviewed, exportable test cases.
        </p>
      </div>
      <HealthCard />
    </main>
  );
}
