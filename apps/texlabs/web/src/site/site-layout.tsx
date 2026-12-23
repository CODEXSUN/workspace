import { Button, contentWidthClass, deskPathForRole, NavTabs, poweredByLabel, useAuth } from "@codexsun/ui/web";
import { LayoutDashboardIcon, LogInIcon, LogOutIcon } from "lucide-react";
import { ShieldCheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import { brand } from "../brand.ts";
import { navigate } from "../navigation.ts";

export const siteLinks = [
  { label: "Home", path: "/" },
  { label: "About", path: "/about" },
  { label: "Contact", path: "/contact" },
] as const;

/** Public header + footer around every public page (no sign-in needed). */
export function SiteLayout({ path, children }: { path: string; children: ReactNode }) {
  const { status, user, signOut } = useAuth();
  const signedIn = status === "signed-in";
  const link = (to: string) => (event: React.MouseEvent) => {
    event.preventDefault();
    navigate(to);
  };

  return (
    <div data-cx="site" className="@container flex min-h-svh flex-col bg-background text-foreground">
      <header data-cx="site.header" className="border-b">
        <div className={`${contentWidthClass} flex h-14 items-center justify-between gap-4`}>
          <a href="/" onClick={link("/")} className="flex items-center gap-2 font-semibold">
            <img alt={`${brand.name} logo`} className="size-6 dark:hidden" src={brand.logoSrc} />
            <img alt={`${brand.name} logo`} className="hidden size-6 dark:block" src={brand.logoDarkSrc} />
            <span className="hidden sm:inline">{brand.name}</span>
          </a>
          <div className="flex items-center gap-3">
            <NavTabs
              items={siteLinks.map((item) => ({ label: item.label, href: item.path }))}
              activeHref={path}
              onSelect={navigate}
            />
            {signedIn ? (
              <>
                <Button asChild size="sm">
                  <a data-cx="site.dashboard" href={deskPathForRole(user?.role)} onClick={link(deskPathForRole(user?.role))}>
                    <LayoutDashboardIcon className="size-4" /> Dashboard
                  </a>
                </Button>
                <Button data-cx="site.logout" size="sm" variant="outline" className="cursor-pointer" onClick={() => void signOut()}>
                  <LogOutIcon className="size-4" /> Logout
                </Button>
              </>
            ) : (
              <Button asChild size="sm">
                <a data-cx="site.login" href="/login" onClick={link("/login")}>
                  <LogInIcon className="size-4" /> Login
                </a>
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
            <a data-cx="site.terms-link" href="/terms" onClick={link("/terms")} className="hover:text-foreground">
              Terms
            </a>
            <a data-cx="site.privacy-link" href="/privacy" onClick={link("/privacy")} className="hover:text-foreground">
              Privacy
            </a>
            <span data-cx="site.version">v{__APP_VERSION__}</span>
          </span>
        </div>
      </footer>
    </div>
  );
}
