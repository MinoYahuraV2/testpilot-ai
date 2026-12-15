import type { Metadata } from 'next';
import Link from 'next/link';
import { ListChecks, Activity } from 'lucide-react';
import '@fontsource-variable/noto-sans-thai';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'TestPilot AI',
  description: 'Generate, review and export test cases from software requirements',
};
export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className="antialiased">
      <body className="min-h-screen bg-slate-50 text-slate-950">
        <header className="border-b bg-white">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-5 py-4 sm:px-8">
            <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
              <span className="rounded-lg bg-teal-800 p-1.5 text-white">
                <ListChecks aria-hidden className="size-5" />
              </span>
              TestPilot AI
            </Link>
            <nav aria-label="Main">
              <Link
                href="/"
                aria-current="page"
                className="flex items-center gap-2 rounded-md bg-teal-50 px-3 py-2 text-sm font-medium text-teal-900"
              >
                <Activity aria-hidden className="size-4" />
                System status
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-16">
          <Providers>{children}</Providers>
        </main>
      </body>
    </html>
  );
}
