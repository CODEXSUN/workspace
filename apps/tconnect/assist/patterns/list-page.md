# ListPage (UI-301)

Use the shared searchable, filterable list for app records. Keep fetching, permissions, and navigation in the app.

```tsx
import { ListPage, type EntityListColumn } from "@codexsun/ui/web";

type User = { uuid: string; name: string; status: string };

const columns: EntityListColumn<User>[] = [
  { id: "name", header: "Name", cell: (user) => user.name },
  { id: "status", header: "Status", cell: (user) => user.status },
];

<ListPage
  data={users}
  columns={columns}
  getRowId={(user) => user.uuid}
  label="Users"
  onView={(user) => navigate(`/users/${user.uuid}`)}
  onEdit={(user) => navigate(`/users/${user.uuid}/edit`)}
/>;
```

The page defaults to 100 rows and shows pagination when the total exceeds 100. The list frame contains the list; place app header and breadcrumb outside it. Use semantic tokens and preserve keyboard access.
