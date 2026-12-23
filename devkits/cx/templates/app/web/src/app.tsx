import { AuthGate, AuthProvider, createMemoryAuthClient, deskPathForRole, useAuth } from "@codexsun/ui/web";
import { useEffect } from "react";
import { adminDesk } from "./desks/admin/menu.ts";
import { DeskShell } from "./desks/desk-shell.tsx";
import { saDesk } from "./desks/sa/menu.ts";
import type { DeskConfig } from "./desks/types.ts";
import { userDesk } from "./desks/user/menu.ts";
import { navigate, usePath } from "./navigation.ts";

// Frontend only for now: dev accounts sa@sa.test, admin@admin.test, user@user.test (password "password").
// Replace with a client that calls this app's server once auth is approved.
const authClient = createMemoryAuthClient();

const desks: Record<string, DeskConfig> = { "/sa": saDesk, "/admin": adminDesk, "/": userDesk };

export function App() {
  return (
    <AuthProvider client={authClient}>
      <AuthGate login={{ brandName: "{{APP_NAME}}", forgotHref: "/forgot-password" }}>
        <DeskRouter />
      </AuthGate>
    </AuthProvider>
  );
}

/** Each role has one desk; a path outside it sends the user to their own desk. */
function DeskRouter() {
  const { user } = useAuth();
  const path = usePath();
  const home = deskPathForRole(user?.role);
  const desk = desks[home] ?? userDesk;
  const inDesk = desk.base ? path === desk.base || path.startsWith(`${desk.base}/`) : !/^\/(sa|admin)(\/|$)/.test(path);

  useEffect(() => {
    if (!inDesk) navigate(home, true);
  }, [inDesk, home]);

  return inDesk ? <DeskShell desk={desk} path={path} /> : null;
}
