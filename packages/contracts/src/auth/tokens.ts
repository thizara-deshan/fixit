/** ARCH §6.1: confirmation links live 24 h, reset links 1 h. */
export const AUTH_TOKEN_TTL_MS = {
  confirm_email: 24 * 3_600_000,
  reset_password: 3_600_000,
} as const;
export type EmailTokenType = keyof typeof AUTH_TOKEN_TTL_MS;
