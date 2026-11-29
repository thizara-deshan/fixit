import { hash, verify } from '@node-rs/argon2';

// @node-rs/argon2 defaults to argon2id; the cost parameters are ARCH §6.1.
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (plain: string): Promise<string> => hash(plain, OPTIONS);
export const verifyPassword = (hashed: string, plain: string): Promise<boolean> => verify(hashed, plain);
