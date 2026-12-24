import { ApiError, request } from "./client.ts";

export type FileDetails = { uuid: string; name: string; type: string; size: number };
export type LinkedFile = FileDetails & { field: string; row: string | null };
export type UploadOptions = { onProgress?: (percent: number) => void; signal?: AbortSignal };

/** Private files use the same session cookie as the module. */
export function fileClient(path: string) {
  const record = (uuid: string) => `${path}/${encodeURIComponent(uuid)}/files`;
  return {
    upload: (field: string, file: File, options: UploadOptions = {}) =>
      new Promise<FileDetails>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const abort = () => xhr.abort();
        const cleanup = () => options.signal?.removeEventListener("abort", abort);
        if (options.signal?.aborted) {
          reject(new DOMException("Upload cancelled", "AbortError"));
          return;
        }
        xhr.open("POST", `${path}/files?field=${encodeURIComponent(field)}`);
        xhr.setRequestHeader("Accept", "application/json");
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable)
            options.onProgress?.(Math.round((event.loaded / event.total) * 100));
        };
        xhr.onabort = () => {
          cleanup();
          reject(new DOMException("Upload cancelled", "AbortError"));
        };
        xhr.onerror = () => {
          cleanup();
          reject(new ApiError("Upload failed. Please try again.", 0));
        };
        xhr.onload = () => {
          cleanup();
          let body: {
            title?: string;
            issues?: { path: unknown[]; message: string }[];
          } & FileDetails;
          try {
            body = JSON.parse(xhr.responseText);
          } catch {
            reject(new ApiError("Upload failed. Please try again.", xhr.status));
            return;
          }
          if (xhr.status >= 200 && xhr.status < 300) resolve(body);
          else
            reject(
              new ApiError(
                body.title ?? "Upload failed. Please try again.",
                xhr.status,
                Object.fromEntries(
                  (body.issues ?? []).map((issue) => [String(issue.path[0]), issue.message]),
                ),
              ),
            );
        };
        options.signal?.addEventListener("abort", abort, { once: true });
        const data = new FormData();
        data.append("file", file);
        xhr.send(data);
      }),
    list: (uuid: string) => request<LinkedFile[]>(record(uuid)),
    url: (uuid: string, file: string, thumb = false) =>
      `${record(uuid)}/${encodeURIComponent(file)}${thumb ? "/thumb" : ""}`,
  };
}
