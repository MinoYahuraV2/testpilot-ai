'use client';
import { th } from '@/lib/th';

import { Toaster as Sonner } from 'sonner';

export function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      containerAriaLabel={th.notifications}
      closeButton
      toastOptions={{
        closeButtonAriaLabel: th.close,
        classNames: {
          toast: '!bg-popover !text-popover-foreground !border-border',
          description: '!text-muted-foreground',
        },
      }}
    />
  );
}
