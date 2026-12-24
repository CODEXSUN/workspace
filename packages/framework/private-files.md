# Private files

Declare matching fields and columns in the shared contract and migration.

```ts
const RequestSchema = defineSchema({
  photo: field.image(),
  samples: field.lines(defineSchema({
    photos: field.images({ max: 4, maxBytes: 10 * 1024 * 1024,
      open: ["test-requests.view", "test-reports.view"] }),
    signed: field.file({ maxBytes: 15 * 1024 * 1024, change: "test-reports.sign" }),
  })),
});
// Parent migration
column.image("photo");
// Line migration, alongside column.parent(...)
column.images("photos");
column.file("signed");
```

Set `FILES_DIR` to a private directory outside the app's web and dist folders. Back up and restore
`FILES_DIR` and the database together. Without it, apps start normally and uploads return a clear error.
Images default to 5 MB, PDFs to 10 MB and image lists to 10 per field. Upload one multipart file to
`POST /api/<module>/files?field=samples.photos`. The response contains `uuid`, `name`, `type` and `size`.
Save the UUID or ordered UUID list with the record. Uploads require create or update rights. A field's
`change` right can restrict changes further. Unattached uploads expire after 24 hours.

Open through `GET /api/<module>/:uuid/files/:file`, or append `/thumb` for a thumbnail. The default
right is `<module>.files`, granted to admin and sa. Set `open` to a right or a list of rights to accept
any one of them. The record must also be readable through the module service. Full opens are logged.
The `GET /api/<module>/:uuid/files` endpoint lists visible linked files with their UUID, field, row,
name, type and size. Each field's open right applies to the list as well.
For a protected print page, use the full URL as the image source with the same session. Wait for every
image's `decode()` promise before calling `window.print()`. Do not put tokens in URLs.

`lockFiles(db, uuids, reason, actor)` preserves issued files even when replaced. The old file remains
available through its original record. `setDeleteDate(db, module, record, date)` schedules unlocked
files for removal. `deleteFilesOf(db, module, record, actor)` removes unlocked files and returns the
identifiers retained by locks. The daily cleanup also removes expired uploads. Soft deletion preserves
attachments for restore. Removal clears the matching record or line value, including on soft-deleted
records. Restoring a version reconnects files that still exist and clears missing references.

Photo uploads accept up to 100 megapixels. Each server decodes at most two photos concurrently.
The daily job also removes abandoned temporary uploads older than 24 hours.
