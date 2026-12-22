// Central place for environment variables. Server-only secrets are read lazily.
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_PUBLISHABLE_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

/** Without Supabase settings the app runs on built-in sample data (デモモード). */
export const isDemo = () => !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY;

export function serverSecret(name: "SUPABASE_SECRET_KEY" | "CRON_SECRET" | "BEDS24_REFRESH_TOKEN"): string {
  const v =
    process.env[name] ?? (name === "SUPABASE_SECRET_KEY" ? process.env.SUPABASE_SERVICE_ROLE_KEY : undefined);
  if (!v) throw new Error(`環境変数 ${name} が設定されていません`);
  return v;
}
