import { PlusIcon } from "lucide-react";
import {
  AppSettingsPage,
  Button,
  MainLayout,
  OverviewTop,
  ProfilePage,
  ProfileSaveButton,
  type MainLayoutNavigationSection,
  poweredByLabel,
  UpsertFormSave,
  useAuth,
  WorkspaceCanvas,
} from "@codexsun/ui/web";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useAppSignOut } from "../auth-navigation.ts";
import { brand } from "../brand.ts";
import quotes from "../data/quotes.json";
import { resolveGeneratedRoute } from "../generated/routes.tsx";
import type { DeskConfig } from "./types.ts";

const OVERVIEW = "Overview";

/** One shell for every desk: locked MainLayout, the desk's own menu, pages inside WorkspaceCanvas. */
export function DeskShell({ desk, path }: { desk: DeskConfig; path: string }) {
  const auth = useAuth();
  const navigate = useNavigate();
  const signOut = useAppSignOut();
  const inner = path.slice(desk.base.length) || "/";
  const page = desk.pages.find((item) => inner === item.path || inner.startsWith(`${item.path}/`));
  // Every desk has Settings (theme, palette, density) from the footer button, even if its menu does not list it.
  const settings = inner === "/settings";
  const profile = inner === "/profile";
  const route = resolveGeneratedRoute(inner, desk.key);
  const go = (to: string) => () => void navigate({ to: (`${desk.base}${to}` || "/") as never });

  const sections = [...new Set(desk.pages.map((item) => item.section))];
  const navigation: MainLayoutNavigationSection[] = sections.map((section) => ({
    label: section,
    icon: desk.pages.find((item) => item.section === section)?.icon,
    items: desk.pages
      .filter((item) => item.section === section)
      .map((item) => ({ label: item.label, icon: item.icon, active: item === page, href: `${desk.base}${item.path}` })),
  }));

  const selected = profile ? "Profile" : settings ? "Settings" : (page?.label ?? OVERVIEW);
  const formMode = route?.kind === "form";
  const breadcrumbs = [
    { label: desk.title, href: desk.base || "/" },
    ...(profile ? [{ label: "Profile" }] : settings ? [{ label: "Settings" }] : page ? [{ label: page.label }] : []),
    ...(formMode && route ? [{ label: route.id ? "Edit" : `New ${route.entity.singular}` }] : []),
  ];
  const actions = profile ? (
    <ProfileSaveButton saving={auth.busy} />
  ) : route
    ? formMode
      ? <UpsertFormSave formId={`${route.entity.slug}-form`} />
      : (
          <Button size="sm" className="h-7 gap-1.5 px-2.5 text-xs" onClick={go(`/${route.entity.slug}/new`)}>
            <PlusIcon className="size-3.5" /> New {route.entity.singular}
          </Button>
        )
    : null;

  return (
    <MainLayout
      applicationName={desk.key === "user" ? `${desk.title} · User desk` : desk.title}
      companyBrand={{ name: brand.name, logoSrc: brand.logoSrc, logoDarkSrc: brand.logoDarkSrc }}
      appItems={[]}
      homeHref={desk.base || "/"}
      navigation={navigation}
      selectedPage={selected}
      workspaceTitle={OVERVIEW}
      onOverviewSelect={go("")}
      onSettingsSelect={go("/settings")}
      onProfile={go("/profile")}
      user={{
        name: auth.user?.name ?? "User",
        email: auth.user?.email ?? "",
        fallback: (auth.user?.name ?? "U").slice(0, 1).toUpperCase(),
      }}
      onLogout={signOut}
      headerBreadcrumbs={breadcrumbs}
      headerActions={actions}
      statusLabel={poweredByLabel()}
      statusWorkspace={desk.title}
      versionLabel={`v${__APP_VERSION__}`}
    >
      <WorkspaceCanvas>
        {profile && auth.user ? (
          <ProfilePage user={auth.user} onSave={auth.updateProfile} saving={auth.busy} />
        ) : settings ? (
          <AppSettingsPage />
        ) : route ? (
          formMode ? (
            <route.entity.FormPage key={`${route.entity.slug}-${route.id ?? "new"}`} />
          ) : (
            <route.entity.ListPage />
          )
        ) : page ? (
          <PendingPage title={page.label} />
        ) : (
          <OverviewPage />
        )}
      </WorkspaceCanvas>
    </MainLayout>
  );
}

/** Overview: greeting by time of day + a random quote of the day from data/quotes.json (new one on each load). */
function OverviewPage() {
  const { user } = useAuth();
  const [quote] = useState(() => quotes.quotes[Math.floor(Math.random() * quotes.quotes.length)] ?? "");
  return (
    <OverviewTop
      name={user?.name ?? "User"}
      subtitle={quote}
      counters={[
        { id: "waiting", label: "Waiting", value: null, tone: "waiting" },
        { id: "stuck", label: "Stuck", value: null, tone: "stuck" },
        { id: "working", label: "Working now", value: null, tone: "working" },
        { id: "done", label: "Done today", value: null, tone: "done" },
      ]}
    />
  );
}

/** A menu page whose module is not built yet (each module is built only after approval). */
function PendingPage({ title }: { title: string }) {
  return (
    <section data-cx="desk.pending" className="grid gap-2">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="text-sm text-muted-foreground">This module is not built yet.</p>
    </section>
  );
}
