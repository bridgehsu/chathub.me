/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_API_BASE_URL_PROD?: string;
  readonly VITE_API_BASE_URL_TEST?: string;
  readonly VITE_API_BASE_URL_DEV?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
