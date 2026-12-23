import { type EntityListColumn, ListPage, toast } from "@codexsun/ui/web";
import { useCallback, useEffect, useState } from "react";
import { type Sample, samplesApi } from "./api.ts";

const columns: EntityListColumn<Sample>[] = [
  { id: "code", label: "Code", value: (record) => String(record.code ?? ""), },
  { id: "customer", label: "Customer", value: (record) => String(record.customer ?? ""), },
  { id: "received_on", label: "Received On", value: (record) => String(record.received_on ?? ""), },
  { id: "status", label: "Status", value: (record) => String(record.status ?? ""), render: (record) => <span className="inline-flex rounded-full border px-2 py-0.5 text-xs capitalize">{record.status}</span>, },
  { id: "notes", label: "Notes", value: (record) => String(record.notes ?? ""), },
];

// Links stay inside the current desk (/app, /admin, /sa): base = path up to this module.
const moduleBase = () => {
  const parts = window.location.pathname.split("/");
  const index = parts.indexOf("samples");
  return index < 0 ? "/samples" : parts.slice(0, index + 1).join("/");
};
const go = (to: string) => {
  window.history.pushState({}, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
};

export function SamplesListPage() {
  const [rows, setRows] = useState<Sample[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setRows((await samplesApi.list()).items);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load samples.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const open = (record: Sample) => go(`${moduleBase()}/${record.uuid}`);
  const remove = async (record: Sample) => {
    if (!window.confirm("Delete this sample?")) return;
    try {
      await samplesApi.remove(record.uuid);
      toast.success("Sample deleted");
      await load();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Delete failed.");
    }
  };

  return (
    <ListPage
      label="Samples"
      itemLabel="samples"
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
