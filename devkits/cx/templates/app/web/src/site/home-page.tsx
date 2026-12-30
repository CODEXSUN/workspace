import { Badge, Button, Card, CardDescription, CardHeader, CardTitle, deskPathForRole, useAuth } from "@codexsun/ui/web";
import { Link } from "@tanstack/react-router";
import { BarChart3Icon, LayoutDashboardIcon, LogInIcon, ShieldCheckIcon, ZapIcon } from "lucide-react";
import { brand } from "../brand.ts";

const features = [
  { icon: ZapIcon, title: "Fast to use", text: "Clean screens built for daily work, on any device." },
  { icon: ShieldCheckIcon, title: "Your data, safe", text: "Each company's data stays separate and private." },
  { icon: BarChart3Icon, title: "Clear reports", text: "See what matters at a glance and act on it." },
];

/** Public home page. Replace the text with the app's own story (needs approval per app). */
export function HomePage() {
  const { status, user } = useAuth();
  return (
    <div data-cx="site.home" className="grid gap-14">
      <section className="grid gap-5">
        <Badge variant="outline" className="w-fit">
          {brand.name}
        </Badge>
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
          Run your business with {brand.name}.
        </h1>
        <p className="max-w-2xl text-lg text-muted-foreground">
          One place for your team, your customers and your daily work.
        </p>
        <div className="flex flex-wrap gap-3">
          {status === "signed-in" ? (
            <Button asChild><Link to={deskPathForRole(user?.role) as never}><LayoutDashboardIcon className="size-4" /> Dashboard</Link></Button>
          ) : (
            <Button asChild><Link to={"/login" as never}><LogInIcon className="size-4" /> Login</Link></Button>
          )}
          <Button asChild variant="outline"><Link to={"/contact" as never}>Contact us</Link></Button>
        </div>
      </section>
      <section className="grid gap-4 sm:grid-cols-3">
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
    </div>
  );
}
