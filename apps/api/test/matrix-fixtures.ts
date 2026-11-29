import type { EndpointId } from '@fixit/contracts';
import type { MatrixWorld } from './world';

export interface MatrixCall {
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
}
export type MatrixFixture = (world: MatrixWorld) => MatrixCall;

/**
 * One row per ENDPOINTS id that has a Nest route: a VALID call for the owning persona (ARCH §9.3).
 * Each backend milestone adds its rows together with its routes; the matrix test fails otherwise (D-2).
 */
export const matrixFixtures: Partial<Record<EndpointId, MatrixFixture>> = {
  health: () => ({}),
};
