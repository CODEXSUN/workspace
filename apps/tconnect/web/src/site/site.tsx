import { AboutPage } from "./about-page.tsx";
import { ContactPage } from "./contact-page.tsx";
import { HomePage } from "./home-page.tsx";
import { PrivacyPage, TermsPage } from "./legal-page.tsx";
import { SiteLayout } from "./site-layout.tsx";

export const sitePaths = ["/", "/about", "/contact", "/terms", "/privacy"];

/** The public site: pages anyone can open without signing in. */
export function Site({ path }: { path: string }) {
  return (
    <SiteLayout path={path}>
      {path === "/" ? (
        <HomePage />
      ) : path === "/about" ? (
        <AboutPage />
      ) : path === "/contact" ? (
        <ContactPage />
      ) : path === "/terms" ? (
        <TermsPage />
      ) : path === "/privacy" ? (
        <PrivacyPage />
      ) : (
        <section data-cx="site.not-found" className="grid gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
          <p className="text-muted-foreground">The page you opened does not exist.</p>
        </section>
      )}
    </SiteLayout>
  );
}
