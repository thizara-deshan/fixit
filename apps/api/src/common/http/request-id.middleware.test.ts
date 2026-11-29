import type { NextFunction, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { AppRequest } from './app-request';
import { requestIdMiddleware } from './request-id.middleware';

function run(header: string | undefined): { req: AppRequest; setHeader: ReturnType<typeof vi.fn> } {
  const req = { headers: header === undefined ? {} : { 'x-request-id': header } } as unknown as AppRequest;
  const setHeader = vi.fn();
  const next = vi.fn() as unknown as NextFunction;
  requestIdMiddleware(req, { setHeader } as unknown as Response, next);
  expect(next).toHaveBeenCalledOnce();
  return { req, setHeader };
}

describe('requestIdMiddleware', () => {
  it('generates a UUID when none is sent', () => {
    const { req, setHeader } = run(undefined);
    expect(req.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(setHeader).toHaveBeenCalledWith('x-request-id', req.requestId);
  });
  it('reuses a valid incoming id', () => {
    expect(run('proxy-abc.123').req.requestId).toBe('proxy-abc.123');
  });
  it('replaces an invalid incoming id', () => {
    expect(run('bad id <script>').req.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
