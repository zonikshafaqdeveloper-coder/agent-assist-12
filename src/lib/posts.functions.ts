// Drafts, approvals, scheduling and publishing of Instagram posts.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { writeCaptionFor } from "./caption.functions";

export const createDraftPost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      mediaIds: string[];
      caption?: string;
      hashtags?: string;
      altText?: string;
      type?: string;
      scheduledFor?: string | null;
      taskId?: string | null;
    }) => ({
      mediaIds: (input?.mediaIds ?? []).slice(0, 10),
      caption: input.caption ?? "",
      hashtags: input.hashtags ?? "",
      altText: input.altText ?? "",
      type: input.type ?? ((input?.mediaIds ?? []).length > 1 ? "carousel" : "image"),
      scheduledFor: input.scheduledFor ?? null,
      taskId: input.taskId ?? null,
    }),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: row, error } = await supabase
      .from("scheduled_posts")
      .insert({
        user_id: userId,
        task_id: data.taskId,
        type: data.type,
        media_ids: data.mediaIds,
        caption: data.caption,
        hashtags: data.hashtags,
        alt_text: data.altText,
        scheduled_for: data.scheduledFor,
        status: "awaiting_approval",
      })
      .select("id")
      .single();
    if (error || !row) throw new Error(error?.message ?? "Could not save the draft.");
    return { postId: row.id as string };
  });

export const updatePost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      postId: string;
      caption?: string;
      hashtags?: string;
      altText?: string;
      scheduledFor?: string | null;
      mediaIds?: string[];
    }) => {
      if (!input?.postId) throw new Error("Missing post.");
      return {
        postId: input.postId,
        caption: input.caption ?? null,
        hashtags: input.hashtags ?? null,
        altText: input.altText ?? null,
        scheduledFor: input.scheduledFor ?? null,
        mediaIds: input.mediaIds ?? null,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const update = {
      updated_at: new Date().toISOString(),
      ...(data.caption !== null ? { caption: data.caption } : {}),
      ...(data.hashtags !== null ? { hashtags: data.hashtags } : {}),
      ...(data.altText !== null ? { alt_text: data.altText } : {}),
      ...(data.scheduledFor !== null ? { scheduled_for: data.scheduledFor } : {}),
      ...(data.mediaIds
        ? {
            media_ids: data.mediaIds,
            type: data.mediaIds.length > 1 ? "carousel" : "image",
          }
        : {}),
    };
    const { error } = await context.supabase
      .from("scheduled_posts")
      .update(update)
      .eq("id", data.postId)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const cancelPost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { postId: string }) => {
    if (!input?.postId) throw new Error("Missing post.");
    return { postId: input.postId };
  })
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("scheduled_posts")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("id", data.postId)
      .eq("user_id", context.userId)
      .neq("status", "published");
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Approve and post now, or approve and schedule for later. */
export const approvePost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { postId: string; mode: "now" | "schedule"; scheduledFor?: string }) => {
    if (!input?.postId) throw new Error("Missing post.");
    if (input.mode === "schedule" && !input.scheduledFor) throw new Error("Pick a date and time.");
    return {
      postId: input.postId,
      mode: input.mode,
      scheduledFor: input.scheduledFor ?? null,
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: settings } = await supabase
      .from("agent_settings")
      .select("kill_switch")
      .eq("user_id", userId)
      .maybeSingle();
    if (settings?.kill_switch) throw new Error("The kill switch is on. Turn it off in Settings.");

    await supabase
      .from("scheduled_posts")
      .update({
        approved_by: userId,
        approved_at: new Date().toISOString(),
        ...(data.mode === "schedule"
          ? { status: "scheduled", scheduled_for: data.scheduledFor }
          : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.postId)
      .eq("user_id", userId);

    await supabase.from("agent_logs").insert({
      user_id: userId,
      message:
        data.mode === "schedule"
          ? `You approved a post and scheduled it for ${data.scheduledFor}`
          : "You approved a post for immediate publishing",
    });

    if (data.mode === "schedule") return { status: "scheduled", permalink: null as string | null };

    const { publishPostRow } = await import("./posts.server");
    const out = await publishPostRow(data.postId, userId);
    return { status: "published", permalink: out.permalink ?? null };
  });

export const retryPost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { postId: string }) => {
    if (!input?.postId) throw new Error("Missing post.");
    return { postId: input.postId };
  })
  .handler(async ({ data, context }) => {
    const { publishPostRow } = await import("./posts.server");
    const out = await publishPostRow(data.postId, context.userId);
    return { permalink: out.permalink ?? null };
  });

/** Publishes any of your own posts whose time has come. Called by the app. */
export const runDuePosts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data: due } = await supabase
      .from("scheduled_posts")
      .select("id")
      .eq("user_id", userId)
      .eq("status", "scheduled")
      .lte("scheduled_for", new Date().toISOString())
      .lt("attempts", 3)
      .limit(5);
    if (!due?.length) return { published: 0, failed: 0 };

    const { publishPostRow } = await import("./posts.server");
    let published = 0;
    let failed = 0;
    for (const row of due) {
      try {
        await publishPostRow(row.id as string, userId);
        published++;
      } catch {
        failed++;
      }
    }
    return { published, failed };
  });

/** "Plan next 7 days of posts about X" — creates drafts awaiting approval. */
export const planContentWeek = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { topic: string; days?: number; hour?: number }) => {
    const topic = input?.topic?.trim();
    if (!topic) throw new Error("What should the week of posts be about?");
    return {
      topic: topic.slice(0, 500),
      days: Math.min(Math.max(Number(input.days) || 7, 1), 14),
      hour: Math.min(Math.max(Number(input.hour) || 19, 0), 23),
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: settings } = await supabase
      .from("agent_settings")
      .select("model,kill_switch")
      .eq("user_id", userId)
      .maybeSingle();
    if (settings?.kill_switch) throw new Error("The kill switch is on. Turn it off in Settings.");
    const model = settings?.model ?? "openai/gpt-6-astra";

    const created: string[] = [];
    for (let day = 1; day <= data.days; day++) {
      const caption = await writeCaptionFor({
        supabase,
        userId,
        model,
        context: `Day ${day} of a ${data.days}-day content plan about: ${data.topic}. Make this day's angle different from the others.`,
      });
      const when = new Date();
      when.setDate(when.getDate() + day);
      when.setHours(data.hour, 0, 0, 0);

      const { data: row } = await supabase
        .from("scheduled_posts")
        .insert({
          user_id: userId,
          type: "image",
          media_ids: [],
          caption: [caption.hook, caption.body, caption.cta].filter(Boolean).join("\n\n"),
          hashtags: caption.hashtags.join(" "),
          alt_text: caption.alt_text,
          scheduled_for: when.toISOString(),
          status: "awaiting_approval",
        })
        .select("id")
        .single();
      if (row) created.push(row.id as string);
    }

    await supabase.from("agent_logs").insert({
      user_id: userId,
      message: `Created ${created.length} draft posts for "${data.topic}"`,
    });

    return { created: created.length, postIds: created };
  });
