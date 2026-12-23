import { type EntityListColumn, ListPage, toast } from "@codexsun/ui/web";
import { useCallback, useEffect, useState } from "react";
import { type {{MODEL_NAME}}, {{CAMEL}}Api } from "./api.ts";

const columns: EntityListColumn<{{MODEL_NAME}}>[] = [
{{LIST_COLUMNS}}
];

// Links stay inside the current desk (/app, /admin, /sa): base = path up to this module.
const moduleBase = () => {
  const parts = window.location.pathname.split("/");
  const index = parts.indexOf("{{ENTITY_SLUG}}");
  return index < 0 ? "/{{ENTITY_SLUG}}" : parts.slice(0, index + 1).join("/");
};
const go = (to: string) => {
  window.history.pushState({}, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
};

export function {{COMPONENT_NAME}}ListPage() {
  const [rows, setRows] = useState<{{MODEL_NAME}}[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setRows((await {{CAMEL}}Api.list()).items);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load {{ENTITY_LOWER}}.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const open = (record: {{MODEL_NAME}}) => go(`${moduleBase()}/${record.uuid}`);
  const remove = async (record: {{MODEL_NAME}}) => {
    if (!window.confirm("Delete this {{SINGULAR_LOWER}}?")) return;
    try {
      await {{CAMEL}}Api.remove(record.uuid);
      toast.success("{{SINGULAR_LABEL}} deleted");
      await load();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Delete failed.");
    }
  };

  return (
    <ListPage
      label="{{ENTITY_LABEL}}"
      itemLabel="{{ENTITY_LOWER}}"
      data={rows}
      columns={columns}
      getRowId={(record) => record.uuid}
      loading={loading}
      error={error || undefined}
      onRetry={() => void load()}
      onView={open}
      onEdit={open}
      onForceDelete={(record) => void remove(record)}
    />
  );
}
