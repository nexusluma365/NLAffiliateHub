/** Errors whose `publicMessage` is safe to show to end users. Everything else becomes a generic 500. */
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    public publicMessage: string,
    public details?: Record<string, unknown>,
  ) {
    super(publicMessage);
    this.name = 'AppError';
  }
}

export const badRequest = (msg: string, details?: Record<string, unknown>) => new AppError(400, 'bad_request', msg, details);
export const unauthorized = () => new AppError(401, 'unauthorized', 'Please sign in to continue.');
export const forbidden = (msg = 'You do not have access to this resource.') => new AppError(403, 'forbidden', msg);
export const notFound = (msg = 'Not found.') => new AppError(404, 'not_found', msg);
export const conflict = (msg: string) => new AppError(409, 'conflict', msg);
export const tooManyRequests = () => new AppError(429, 'rate_limited', 'Too many requests. Please wait a moment and try again.');

/** A third-party API call failed (network, 5xx, 429, or unexpected response). */
export class ProviderError extends Error {
  constructor(
    public provider: 'rewardful' | 'stripe' | 'r2' | 'resend',
    public httpStatus: number | null,
    message: string,
    public retryable: boolean,
  ) {
    super(`${provider}: ${message}`);
    this.name = 'ProviderError';
  }
}
