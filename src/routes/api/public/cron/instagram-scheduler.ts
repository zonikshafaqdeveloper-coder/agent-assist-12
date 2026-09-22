// Runs every minute: publishes approved posts that are due, and refreshes
// Instagram tokens that expire within 10 days.
import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

export const Route = createFileRoute("/api/public/cron/instagram-scheduler")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { publishPostRow } = await import("@/lib/posts.server");
        const { refreshToken } = await import("@/lib/instagram.server");

        const results: Array<{ post: string; status: string; detail?: string }> = [];

        const { data: due } = await supabaseAdmin
          .from("scheduled_posts")
          .select("id,user_id,attempts")
          .eq("status", "scheduled")
          .lte("scheduled_for", new Date().toISOString())
          .lt("attempts", 3)
          .limit(10);

        for (const post of due ?? []) {
          try {
            const out = await publishPostRow(post.id as string, post.user_id as string);
            results.push({ post: post.id as string, status: out.alreadyPublished ? "skipped" : "published" });
          } catch (err) {
            results.push({
              post: post.id as string,
              status: "failed",
              detail: err instanceof Error ? err.message : "failed",
            });
            // Put it back in the queue unless it has failed three times.
            if ((Number(post.attempts) || 0) + 1 < 3) {
              await supabaseAdmin
                .from("scheduled_posts")
                .update({ status: "scheduled" })
                .eq("id", post.id as string);
            }
          }
        }

        const soon = new Date(Date.now() + 10 * 24 * 3600_000).toISOString();
        const { data: expiring } = await supabaseAdmin
          .from("instagram_tokens")
          .select("user_id,access_token")
          .lt("expires_at", soon)
          .limit(25);

        for (const row of expiring ?? []) {
          try {
            const refreshed = await refreshToken(row.access_token as string);
            await supabaseAdmin
              .from("instagram_tokens")
              .update({
                access_token: refreshed.token,
                expires_at: refreshed.expiresAt,
                updated_at: new Date().toISOString(),
              })
              .eq("user_id", row.user_id as string);
            await supabaseAdmin
              .from("instagram_accounts")
              .update({ token_expires_at: refreshed.expiresAt, needs_reconnect: false })
              .eq("user_id", row.user_id as string);
          } catch {
            await supabaseAdmin
              .from("instagram_accounts")
              .update({ needs_reconnect: true })
              .eq("user_id", row.user_id as string);
          }
        }

        return new Response(JSON.stringify({ published: results }), {
          headers: { "content-type": "application/json" },
        });
      },
    },
  },
});
