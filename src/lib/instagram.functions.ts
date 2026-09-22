// Instagram connection: connect, status, disconnect, test, insights.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const startInstagramConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { origin: string }) => {
    if (!input?.origin) throw new Error("Missing app address.");
    return { origin: input.origin.replace(/\/$/, "") };
  })
  .handler(async ({ data, context }) => {
    const { authorizeUrl } = await import("./instagram.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const state = crypto.randomUUID();
    const { error } = await supabaseAdmin
      .from("instagram_oauth_states")
      .insert({ state, user_id: context.userId });
    if (error) throw new Error(error.message);
    const redirectUri = `${data.origin}/api/public/instagram/callback`;
    return { url: authorizeUrl(redirectUri, state), redirectUri };
  });

export const getInstagramAccount = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase
      .from("instagram_accounts")
      .select("ig_user_id,username,profile_picture_url,account_type,token_expires_at,needs_reconnect")
      .eq("user_id", context.userId)
      .maybeSingle();
    const configured = Boolean(process.env["META_APP_ID"] && process.env["META_APP_SECRET"]);
    return { configured, account: data ?? null };
  });

export const disconnectInstagram = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("instagram_tokens").delete().eq("user_id", context.userId);
    await supabaseAdmin.from("instagram_accounts").delete().eq("user_id", context.userId);
    return { ok: true };
  });

/** Publishes nothing: checks the token and reads the username + last 3 posts. */
export const testInstagram = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { fetchProfile, fetchRecentMedia, tokenFor } = await import("./instagram.server");
    const token = await tokenFor(context.userId);
    if (!token) throw new Error("Instagram is not connected yet.");
    try {
      const profile = await fetchProfile(token);
      const media = await fetchRecentMedia(token, 3);
      return {
        username: profile.username ?? null,
        accountType: profile.account_type ?? null,
        posts: media.map((m) => ({
          id: String(m["id"] ?? ""),
          permalink: (m["permalink"] as string) ?? null,
          caption: ((m["caption"] as string) ?? "").slice(0, 120),
          likes: (m["like_count"] as number) ?? null,
          comments: (m["comments_count"] as number) ?? null,
          timestamp: (m["timestamp"] as string) ?? null,
        })),
      };
    } catch (err) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin
        .from("instagram_accounts")
        .update({ needs_reconnect: true })
        .eq("user_id", context.userId);
      throw err;
    }
  });

/** Read-only likes/comments/reach for recent posts. */
export const fetchInstagramInsights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { fetchRecentMedia, tokenFor } = await import("./instagram.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const token = await tokenFor(context.userId);
    if (!token) throw new Error("Instagram is not connected yet.");
    const media = await fetchRecentMedia(token, 12);

    const rows = media.map((m) => ({
      user_id: context.userId,
      instagram_media_id: String(m["id"] ?? ""),
      permalink: (m["permalink"] as string) ?? null,
      media_type: (m["media_type"] as string) ?? null,
      caption: ((m["caption"] as string) ?? "").slice(0, 500),
      likes: (m["like_count"] as number) ?? null,
      comments: (m["comments_count"] as number) ?? null,
      posted_at: (m["timestamp"] as string) ?? null,
      fetched_at: new Date().toISOString(),
    }));
    if (rows.length) {
      await supabaseAdmin
        .from("post_insights")
        .upsert(rows, { onConflict: "user_id,instagram_media_id" });
    }
    return { count: rows.length, posts: rows };
  });
