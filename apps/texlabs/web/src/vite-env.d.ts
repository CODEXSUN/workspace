/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** From APP_NAME in the app root .env. */
  readonly APP_NAME: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** App version from package.json (set by vite define). */
declare const __APP_VERSION__: string;
