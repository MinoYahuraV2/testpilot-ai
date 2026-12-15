import { Prisma } from '../generated/prisma/client.js';

interface AdapterMeta {
  target?: unknown;
  driverAdapterError?: {
    cause?: { kind?: string; constraint?: { index?: string; fields?: string[] } };
  };
}

/**
 * True only when `error` is a unique violation of the named index (Prisma with the pg
 * driver adapter reports it as `meta.driverAdapterError.cause.constraint.index`). Other
 * unique violations must not be mistaken for it (review S7-09).
 */
export function isUniqueViolationOn(error: unknown, index: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const meta = error.meta as AdapterMeta | undefined;
  const constraint = meta?.driverAdapterError?.cause?.constraint;
  if (constraint?.index) return constraint.index === index;
  // Engine-based clients report the constraint name (or fields) as `target`.
  return meta?.target === index;
}
