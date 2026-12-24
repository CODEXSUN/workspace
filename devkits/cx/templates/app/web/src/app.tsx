import { AuthGate, AuthProvider, createServerAuthClient, deskPathForRole, GlobalLoader, useAuth } from "@codexsun/ui/web";
import { lazy, Suspense, useEffect } from "react";
import { brand } from "./brand.ts";
import { adminDesk } from "./desks/admin/menu.ts";
import { saDesk } from "./desks/sa/menu.ts";
import type { DeskConfig } from "./desks/types.ts";
import { userDesk } from "./desks/user/menu.ts";
import { navigate, usePath } from "./navigation.ts";

// Real sign-in against this app's server (@codexsun/platform). Session = httpOnly cookie.
// Dev desk logins come from .env (SA_/ADMIN_/USER_EMAIL and _PASSWORD).
const authClient = createServerAuthClient();

// Split by area: a visitor downloads only the public site; desks load when someone opens them.
const Site = lazy(() => import("./site/site.tsx").then((module) => ({ default: module.Site })));
const DeskShell = lazy(() => import("./desks/desk-shell.tsx").then((module) => ({ default: module.DeskShell })));
const PrintRoute = lazy(() => import("./print-route.tsx"));

const desks: Record<string, DeskConfig> = { "/sa": saDesk, "/admin": adminDesk, "/app": userDesk };
const deskPath = /^\/(app|admin|sa)(\/|$)/;
const printPath = /^\/print\/[^/]+\/[^/]+$/;
const login = {
  brandName: brand.name,
  logoSrc: brand.logoSrc,
  logoDarkSrc: brand.logoDarkSrc,
  forgotHref: "/forgot-password",
};

/** Routes: public site (/, /about, /contact), /login, and the desks (/app, /admin, /sa) behind sign-in. */
export function App() {
  const path = usePath();
  return (
    <AuthProvider client={authClient}>
      <Suspense fallback={<GlobalLoader />}>
      {path === "/login" ? (
        <AuthGate login={login}>
          <GoToDesk />
        </AuthGate>
      ) : printPath.test(path) ? (
        <PrintRoute path={path} />
      ) : deskPath.test(path) ? (
        <AuthGate login={login}>
          <DeskRouter path={path} />
        </AuthGate>
      ) : (
        <Site path={path} />
      )}
      </Suspense>
    </AuthProvider>
  );
}

/** Signed in on /login: go to the user's desk. */
function GoToDesk() {
  const { user } = useAuth();
  useEffect(() => {
    const returnTo = new URLSearchParams(window.location.search).get("returnTo");
    navigate(returnTo && printPath.test(returnTo) ? returnTo : deskPathForRole(user?.role), true);
  }, [user?.role]);
  return null;
}

/** Roles can open their own desk and desks below it. */
function DeskRouter({ path }: { path: string }) {
  const { user } = useAuth();
  const home = deskPathForRole(user?.role);
  const requested = deskPath.exec(path)?.[1];
  const requestedBase = requested ? `/${requested}` : "";
  const levels = ["/app", "/admin", "/sa"];
  const inDesk = levels.indexOf(requestedBase) >= 0 && levels.indexOf(requestedBase) <= levels.indexOf(home);
  const desk = desks[requestedBase] ?? userDesk;

  useEffect(() => {
    if (!inDesk) navigate(home, true);
  }, [inDesk, home]);

  return inDesk ? <DeskShell desk={desk} path={path} /> : null;
}
