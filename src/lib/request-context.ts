// Per-request context kept in AsyncLocalStorage so layers without access to `locals` (repositories, services)
// can attach it to their logs. Pure module: no `astro:*` imports, so it is importable from Vitest.
import { AsyncLocalStorage } from "node:async_hooks";

export interface RequestContext {
  requestId: string;
  method: string;
  route: string;
  userId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Runs `fn` (and everything it awaits) with `ctx` as the current request context. */
export function runWithRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

/** The context of the request being handled, or `undefined` outside a request (tests, scripts). */
export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/** Records the signed-in user on the current context; a no-op outside a request. */
export function setRequestUserId(id: string): void {
  const ctx = storage.getStore();
  if (ctx) {
    ctx.userId = id;
  }
}

/** Builds a context from the `cf-ray` header (UUID fallback) and the route pattern (pathname fallback). */
export function createRequestContext(request: Request, routePattern: string, pathname: string): RequestContext {
  const cfRay = request.headers.get("cf-ray");
  return {
    requestId: cfRay !== null && cfRay !== "" ? cfRay : crypto.randomUUID(),
    method: request.method,
    route: routePattern === "" ? pathname : routePattern,
  };
}
