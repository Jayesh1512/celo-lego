/**
 * Typed errors. The boundary turns these into error envelopes.
 * Spec: lego spec/CONVENTIONS.md section 7.
 */
export interface ErrorPayload {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export class LegoError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string,
              options: { retryable?: boolean; details?: Record<string, unknown> } = {}) {
    super(message);
    this.name = 'LegoError';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }

  toDict(): ErrorPayload {
    const payload: ErrorPayload = {
      code: this.code, message: this.message, retryable: this.retryable,
    };
    if (this.details) payload.details = this.details;
    return payload;
  }
}

export class UsageError extends LegoError {
  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(code, message, { retryable: false, details });
    this.name = 'UsageError';
  }
}
