import { NextRequest, NextResponse } from "next/server";
import { getAllowedOrigins } from "./env";

const ALLOW_METHODS = "GET, POST, PATCH, PUT, DELETE, OPTIONS";
const ALLOW_HEADERS =
  "Content-Type, Authorization, X-Requested-With, Accept, Origin, Idempotency-Key";

export function resolveAllowedOrigin(request: Request | NextRequest): string | null {
  const originHeader = request.headers.get("origin");
  if (!originHeader) {
    return null;
  }

  const normalizedOrigin = originHeader.trim().replace(/\/+$/, "");
  const allowedOrigins = getAllowedOrigins();

  if (allowedOrigins.includes("*")) {
    return normalizedOrigin;
  }

  if (allowedOrigins.includes(normalizedOrigin)) {
    return normalizedOrigin;
  }

  return null;
}

export function applyCorsHeaders(
  headers: Headers,
  request: Request | NextRequest,
): Headers {
  const allowedOrigin = resolveAllowedOrigin(request);
  const existingVary = headers.get("Vary");
  if (!existingVary) {
    headers.set("Vary", "Origin");
  } else if (!existingVary.toLowerCase().includes("origin")) {
    headers.set("Vary", `${existingVary}, Origin`);
  }

  if (allowedOrigin) {
    headers.set("Access-Control-Allow-Origin", allowedOrigin);
    headers.set("Access-Control-Allow-Methods", ALLOW_METHODS);
    headers.set("Access-Control-Allow-Headers", ALLOW_HEADERS);
    headers.set("Access-Control-Max-Age", "86400");
  }

  return headers;
}

export function handleCorsPreflight(request: Request | NextRequest): NextResponse {
  const headers = applyCorsHeaders(new Headers(), request);
  return new NextResponse(null, {
    status: 204,
    headers,
  });
}

export function jsonWithCors<T>(
  request: Request | NextRequest,
  body: T,
  init?: ResponseInit,
): NextResponse<T> {
  const response = NextResponse.json(body, init);
  applyCorsHeaders(response.headers, request);
  return response;
}
