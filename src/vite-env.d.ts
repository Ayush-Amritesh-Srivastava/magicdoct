/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  readonly VITE_API_BASE_URL?: string
  /** Optional Geoapify Places key — nearby care falls back to public Overpass without it. */
  readonly VITE_GEOAPIFY_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
