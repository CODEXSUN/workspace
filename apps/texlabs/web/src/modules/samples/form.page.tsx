import { toast, UpsertForm, type UpsertFormFieldConfig, type UpsertFormValue } from "@codexsun/ui/web";
import { type FormEvent, useEffect, useState } from "react";
import { SampleSchema } from "../../../../api/src/modules/samples/samples.schema.ts";
import { ApiError, samplesApi } from "./api.ts";

const fields: UpsertFormFieldConfig[] = [
{ name: "code", label: "Code", type: "input", required: true },
{ name: "customer", label: "Customer", type: "input", required: true },
{ name: "received_on", label: "Received On", type: "calendar", required: true },
{ name: "status", label: "Status", type: "select", required: true, options: [{ value: "received", label: "Received" }, { value: "testing", label: "Testing" }, { value: "done", label: "Done" }] },
{ name: "notes", label: "Notes", type: "textarea", required: false },
];

const initialValues: Record<string, UpsertFormValue> = {
  "code": "",
  "customer": "",
  "received_on": "",
  "status": "received",
  "notes": "",
};

const moduleBase = () => {
  const parts = window.location.pathname.split("/");
  const index = parts.indexOf("samples");
  return index < 0 ? "/samples" : parts.slice(0, index + 1).join("/");
};
const go = (to: string) => {
  window.history.pushState({}, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
};

export function SamplesFormPage() {
  const id = window.location.pathname.split("/").filter(Boolean).at(-1);
  const editing = Boolean(id && id !== "new" && id !== "samples");
  const [values, setValues] = useState<Record<string, UpsertFormValue>>(initialValues);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing || !id) return;
    samplesApi
      .get(id)
      .then((record) => setValues({ ...initialValues, ...(record as unknown as Record<string, UpsertFormValue>) }))
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load this sample."));
  }, [editing, id]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Same schema as the server: show field messages before sending.
    const checked = SampleSchema.safeParse(values);
    if (!checked.success) {
      setErrors(Object.fromEntries(checked.error.issues.map((issue) => [String(issue.path[0]), issue.message])));
      return;
    }
    setErrors({});
    setError("");
    setSaving(true);
    try {
      if (editing && id) await samplesApi.update(id, checked.data);
      else await samplesApi.create(checked.data);
      toast.success(editing ? "Sample saved" : "Sample created");
      go(moduleBase());
    } catch (cause) {
      if (cause instanceof ApiError) setErrors(cause.fields);
      setError(cause instanceof Error ? cause.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="w-full">
      <UpsertForm
        id="samples-form"
        fields={fields}
        values={values}
        errors={errors}
        error={error || undefined}
        saving={saving}
        onChange={(name, value) => setValues((current) => ({ ...current, [name]: value }))}
        onSubmit={(event) => void submit(event)}
        status={editing ? "Editing" : "New sample"}
      />
    </div>
  );
}
