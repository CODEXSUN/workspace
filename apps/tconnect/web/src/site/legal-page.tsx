import { brand } from "../brand.ts";

type Section = { title: string; text: string };

/** Shared look for Terms and Privacy. The text is a plain starting point: each app replaces it with its own reviewed wording. */
function LegalPage({ cx, title, sections }: { cx: string; title: string; sections: Section[] }) {
  return (
    <article data-cx={cx} className="mx-auto grid max-w-3xl gap-6">
      <header className="grid gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">
          {brand.name} · Last updated {new Date().getFullYear()}
        </p>
      </header>
      {sections.map((section) => (
        <section key={section.title} className="grid gap-2">
          <h2 className="text-lg font-medium">{section.title}</h2>
          <p className="text-muted-foreground">{section.text}</p>
        </section>
      ))}
    </article>
  );
}

export function TermsPage() {
  return (
    <LegalPage
      cx="site.terms"
      title="Terms of Use"
      sections={[
        { title: "Using this service", text: `By using ${brand.name} you agree to use it lawfully and only for your own business.` },
        { title: "Your account", text: "Keep your login details private. You are responsible for activity under your account." },
        { title: "Your data", text: "You own the data you enter. We keep it safe and use it only to provide the service." },
        { title: "Changes", text: "We may update these terms. The latest version is always on this page." },
        { title: "Contact", text: "Questions about these terms? Reach us through the Contact page." },
      ]}
    />
  );
}

export function PrivacyPage() {
  return (
    <LegalPage
      cx="site.privacy"
      title="Privacy Policy"
      sections={[
        { title: "What we collect", text: "Only what the service needs: your name, email and the business records you enter." },
        { title: "How we use it", text: `To run ${brand.name}, keep your account secure and reply when you contact us.` },
        { title: "Sharing", text: "We do not sell your data. We share it only when the law requires it." },
        { title: "Your choices", text: "You can ask to see, correct or delete your data at any time." },
        { title: "Contact", text: "Privacy questions? Reach us through the Contact page." },
      ]}
    />
  );
}
