import { Button, Card, CardContent, Input, Label, Textarea } from "@codexsun/ui/web";
import { MailIcon, MapPinIcon, PhoneIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { brand } from "../brand.ts";

/** Public contact page. Frontend only for now: the form does not send anything yet. */
export function ContactPage() {
  const [sent, setSent] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSent(true);
  };

  return (
    <div data-cx="site.contact" className="mx-auto grid w-full max-w-xl gap-8">
      <section className="grid justify-items-center gap-4 text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Contact {brand.name}</h1>
        <p className="text-muted-foreground">Send us a message and we will get back to you.</p>
        <ul className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
          <li className="flex items-center gap-2">
            <MapPinIcon className="size-4" /> Address will be added here
          </li>
          <li className="flex items-center gap-2">
            <PhoneIcon className="size-4" /> Phone will be added here
          </li>
          <li className="flex items-center gap-2">
            <MailIcon className="size-4" /> Email will be added here
          </li>
        </ul>
      </section>
      <Card>
        <CardContent className="pt-6">
          {sent ? (
            <p data-cx="site.contact.sent" role="status" className="text-sm">
              Thank you. Your message is noted.
            </p>
          ) : (
            <form className="grid gap-4" onSubmit={submit}>
              <div className="grid gap-2">
                <Label htmlFor="contact-name">Name</Label>
                <Input id="contact-name" required autoComplete="name" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="contact-email">Email</Label>
                <Input id="contact-email" type="email" required autoComplete="email" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="contact-message">Message</Label>
                <Textarea id="contact-message" required rows={4} />
              </div>
              <Button type="submit" className="w-full cursor-pointer">
                Send message
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
