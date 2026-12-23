import { PlusIcon } from "lucide-react";
import {
  Button,
  MainLayout,
  type MainLayoutNavigationSection,
  UpsertFormSave,
  useAuth,
  WorkspaceCanvas,
} from "@codexsun/ui/web";
import { resolveGeneratedRoute } from "../generated/routes.tsx";
import { navigate } from "../navigation.ts";
import type { DeskConfig } from "./types.ts";

const OVERVIEW = "Overview";

/** One shell for every desk: locked MainLayout, the desk's own menu, pages inside WorkspaceCanvas. */
export function DeskShell({ desk, path }: { desk: DeskConfig; path: string }) {
  const auth = useAuth();
  const inner = path.slice(desk.base.length) || "/";
  const page = desk.pages.find((item) => inner === item.path || inner.startsWith(`${item.path}/`));
  const route = resolveGeneratedRoute(inner);
  const go = (to: string) => () => navigate(`${desk.base}${to}` || "/");

  const sections = [...new Set(desk.pages.map((item) => item.section))];
  const navigation: MainLayoutNavigationSection[] = sections.map((section) => ({
    label: section,
    icon: desk.pages.find((item) => item.section === section)?.icon,
    items: desk.pages
      .filter((item) => item.section === section && item.label !== "Settings")
      .map((item) => ({ label: item.label, icon: item.icon, active: item === page, onSelect: go(item.path) })),
  }));

  const selected = page?.label ?? OVERVIEW;
  const formMode = route?.kind === "form";
  const breadcrumbs = [
    { label: desk.title, href: desk.base || "/" },
    ...(page ? [{ label: page.label }] : []),
    ...(formMode && route ? [{ label: route.id ? "Edit" : `New ${route.entity.singular}` }] : []),
  ];
  const actions = route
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
      applicationName="{{APP_NAME}}"
      appItems={[]}
      homeHref={desk.base || "/"}
      navigation={navigation}
      selectedPage={selected}
      workspaceTitle={OVERVIEW}
      onOverviewSelect={go("")}
      onSettingsSelect={go("/settings")}
      user={{
        name: auth.user?.name ?? "User",
        email: auth.user?.email ?? "",
        fallback: (auth.user?.name ?? "U").slice(0, 1).toUpperCase(),
      }}
      onLogout={auth.signOut}
      headerBreadcrumbs={breadcrumbs}
      headerActions={actions}
      statusLabel="Powered by Codexsun"
      statusWorkspace={desk.title}
    >
      <WorkspaceCanvas>
        {route ? (
          formMode ? (
            <route.entity.FormPage key={`${route.entity.slug}-${route.id ?? "new"}`} />
          ) : (
            <route.entity.ListPage />
          )
        ) : page ? (
          <PendingPage title={page.label} />
        ) : (
          <OverviewPage desk={desk} />
        )}
      </WorkspaceCanvas>
    </MainLayout>
  );
}

function OverviewPage({ desk }: { desk: DeskConfig }) {
  const { user } = useAuth();
  return (
    <section data-cx="desk.overview" className="grid gap-2">
      <h1 className="text-2xl font-semibold tracking-tight">Welcome, {user?.name ?? "User"}</h1>
      <p className="text-sm text-muted-foreground">
        {desk.title} desk. {desk.pages.length ? "Pick a page from the menu." : "No modules yet."}
      </p>
    </section>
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
