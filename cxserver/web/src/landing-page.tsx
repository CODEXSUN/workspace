import {
  Activity,
  Badge,
  Boxes,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Code2,
  contentWidthClass,
  Database,
  Layers3,
  poweredByLabel,
  ShieldCheck,
} from "@codexsun/ui/web";
import { useEffect, useState } from "react";
import { brand } from "./brand.ts";

type Health = {
  status: "ok" | "degraded";
  version: string;
  database: "ok" | "down";
  uptime: number;
};

const features = [
  {
    icon: Boxes,
    title: "Standalone apps",
    text: "Billing, CRM, ecommerce and more. Each app runs alone and talks to others over OpenAPI.",
  },
  {
    icon: Layers3,
    title: "One shared UI",
    text: "Locked shell, list page and form. Change it once in packages/ui and every app follows.",
  },
  {
    icon: Database,
    title: "One server base",
    text: "Fastify, MariaDB and migrations from @codexsun/framework, the same in every app.",
  },
  {
    icon: Code2,
    title: "OpenAPI first",
    text: "Every route is documented at /openapi.json with live docs at /docs.",
  },
];

function useHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    const load = () =>
      fetch("/api/health")
        .then((response) => response.json() as Promise<Health>)
        .then((next) => {
          if (!active) return;
          setHealth(next);
          setFailed(false);
        })
        .catch(() => active && setFailed(true));
    void load();
    const timer = setInterval(load, 10_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return { health, failed };
}

function StatusRow({ label, ok, value }: { label: string; ok: boolean | null; value: string }) {
  const dot = ok === null ? "bg-muted-foreground/40" : ok ? "bg-emerald-500" : "bg-destructive";
  return (
    <div className="flex items-center justify-between gap-4 py-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2 font-medium">
        <span aria-hidden="true" className={`size-2 rounded-full ${dot}`} />
        {value}
      </span>
    </div>
  );
}

export function LandingPage() {
  const { health, failed } = useHealth();
  const serverOk = failed ? false : health ? health.status === "ok" : null;
  const dbOk = failed ? false : health ? health.database === "ok" : null;

  return (
    <div
      data-cx="landing-page"
      className="@container flex min-h-svh flex-col bg-background text-foreground"
    >
      <header className="border-b">
        <div className={`${contentWidthClass} flex h-14 items-center justify-between`}>
          <a href="/" className="flex items-center gap-2 font-semibold">
            <img alt={`${brand.name} logo`} className="size-6 dark:hidden" src={brand.logoSrc} />
            <img
              alt={`${brand.name} logo`}
              className="hidden size-6 dark:block"
              src={brand.logoDarkSrc}
            />
            {brand.name}
          </a>
          <nav className="flex items-center gap-1">
            <Button asChild variant="ghost" size="sm">
              <a href="/docs">API docs</a>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <a href="/api/health">Health</a>
            </Button>
          </nav>
        </div>
      </header>

      <main className={`${contentWidthClass} grid flex-1 gap-12 py-16`}>
        <section className="grid items-center gap-10 lg:grid-cols-[1fr_22rem]">
          <div className="grid gap-5">
            <Badge variant="outline" className="w-fit">
              cxserver {health?.version ?? "…"}
            </Badge>
            <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
              One platform. Every business app.
            </h1>
            <p className="max-w-xl text-lg text-muted-foreground">
              The base server for every codexsun app: one API, one database layer and one UI,
              running on a single port.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button asChild>
                <a href="/docs">Open API docs</a>
              </Button>
              <Button asChild variant="outline">
                <a href="/openapi.json">openapi.json</a>
              </Button>
            </div>
          </div>
          <Card data-cx="landing-page.status">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="size-4" /> Live status
              </CardTitle>
              <CardDescription>Checked every 10 seconds</CardDescription>
            </CardHeader>
            <CardContent className="divide-y">
              <StatusRow
                label="Server"
                ok={serverOk}
                value={failed ? "unreachable" : (health?.status ?? "checking")}
              />
              <StatusRow
                label="Database"
                ok={dbOk}
                value={failed ? "unknown" : (health?.database ?? "checking")}
              />
              <StatusRow label="Uptime" ok={null} value={health ? `${health.uptime}s` : "…"} />
            </CardContent>
          </Card>
        </section>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {features.map((feature) => (
            <Card key={feature.title}>
              <CardHeader>
                <feature.icon className="size-5 text-muted-foreground" />
                <CardTitle className="text-base">{feature.title}</CardTitle>
                <CardDescription>{feature.text}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </section>
      </main>

      <footer className="border-t">
        <div
          className={`${contentWidthClass} flex h-12 items-center justify-between text-sm text-muted-foreground`}
        >
          <span className="flex items-center gap-2">
            <ShieldCheck className="size-4" /> {poweredByLabel()}
          </span>
          <span>v{health?.version ?? "1.0.1"}</span>
        </div>
      </footer>
    </div>
  );
}
