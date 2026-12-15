'use client';
import { Activity, FolderOpen } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { th } from '@/lib/th';
export function Navigation() {
  const path = usePathname();
  return (
    <nav
      className="flex items-center gap-1 text-sm font-medium sm:gap-3"
      aria-label={th.navigation}
    >
      {(
        [
          ['/', th.projects, FolderOpen],
          ['/status', th.status, Activity],
        ] as const
      ).map(([url, label, Icon]) => {
        const active = path === url || (url === '/' && path.startsWith('/projects/'));
        return (
          <Link
            key={url}
            href={url}
            aria-current={active ? 'page' : undefined}
            className="flex items-center gap-2 rounded-lg px-2 py-2 text-slate-600 hover:text-teal-800 aria-[current=page]:bg-teal-50 aria-[current=page]:text-teal-900 sm:px-3"
          >
            <Icon aria-hidden className="hidden size-4 sm:block" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
