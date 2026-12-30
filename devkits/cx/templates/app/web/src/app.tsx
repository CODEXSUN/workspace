import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
  Outlet,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import {
  AuthGate,
  AuthProvider,
  createServerAuthClient,
  deskPathForRole,
  GlobalLoader,
  useAuth,
} from "@codexsun/ui/web";
import { lazy, Suspense } from "react";
import { brand } from "./brand.ts";
import { adminDesk } from "./desks/admin/menu.ts";
import { saDesk } from "./desks/sa/menu.ts";
import type { DeskConfig } from "./desks/types.ts";
import { userDesk } from "./desks/user/menu.ts";

const authClient = createServerAuthClient();
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
  },
});

// Public pages and desks stay split; one Suspense boundary owns the only React loader.
const Site = lazy(() => import("./site/site.tsx").then((module) => ({ default: module.Site })));
const DeskShell = lazy(() =>
  import("./desks/desk-shell.tsx").then((module) => ({ default: module.DeskShell })),
);
const PrintRoute = lazy(() => import("./print-route.tsx"));

const desks: Record<string, DeskConfig> = { "/sa": saDesk, "/admin": adminDesk, "/app": userDesk };
const deskPath = /^\/(app|admin|sa)(\/|$)/u;
const deskLoginPath = /^\/(?:app|admin|sa)\/login\/?$/u;
const printPath = /^\/print\/[^/]+\/[^/]+$/u;
const publicPaths = new Set(["/", "/about", "/contact", "/terms", "/privacy"]);
const login = { brandName: brand.name, logoSrc: brand.logoSrc, logoDarkSrc: brand.logoDarkSrc };
const deskOrder = ["/app", "/admin", "/sa"] as const;

const rootRoute = createRootRoute({ component: () => <Outlet /> });
const pageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/$",
  validateSearch: (search: Record<string, unknown>) => search,
  component: AppRoute,
});
const routeTree = rootRoute.addChildren([pageRoute]);
export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider client={authClient}>
        <Suspense fallback={<GlobalLoader />}>
          <RouterProvider router={router} />
        </Suspense>
      </AuthProvider>
    </QueryClientProvider>
  );
}

function AppRoute() {
  const location = useLocation();
  const { status, user } = useAuth();
  const path = location.pathname;

  // Do not mount a public login, a desk shell, or a role-specific page until /me confirms the session.
  if (status === "loading") return <GlobalLoader />;

  if (path === "/login") {
    if (user) {
      const returnTo = safeReturnTo(
        typeof location.search.returnTo === "string" ? location.search.returnTo : "",
        user.role,
      );
      return <Navigate to={(returnTo ?? deskPathForRole(user.role)) as never} replace />;
    }
    return <AuthGate login={login}>{null}</AuthGate>;
  }

  if (deskLoginPath.test(path)) {
    if (user) return <Navigate to={deskPathForRole(user.role) as never} replace />;
    return <AuthGate login={login}>{null}</AuthGate>;
  }

  const target = deskPath.exec(path)?.[1];
  if (target) {
    if (!user) {
      const returnTo = `${location.pathname}${location.searchStr}${location.hash}`;
      return <Navigate to={`/login?returnTo=${encodeURIComponent(returnTo)}` as never} replace />;
    }
    const base = `/${target}`;
    const home = deskPathForRole(user.role);
    if (!canOpenDesk(user.role, base)) return <Navigate to={home as never} replace />;
    return <AuthGate login={login}><DeskShell desk={desks[base] ?? userDesk} path={path} /></AuthGate>;
  }

  if (printPath.test(path)) {
    if (!user) {
      const returnTo = `${location.pathname}${location.searchStr}${location.hash}`;
      return <Navigate to={`/login?returnTo=${encodeURIComponent(returnTo)}` as never} replace />;
    }
    return <PrintRoute path={path} />;
  }

  return <Site path={publicPaths.has(path) ? path : "__not_found__"} />;
}

function canOpenDesk(role: string | undefined, path: string) {
  const target = deskOrder.indexOf(path as (typeof deskOrder)[number]);
  const home = deskOrder.indexOf(deskPathForRole(role));
  return target >= 0 && target <= home;
}

function safeReturnTo(value: string, role: string | undefined) {
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    if (!printPath.test(url.pathname)) {
      const target = deskPath.exec(url.pathname)?.[1];
      if (!target || !canOpenDesk(role, `/${target}`)) return null;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}
