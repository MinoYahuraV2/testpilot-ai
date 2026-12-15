/** Fields the API attaches to the Express request. */
export interface SessionContext {
  id: string;
  expiresAt: Date;
}

declare module 'express' {
  interface Request {
    /** Set by SessionMiddleware when the session cookie is valid. */
    tpSession?: SessionContext;
  }
}

export function requestIdOf(req: { id?: unknown }): string {
  return typeof req.id === 'string' ? req.id : 'unknown';
}
