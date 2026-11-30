/** BullMQ queue carrying generation jobs. Job id = generation id (idempotent enqueue). */
export const GENERATION_QUEUE = 'generation';

/** Maintenance jobs (daily cleanup, ADR-0022). */
export const MAINTENANCE_QUEUE = 'maintenance';
