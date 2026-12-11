import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { MissingConfigError } from '@/lib/config/env';

/** Consistent JSON error envelope for every API route. */
export function jsonError(status: number, code: string, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: { code, message, ...extra } }, { status });
}

/**
 * Map thrown errors to responses. Missing keys/DB become a clear 503 so a
 * fresh clone degrades gracefully instead of crashing.
 */
export function errorResponse(err: unknown) {
  if (err instanceof MissingConfigError) {
    return jsonError(503, 'not_configured', 'This feature is not configured on this server.', {
      missing: err.missing,
    });
  }
  if (err instanceof ZodError) {
    return jsonError(400, 'invalid_request', 'Request body failed validation.', { issues: err.issues });
  }
  const pgCode = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
  if (pgCode === '42P01') {
    return jsonError(503, 'database_not_migrated', 'Database schema is missing. Run `npm run db:migrate`.');
  }
  if (['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', '57P03', '3D000', '28P01', '28000'].includes(pgCode)) {
    return jsonError(503, 'database_unavailable', 'The database is not reachable.');
  }
  console.error(err);
  return jsonError(500, 'internal_error', 'Something went wrong.');
}
