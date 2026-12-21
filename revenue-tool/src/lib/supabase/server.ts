import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, serverSecret } from "../env";

/** Client acting as the logged-in user (RLS applies). */
export async function createUserClient() {
  const cookieStore = await cookies();
  return createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(toSet) {
        try {
          toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a Server Component: the proxy refreshes the session instead.
        }
      },
    },
  });
}

/** Privileged client for imports and sync. Never expose to the browser. */
export function createAdminClient() {
  return createClient(SUPABASE_URL, serverSecret("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Returns the member's email, or null when not logged in / not allowed. */
export async function currentMember(): Promise<string | null> {
  const supabase = await createUserClient();
  const { data } = await supabase.auth.getClaims();
  const email = (data?.claims?.email as string | undefined) ?? null;
  if (!email) return null;
  const { data: m } = await supabase.from("app_members").select("email").limit(1);
  return m && m.length > 0 ? email : null;
}
