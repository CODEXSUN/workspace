# {{APP_NAME}}

Version: {{VERSION}}

{{DESCRIPTION}}

## Usage

{{USAGE}}

More: [assist/AGENT.md](assist/AGENT.md)

## Print pages

Add a default export to `web/src/modules/<module>/print.page.tsx` accepting
`{ id: string }`. Use `PrintLayout` and one `PrintSheet` per A4 page.
Open `/print/<module>/<id>` to view it after sign-in.
