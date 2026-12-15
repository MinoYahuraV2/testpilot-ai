import { Suspense } from 'react';
import { th } from '@/lib/th';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Navigation } from './navigation';
import { ListChecks } from 'lucide-react';
import '@fontsource-variable/noto-sans-thai';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: th.brand,
  description: th.description,
};
export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="th" className="antialiased">
      <body className="min-h-screen bg-slate-50 text-slate-950">
        <header className="border-b bg-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-1 px-3 py-4 sm:px-8">
            <Link
              href="/"
              className="flex items-center gap-1.5 whitespace-nowrap font-semibold tracking-tight"
            >
              <span className="rounded-lg bg-teal-800 p-1.5 text-white">
                <ListChecks aria-hidden className="size-5" />
              </span>
              {th.brand}
            </Link>
            <Suspense fallback={null}>
              <Navigation />
            </Suspense>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
          <Providers>{children}</Providers>
        </main>
      </body>
    </html>
  );
}
