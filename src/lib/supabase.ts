import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createBrowserClient } from '@supabase/ssr';
import { PUBLIC_SUPABASE_PUBLISHABLE_KEY, PUBLIC_SUPABASE_URL } from '$app/env/public';
import { browser } from '$app/env';
import { SUPABASE_DB_OPTIONS } from '#src/constants.ts';

/**
 * Anonymous client, no session attached. It serves public user data (public profiles and the `owned_cards` and `collectors` functions), never a
 * catalogue table, which the site reads from R2, and never a row whose policy gates on `auth.uid()`.
 *
 * The auth options keep it session-free. `detectSessionInUrl` defaults to on, and `LoginForm` imports this module, so
 * every page would otherwise claim any token left in the URL fragment and store it in `localStorage`, out of reach of
 * the cookie session the server reads.
 */
export const supabase = createClient(PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
	auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
	db: SUPABASE_DB_OPTIONS,
});

let browserClient: SupabaseClient | null = null;

/**
 * The session-carrying client. It reads the same auth cookies `hooks.server.ts` writes, so `auth.uid()`
 * resolves inside Postgres and the `collections` / `wishlists` / `profiles` policies apply to the right user.
 * Server code has no ambient session and must pass `locals.supabase` explicitly instead.
 */
export function getSupabaseBrowserClient(): SupabaseClient {
	if (!browser) {
		throw new Error('getSupabaseBrowserClient() is browser-only, server code must pass locals.supabase.');
	}

	browserClient ??= createBrowserClient(PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_PUBLISHABLE_KEY, { db: SUPABASE_DB_OPTIONS });
	return browserClient;
}
