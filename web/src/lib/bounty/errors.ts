/**
 * One error shape for the whole app.
 *
 * `code` is stable and SCREAMING_SNAKE so a caller can branch on it; `status` is the
 * HTTP status the API returns. A handled failure is data, never a thrown string.
 */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function asAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const message = err instanceof Error ? err.message : String(err);
  return new AppError('INTERNAL', message, 500);
}

/** The response body for a failure, in one place so the API cannot drift. */
export function errorBody(err: unknown) {
  const e = asAppError(err);
  return {
    status: 'error' as const,
    error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) },
  };
}