/** Small text helpers: names in every case, template filling, stopping with a message. */

export function fail(message: string): never {
  throw new Error(message);
}

export function pascal(value: string) {
  return value
    .split(/[^a-zA-Z0-9]+/u)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");
}

export function title(value: string) {
  return value.replace(/[-_]+/gu, " ").replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
}

export function slug(value: string) {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, "-")
    .replace(/^-|-$/gu, "");
  if (!/^[a-z][a-z0-9-]*$/u.test(normalized)) fail(`Invalid name: ${value}`);
  return normalized;
}

export function render(source: string, values: Record<string, string | number>) {
  return source.replace(/\{\{([A-Z0-9_]+)\}\}/gu, (_full, key: string) => {
    if (!(key in values)) fail(`Missing template value: ${key}`);
    return String(values[key]);
  });
}

export const snake = (value: string) => value.replaceAll("-", "_");

export const camel = (value: string) => {
  const p = pascal(value);
  return p.charAt(0).toLowerCase() + p.slice(1);
};
