// Shared publishing logic used by both the app and the every-minute scheduler.
import { publishToInstagram } from "./instagram.server";

type Admin = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];

export async function admin(): Promise<Admin> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** Signed HTTPS URLs Instagram can fetch (valid 1 hour). */
export async function signedMediaUrls(
  db: Admin,
  userId: string,
  mediaIds: string[],
): Promise<{ urls: string[]; mimes: string[] }> {
  const urls: string[] = [];
  const mimes: string[] = [];
  for (const id of mediaIds) {
    const { data: asset } = await db
      .from("media_assets")
      .select("storage_path,mime")
      .eq("id", id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!asset) throw new Error("One of the selected files is missing from your library.");
    const { data: signed, error } = await db.storage
      .from("media")
      .createSignedUrl(asset.storage_path, 3600);
    if (error || !signed) throw new Error("Could not prepare the file for Instagram.");
    urls.push(signed.signedUrl);
    mimes.push((asset.mime as string) ?? "image/jpeg");
  }
  return { urls, mimes };
}

export async function dailyPostCount(db: Admin, userId: string): Promise<number> {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { count } = await db
    .from("scheduled_posts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("status", "published")
    .gte("published_at", since);
  return count ?? 0;
}

/**
 * Publishes one scheduled_posts row. Idempotent: a row that already carries an
 * Instagram media id is never published twice.
 */
export async function publishPostRow(postId: string, userId: string) {
  const db = await admin();
  const { data: post } = await db
    .from("scheduled_posts")
    .select("*")
    .eq("id", postId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!post) throw new Error("That post no longer exists.");
  if (post.instagram_media_id) {
    return { alreadyPublished: true, mediaId: post.instagram_media_id, permalink: post.permalink };
  }
  if (post.status === "publishing") throw new Error("That post is already being published.");

  const { data: settings } = await db
    .from("agent_settings")
    .select("daily_post_limit")
    .eq("user_id", userId)
    .maybeSingle();
  const cap = Math.min(Number(settings?.daily_post_limit ?? 3), 10);
  if ((await dailyPostCount(db, userId)) >= cap) {
    throw new Error(`You have hit your own limit of ${cap} Instagram posts per 24 hours.`);
  }

  const { data: account } = await db
    .from("instagram_accounts")
    .select("ig_user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (!account) throw new Error("Instagram is not connected yet.");

  const { data: tokenRow } = await db
    .from("instagram_tokens")
    .select("access_token")
    .eq("user_id", userId)
    .maybeSingle();
  if (!tokenRow?.access_token) throw new Error("Instagram is not connected yet.");

  const mediaIds = (post.media_ids as string[]) ?? [];
  if (!mediaIds.length) throw new Error("This post has no image or video attached.");

  await db
    .from("scheduled_posts")
    .update({ status: "publishing", error: null, updated_at: new Date().toISOString() })
    .eq("id", postId);

  try {
    const { urls, mimes } = await signedMediaUrls(db, userId, mediaIds);
    const type = (post.type as "image" | "carousel" | "reel" | "story") ?? "image";
    if ((type === "image" || type === "carousel") && mimes.some((m) => !m.includes("jpeg") && !m.includes("jpg"))) {
      throw new Error(
        "Instagram feed posts need JPEG images. Open the Media Library and use “Prepare for Instagram” on that file.",
      );
    }

    const caption = [post.caption, post.hashtags].filter(Boolean).join("\n\n").slice(0, 2200);
    const result = await publishToInstagram({
      igUserId: account.ig_user_id as string,
      token: tokenRow.access_token as string,
      type,
      mediaUrls: urls,
      caption,
      ...(post.alt_text ? { altText: post.alt_text as string } : {}),
    });

    await db
      .from("scheduled_posts")
      .update({
        status: "published",
        instagram_media_id: result.mediaId,
        permalink: result.permalink,
        published_at: new Date().toISOString(),
        error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", postId);

    await db.from("agent_logs").insert({
      user_id: userId,
      task_id: post.task_id ?? null,
      message: `Published to Instagram: ${result.permalink ?? result.mediaId}`,
    });

    return { alreadyPublished: false, mediaId: result.mediaId, permalink: result.permalink };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Publishing failed.";
    await db
      .from("scheduled_posts")
      .update({
        status: "failed",
        error: message,
        attempts: (Number(post.attempts) || 0) + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", postId);
    await db.from("agent_logs").insert({
      user_id: userId,
      task_id: post.task_id ?? null,
      level: "error",
      message: `Instagram publish failed: ${message}`,
    });
    throw new Error(message);
  }
}
