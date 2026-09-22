// Instagram Graph API helpers. Tokens are read here only and never returned to
// the browser or written to logs.
const GRAPH = "https://graph.instagram.com/v21.0";

export const IG_SCOPES = "instagram_business_basic,instagram_business_content_publish";

export function metaCredentials(): { appId: string; appSecret: string } {
  const appId = process.env["META_APP_ID"];
  const appSecret = process.env["META_APP_SECRET"];
  if (!appId || !appSecret) {
    throw new Error("Instagram is not set up yet — the Meta app ID and secret are missing.");
  }
  return { appId, appSecret };
}

export function authorizeUrl(redirectUri: string, state: string): string {
  const { appId } = metaCredentials();
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    scope: IG_SCOPES,
    response_type: "code",
    state,
  });
  return `https://www.instagram.com/oauth/authorize?${params.toString()}`;
}

/** Plain-language version of Instagram's error bodies. */
export function friendlyError(status: number, body: string): string {
  const lower = body.toLowerCase();
  if (lower.includes("aspect ratio")) return "The image shape is not allowed — use between 4:5 and 1.91:1.";
  if (lower.includes("media upload has failed") || lower.includes("not able to download"))
    return "Instagram could not download the image. Try again in a moment.";
  if (lower.includes("rate limit") || status === 429)
    return "Instagram is rate limiting your account. Wait a while and retry.";
  if (lower.includes("access token") || status === 401 || lower.includes("oauthexception"))
    return "Your Instagram connection expired. Reconnect Instagram in Integrations.";
  if (lower.includes("permission")) return "Your Instagram account is missing a required permission.";
  return `Instagram said: ${body.slice(0, 220)}`;
}

async function graph(path: string, token: string, init?: RequestInit): Promise<any> {
  const url = `${GRAPH}${path}${path.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`;
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new Error(friendlyError(res.status, text));
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

export async function exchangeCode(code: string, redirectUri: string) {
  const { appId, appSecret } = metaCredentials();
  const res = await fetch("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code,
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(friendlyError(res.status, text));
  const short = JSON.parse(text) as { access_token: string; user_id?: string | number };

  const longRes = await fetch(
    `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${appSecret}&access_token=${short.access_token}`,
  );
  const longText = await longRes.text();
  if (!longRes.ok) throw new Error(friendlyError(longRes.status, longText));
  const long = JSON.parse(longText) as { access_token: string; expires_in?: number };
  return {
    token: long.access_token,
    expiresAt: new Date(Date.now() + (long.expires_in ?? 60 * 24 * 3600) * 1000).toISOString(),
  };
}

export async function refreshToken(token: string) {
  const res = await fetch(
    `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${token}`,
  );
  const text = await res.text();
  if (!res.ok) throw new Error(friendlyError(res.status, text));
  const json = JSON.parse(text) as { access_token: string; expires_in?: number };
  return {
    token: json.access_token,
    expiresAt: new Date(Date.now() + (json.expires_in ?? 60 * 24 * 3600) * 1000).toISOString(),
  };
}

export async function fetchProfile(token: string) {
  return graph("/me?fields=id,username,account_type,profile_picture_url", token) as Promise<{
    id: string;
    username?: string;
    account_type?: string;
    profile_picture_url?: string;
  }>;
}

export async function fetchRecentMedia(token: string, limit = 3) {
  const json = (await graph(
    `/me/media?limit=${limit}&fields=id,caption,media_type,permalink,timestamp,like_count,comments_count`,
    token,
  )) as { data?: Array<Record<string, unknown>> };
  return json.data ?? [];
}

/** Reads the stored token for a user, or null when not connected. */
export async function tokenFor(userId: string): Promise<string | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("instagram_tokens")
    .select("access_token")
    .eq("user_id", userId)
    .maybeSingle();
  return (data?.access_token as string) ?? null;
}

async function createContainer(
  igUserId: string,
  token: string,
  fields: Record<string, string | undefined>,
): Promise<string> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) if (v) params.set(k, v);
  const json = (await graph(`/${igUserId}/media?${params.toString()}`, token, { method: "POST" })) as {
    id?: string;
  };
  if (!json.id) throw new Error("Instagram did not return a media container.");
  return json.id;
}

async function waitForContainer(containerId: string, token: string): Promise<void> {
  const deadline = Date.now() + 5 * 60_000;
  for (;;) {
    const json = (await graph(`/${containerId}?fields=status_code,status`, token)) as {
      status_code?: string;
      status?: string;
    };
    if (json.status_code === "FINISHED") return;
    if (json.status_code === "ERROR" || json.status_code === "EXPIRED") {
      throw new Error(`Instagram could not process the media (${json.status ?? json.status_code}).`);
    }
    if (Date.now() > deadline) throw new Error("Instagram took too long to process the media.");
    await new Promise((r) => setTimeout(r, 4000));
  }
}

export type PublishInput = {
  igUserId: string;
  token: string;
  type: "image" | "carousel" | "reel" | "story";
  mediaUrls: string[];
  caption?: string;
  altText?: string;
  coverUrl?: string;
};

/** Full container → poll → publish flow. Returns the media id and permalink. */
export async function publishToInstagram(input: PublishInput) {
  const { igUserId, token } = input;
  let containerId: string;

  if (input.type === "carousel") {
    if (input.mediaUrls.length < 2 || input.mediaUrls.length > 10) {
      throw new Error("A carousel needs between 2 and 10 items.");
    }
    const children: string[] = [];
    for (const url of input.mediaUrls) {
      const child = await createContainer(igUserId, token, {
        image_url: url,
        is_carousel_item: "true",
      });
      await waitForContainer(child, token);
      children.push(child);
    }
    containerId = await createContainer(igUserId, token, {
      media_type: "CAROUSEL",
      children: children.join(","),
      caption: input.caption,
    });
  } else if (input.type === "reel") {
    containerId = await createContainer(igUserId, token, {
      media_type: "REELS",
      video_url: input.mediaUrls[0],
      cover_url: input.coverUrl,
      caption: input.caption,
      share_to_feed: "true",
    });
  } else if (input.type === "story") {
    containerId = await createContainer(igUserId, token, {
      media_type: "STORIES",
      image_url: input.mediaUrls[0],
    });
  } else {
    containerId = await createContainer(igUserId, token, {
      image_url: input.mediaUrls[0],
      caption: input.caption,
      alt_text: input.altText,
    });
  }

  await waitForContainer(containerId, token);

  const published = (await graph(`/${igUserId}/media_publish?creation_id=${containerId}`, token, {
    method: "POST",
  })) as { id?: string };
  if (!published.id) throw new Error("Instagram did not confirm the post.");

  const detail = (await graph(`/${published.id}?fields=permalink`, token)) as { permalink?: string };
  return { mediaId: published.id, permalink: detail.permalink ?? null };
}
