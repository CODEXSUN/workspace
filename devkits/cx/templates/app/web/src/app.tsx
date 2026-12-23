import { AuthGate, AuthProvider, createMemoryAuthClient, deskPathForRole, GlobalLoader, useAuth } from "@codexsun/ui/web";
import { lazy, Suspense, useEffect } from "react";
import { brand } from "./brand.ts";
import { adminDesk } from "./desks/admin/menu.ts";
import { saDesk } from "./desks/sa/menu.ts";
import type { DeskConfig } from "./desks/types.ts";
import { userDesk } from "./desks/user/menu.ts";
import { navigate, usePath } from "./navigation.ts";

// Frontend only for now: dev accounts sa@sa.test, admin@admin.test, user@user.test (password "password").
// Replace with a client that calls this app's server once auth is approved.
const authClient = createMemoryAuthClient();

// Split by area: a visitor downloads only the public site; desks load when someone opens them.
const Site = lazy(() => import("./site/site.tsx").then((module) => ({ default: module.Site })));
const DeskShell = lazy(() => import("./desks/desk-shell.tsx").then((module) => ({ default: module.DeskShell })));

const desks: Record<string, DeskConfig> = { "/sa": saDesk, "/admin": adminDesk, "/app": userDesk };
const deskPath = /^\/(app|admin|sa)(\/|$)/;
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
  useEffect(() => navigate(deskPathForRole(user?.role), true), [user?.role]);
  return null;
}

/** Each role has one desk; a desk path outside it sends the user to their own desk. */
function DeskRouter({ path }: { path: string }) {
  const { user } = useAuth();
  const home = deskPathForRole(user?.role);
  const desk = desks[home] ?? userDesk;
  const inDesk = path === desk.base || path.startsWith(`${desk.base}/`);

  useEffect(() => {
    if (!inDesk) navigate(home, true);
  }, [inDesk, home]);

  return inDesk ? <DeskShell desk={desk} path={path} /> : null;
}
