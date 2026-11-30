import { ErrorEnvelope, type ErrorCode, type RuleCode, type TransitionReason } from '@fixit/contracts';

type Envelope = ErrorEnvelope['error'];
export type AppErrorDetails = NonNullable<Envelope['details']>;
export interface AppErrorExtra {
  fieldErrors?: Record<string, string[]>;
  details?: AppErrorDetails;
}

/** Every expected failure. The filter turns it into the contract ErrorEnvelope. */
export class AppError extends Error {
  override readonly name = 'AppError';
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly extra: AppErrorExtra = {},
  ) {
    super(message);
  }

  static validation(fieldErrors: Record<string, string[]>): AppError {
    return new AppError(400, 'VALIDATION_FAILED', 'Validation failed', { fieldErrors });
  }
  static unauthenticated(): AppError {
    return new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  static suspended(): AppError {
    return new AppError(401, 'ACCOUNT_SUSPENDED', 'Account suspended');
  }
  /** D-4: same answer for unknown email, wrong password, Google-only account, non-admin on admin login. */
  static invalidCredentials(): AppError {
    return new AppError(401, 'UNAUTHENTICATED', 'Invalid credentials', {
      details: { rule: 'invalid_credentials' },
    });
  }
  static rateLimited(): AppError {
    return new AppError(429, 'RATE_LIMITED', 'Too many requests');
  }
  static forbidden(): AppError {
    return new AppError(403, 'FORBIDDEN', 'Forbidden');
  }
  static notFound(what = 'Resource'): AppError {
    return new AppError(404, 'NOT_FOUND', `${what} not found`);
  }
  static rule(rule: RuleCode, details: Omit<AppErrorDetails, 'rule'> = {}): AppError {
    return new AppError(422, 'RULE_VIOLATION', `Rule violated: ${rule}`, { details: { ...details, rule } });
  }
  static transition(reason: TransitionReason, status: string): AppError {
    return new AppError(409, 'INVALID_TRANSITION', `Transition refused: ${reason}`, {
      details: { reason, status },
    });
  }
  static conflict(rule: RuleCode, details: Omit<AppErrorDetails, 'rule'> = {}): AppError {
    return new AppError(409, 'CONFLICT', `Conflict: ${rule}`, { details: { ...details, rule } });
  }
}

export function buildEnvelope(
  code: ErrorCode,
  message: string,
  requestId: string,
  extra: AppErrorExtra = {},
): ErrorEnvelope {
  return ErrorEnvelope.parse({ error: { code, message, requestId, ...extra } });
}
