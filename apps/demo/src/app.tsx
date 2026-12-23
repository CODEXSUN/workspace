import { BoxesIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import {
  AuthGate,
  AuthProvider,
  Button,
  createMemoryAuthClient,
  MainLayout,
  type MainLayoutNavigationSection,
  UpsertFormSave,
  useAuth,
} from "@codexsun/ui/web";
import { generatedEntities, resolveGeneratedRoute } from "./generated/routes.tsx";

// Dev only: replace with a client that calls this app's server (session in an httpOnly cookie).
const authClient = createMemoryAuthClient();

export function App() {
  return (
    <AuthProvider client={authClient}>
      <AuthGate login={{ brandName: "Demo", forgotHref: "/forgot-password" }}>
        <Shell />
      </AuthGate>
    </AuthProvider>
  );
}

function Shell() {
  const auth = useAuth();
  const [path, setPath] = useState(window.location.pathname);
  const route = resolveGeneratedRoute(path);
  const entity = route?.entity ?? generatedEntities[0];
  const pageKind = route?.kind ?? "list";
  const selected = entity ? (pageKind === "list" ? entity.label : `${entity.singular} form`) : "Overview";
  const navigation: MainLayoutNavigationSection[] = [
    {
      label: "Records",
      icon: BoxesIcon,
      items: generatedEntities.map((item) => ({
        label: item.label,
        href: `/${item.slug}`,
        active: item.slug === entity?.slug,
        icon: BoxesIcon,
      })),
    },
  ];
  const navigate = (nextPath: string) => {
    window.history.pushState({}, "", nextPath);
    setPath(nextPath);
  };
  useEffect(() => {
    const onPopState = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  return (
    <MainLayout
      applicationName="Demo"
      appItems={[]}
      homeHref={entity ? `/${entity.slug}` : "/"}
      navigation={navigation}
      selectedPage={selected}
      initialSelection={selected}
      workspaceTitle="Overview"
      showOverview={false}
      user={{
        name: auth.user?.name ?? "User",
        email: auth.user?.email ?? "",
        fallback: (auth.user?.name ?? "U").slice(0, 1).toUpperCase(),
      }}
      onLogout={auth.signOut}
      headerBreadcrumbs={entity ? [{ label: entity.label, href: `/${entity.slug}` }, ...(pageKind === "form" ? [{ label: route?.id ? "Edit" : `New ${entity.singular}` }] : [])] : []}
      headerActions={entity ? pageKind === "list" ? (
        <Button size="sm" onClick={() => navigate(`/${entity.slug}/new`)}>
          <PlusIcon /> New {entity.singular}
        </Button>
      ) : <UpsertFormSave formId={`${entity.slug}-form`} /> : null}
    >
      {entity ? (
        pageKind === "list" ? <entity.ListPage /> : <entity.FormPage key={`${entity.slug}-${route?.id ?? "new"}`} />
      ) : (
        <main className="p-8 text-sm text-muted-foreground">Generate a page with `pnpm cx make page`.</main>
      )}
    </MainLayout>
  );
}
