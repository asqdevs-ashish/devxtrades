import { NextResponse } from "next/server";

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}

export function ok<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(data as object, {
    ...init,
    headers: { "Cache-Control": "no-store", ...(init?.headers ?? {}) },
  });
}

export function fail(status: number, code: string, message: string, details?: unknown): NextResponse {
  return NextResponse.json({ error: { code, message, details } }, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * JSON 500 for an unexpected error inside a route: logged on the server with its stack, returned with code INTERNAL
 * and the route name so the browser can tell "the server answered with an error" apart from "the server is unreachable".
 */
export function internalError(route: string, err: unknown): NextResponse {
  console.error(`[devxtrades] ${route} failed:`, err);
  const message = err instanceof Error ? err.message : String(err);
  return fail(500, "INTERNAL", `DEVXTRADES server error in ${route}: ${message}`);
}

export function parseNumber(value: string | null, fallback: number): number {
  if (value === null) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}