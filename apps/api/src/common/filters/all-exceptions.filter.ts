import { Catch, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { buildEnvelope } from '../errors/app-error';
import type { AppRequest } from '../http/app-request';
import { mapException } from './map-exception';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('AllExceptionsFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<AppRequest>();
    const res = http.getResponse<Response>();
    const requestId = req.requestId ?? 'unknown';
    const m = mapException(exception);
    const where = `[${requestId}] ${req.method} ${req.originalUrl}`;
    const err = exception instanceof Error ? exception : new Error(String(exception));
    if (m.log === 'contract')
      this.logger.error(
        `CONTRACT VIOLATION in respond(): the response does not match its contract schema. ${where}\n${err.message}`,
        err.stack,
      );
    else if (m.log === 'error') this.logger.error(`${where} → ${String(m.status)} ${err.message}`, err.stack);
    res.status(m.status).json(buildEnvelope(m.code, m.message, requestId, m.extra));
  }
}
