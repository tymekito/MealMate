import { defineMiddleware } from "astro:middleware";
import { createClient } from "@/lib/supabase";
import { createRequestContext, runWithRequestContext, setRequestUserId } from "@/lib/request-context";

const PROTECTED_ROUTES = ["/dashboard", "/chat", "/settings", "/recipes", "/plan", "/shopping"];

export const onRequest = defineMiddleware((context, next) =>
  // The whole request (auth, redirects, page render, route handler) runs inside the request context.
  runWithRequestContext(createRequestContext(context.request, context.routePattern, context.url.pathname), async () => {
    const supabase = createClient(context.request.headers, context.cookies);

    if (supabase) {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      context.locals.user = user ?? null;
    } else {
      context.locals.user = null;
    }

    if (context.locals.user) {
      setRequestUserId(context.locals.user.id);
    }

    if (PROTECTED_ROUTES.some((route) => context.url.pathname.startsWith(route))) {
      if (!context.locals.user) {
        return context.redirect("/auth/signin");
      }
    }

    return next();
  }),
);
