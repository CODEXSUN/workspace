import { Button, contentWidthClass, deskPathForRole, NavTabs, poweredByLabel, useAuth } from "@codexsun/ui/web";
import { Link, useNavigate } from "@tanstack/react-router";
import { LayoutDashboardIcon, LogInIcon, LogOutIcon, ShieldCheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useAppSignOut } from "../auth-navigation.ts";
import { brand } from "../brand.ts";

export const siteLinks = [
  { label: "Home", path: "/" },
  { label: "About", path: "/about" },
  { label: "Contact", path: "/contact" },
] as const;

/** Public header + footer around every public page (no sign-in needed). */
export function SiteLayout({ path, children }: { path: string; children: ReactNode }) {
  const { status, user } = useAuth();
  const navigate = useNavigate();
  const signOut = useAppSignOut();
  const signedIn = status === "signed-in";

  return (
    <div data-cx="site" className="@container flex min-h-svh flex-col bg-background text-foreground">
      <header data-cx="site.header" className="border-b">
        <div className={`${contentWidthClass} flex h-14 items-center justify-between gap-4`}>
          <Link to={"/" as never} className="flex items-center gap-2 font-semibold">
            <img alt={`${brand.name} logo`} className="size-6 dark:hidden" src={brand.logoSrc} />
            <img alt={`${brand.name} logo`} className="hidden size-6 dark:block" src={brand.logoDarkSrc} />
            <span className="hidden sm:inline">{brand.name}</span>
          </Link>
          <div className="flex items-center gap-3">
            <NavTabs
              items={siteLinks.map((item) => ({ label: item.label, href: item.path }))}
              activeHref={path}
              onSelect={(to) => void navigate({ to: to as never })}
            />
            {signedIn ? (
              <>
                <Button asChild size="sm">
                  <Link data-cx="site.dashboard" to={deskPathForRole(user?.role) as never}>
                    <LayoutDashboardIcon className="size-4" /> Dashboard
                  </Link>
                </Button>
                <Button data-cx="site.logout" size="sm" variant="outline" className="cursor-pointer" onClick={() => void signOut()}>
                  <LogOutIcon className="size-4" /> Logout
                </Button>
              </>
            ) : (
              <Button asChild size="sm">
                <Link data-cx="site.login" to={"/login" as never}>
                  <LogInIcon className="size-4" /> Login
                </Link>
              </Button>
            )}
          </div>
        </div>
      </header>
      <main className={`${contentWidthClass} flex-1 py-14`}>{children}</main>
      <footer data-cx="site.footer" className="border-t">
        <div className={`${contentWidthClass} flex h-12 items-center justify-between text-sm text-muted-foreground`}>
          <span className="flex items-center gap-2">
            <ShieldCheckIcon aria-hidden="true" className="size-4" /> {poweredByLabel()}
          </span>
          <span className="flex items-center gap-4">
            <Link data-cx="site.terms-link" to={"/terms" as never} className="hover:text-foreground">Terms</Link>
            <Link data-cx="site.privacy-link" to={"/privacy" as never} className="hover:text-foreground">Privacy</Link>
            <span data-cx="site.version">v{__APP_VERSION__}</span>
          </span>
        </div>
      </footer>
    </div>
  );
}
