/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
interface ImportMetaEnv {
  // Address of the collection API (server/). Unset: sharing is hidden, feedback goes to GitHub's own form.
  readonly VITE_API_URL?: string;
}
