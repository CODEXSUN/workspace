import { AuthGate, GlobalLoader, PrintLayout, PrintSheet, useAuth } from "@codexsun/ui/web";
import { type ComponentType, lazy, useEffect, useMemo } from "react";
import { navigate } from "./navigation.ts";

// A module may export a default component from its print.page.tsx file.
const pages = import.meta.glob<{ default: ComponentType<{ id: string }> }>("./modules/*/print.page.tsx");

export default function PrintRoute({ path }: { path: string }) {
  const { status } = useAuth();
  const [, , module, id] = path.split("/");
  const load = pages[`./modules/${module}/print.page.tsx`];
  const Page = useMemo(() => load ? lazy(load) : undefined, [load]);

  useEffect(() => {
    if (status === "signed-out") navigate(`/login?returnTo=${encodeURIComponent(path)}`, true);
  }, [status, path]);

  if (status !== "signed-in") return <GlobalLoader />;
  return (
    <AuthGate>
      {Page && id ? <Page id={id} /> : (
        <PrintLayout title="Print"><PrintSheet>Nothing to print</PrintSheet></PrintLayout>
      )}
    </AuthGate>
  );
}
