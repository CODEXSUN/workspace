# @codexsun/cx

Deterministic app and page scaffolder for Codexsun workspaces.

Run `pnpm cx list`, `pnpm cx make app <name>`, or `pnpm cx make page <app> <entity> --fields "name:text"`. Add `--dry-run` to preview outputs and `--force` to replace changed generated files.

For modules and line modules, `--fields` supports `image`, `images(max=10)`, `file` and
`decimal(10,7)`. File fields are optional and reject `?` and `!`. Decimal fields accept `?`.

More: [assist/AGENT.md](assist/AGENT.md)

## Parent forms

Module fields support `yesno` (or `bool`), `ticks(module)`, and `lines(module,min=N,max=N)`.
Ticks store selected codes as child rows and show the referenced module's names and groups.
Lines are ordered child modules. The minimum defaults to 0 and the maximum is optional.

For an app with a `lab-tests` module, a request with samples and tests can be generated with

```sh
pnpm cx make module <app> demo-request --fields "urgent:yesno,samples:lines(demo-sample,min=1)"
pnpm cx make module <app> demo-sample --line-of demo-request --fields "letter:text,tests:ticks(lab-tests)"
pnpm cx check <app>
```

Line modules appear under their parent and have no separate menu, routes or permissions.

Add `--tabs "Request:client,received_on;Buyer:buyer_name;Samples:samples" --columns 2`
to a module command to group its form fields. Unassigned fields appear in General.
Use the form's tabs option instead of wrapping UpsertForm in a tab component.
