import { toast, UpsertForm, type UpsertFormFieldConfig, type UpsertFormValue } from "@codexsun/ui/web";
import { type FormEvent, useEffect, useState } from "react";
import { {{MODEL_NAME}}Schema } from "../../../../api/src/modules/{{ENTITY_SLUG}}/{{ENTITY_SLUG}}.schema.ts";
import { ApiError, {{CAMEL}}Api } from "./api.ts";

const fields: UpsertFormFieldConfig[] = [
{{FORM_FIELDS}}
];

const initialValues: Record<string, UpsertFormValue> = {
{{INITIAL_VALUES}}
};

const moduleBase = () => {
  const parts = window.location.pathname.split("/");
  const index = parts.indexOf("{{ENTITY_SLUG}}");
  return index < 0 ? "/{{ENTITY_SLUG}}" : parts.slice(0, index + 1).join("/");
};
const go = (to: string) => {
  window.history.pushState({}, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
};

export function {{COMPONENT_NAME}}FormPage() {
  const id = window.location.pathname.split("/").filter(Boolean).at(-1);
  const editing = Boolean(id && id !== "new" && id !== "{{ENTITY_SLUG}}");
  const [values, setValues] = useState<Record<string, UpsertFormValue>>(initialValues);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing || !id) return;
    {{CAMEL}}Api
      .get(id)
      .then((record) => setValues({ ...initialValues, ...(record as unknown as Record<string, UpsertFormValue>) }))
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load this {{SINGULAR_LOWER}}."));
  }, [editing, id]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Same schema as the server: show field messages before sending.
    const checked = {{MODEL_NAME}}Schema.safeParse(values);
    if (!checked.success) {
      setErrors(Object.fromEntries(checked.error.issues.map((issue) => [String(issue.path[0]), issue.message])));
      return;
    }
    setErrors({});
    setError("");
    setSaving(true);
    try {
      if (editing && id) await {{CAMEL}}Api.update(id, checked.data);
      else await {{CAMEL}}Api.create(checked.data);
      toast.success(editing ? "{{SINGULAR_LABEL}} saved" : "{{SINGULAR_LABEL}} created");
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
        id="{{ENTITY_SLUG}}-form"
        fields={fields}
        values={values}
        errors={errors}
        error={error || undefined}
        saving={saving}
        onChange={(name, value) => setValues((current) => ({ ...current, [name]: value }))}
        onSubmit={(event) => void submit(event)}
        status={editing ? "Editing" : "New {{SINGULAR_LOWER}}"}
      />
    </div>
  );
}
