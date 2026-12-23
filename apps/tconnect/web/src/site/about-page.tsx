import { brand } from "../brand.ts";

/** Public about page. Replace the text with the company's own story. */
export function AboutPage() {
  return (
    <section data-cx="site.about" className="grid max-w-3xl gap-4">
      <h1 className="text-3xl font-semibold tracking-tight">About {brand.name}</h1>
      <p className="text-muted-foreground">
        {brand.name} helps businesses keep their work, people and customers in one simple place.
      </p>
      <p className="text-muted-foreground">
        We build practical tools for everyday work, with care for speed, clarity and the safety of your data.
      </p>
    </section>
  );
}
