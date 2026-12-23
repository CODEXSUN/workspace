/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** From APP_NAME in the app root .env. */
  readonly APP_NAME: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
