// Meta redirects here after you allow access. Exchanges the code for a
// long-lived token and stores it server-side only.
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/instagram/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const denied = url.searchParams.get("error_description") ?? url.searchParams.get("error");

        const back = (message: string) =>
          new Response(null, {
            status: 302,
            headers: { location: `/integrations?instagram=${encodeURIComponent(message)}` },
          });

        if (denied) return back(denied);
        if (!code || !state) return back("Instagram did not send a code back.");

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data: stateRow } = await supabaseAdmin
            .from("instagram_oauth_states")
            .select("user_id,created_at")
            .eq("state", state)
            .maybeSingle();
          if (!stateRow) return back("This connection link is no longer valid. Try again.");
          await supabaseAdmin.from("instagram_oauth_states").delete().eq("state", state);
          if (Date.now() - new Date(stateRow.created_at as string).getTime() > 15 * 60_000) {
            return back("The connection link expired. Try again.");
          }

          const { exchangeCode, fetchProfile } = await import("@/lib/instagram.server");
          const redirectUri = `${url.origin}/api/public/instagram/callback`;
          const { token, expiresAt } = await exchangeCode(code, redirectUri);
          const profile = await fetchProfile(token);

          await supabaseAdmin.from("instagram_tokens").upsert({
            user_id: stateRow.user_id,
            access_token: token,
            expires_at: expiresAt,
            updated_at: new Date().toISOString(),
          });
          await supabaseAdmin.from("instagram_accounts").upsert({
            user_id: stateRow.user_id,
            ig_user_id: profile.id,
            username: profile.username ?? null,
            profile_picture_url: profile.profile_picture_url ?? null,
            account_type: profile.account_type ?? null,
            token_expires_at: expiresAt,
            needs_reconnect: false,
            updated_at: new Date().toISOString(),
          });

          return back("connected");
        } catch (err) {
          return back(err instanceof Error ? err.message : "Could not connect Instagram.");
        }
      },
    },
  },
});
