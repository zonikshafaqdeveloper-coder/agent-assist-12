// Caption + hashtag writer in your brand voice, with Instagram limits enforced.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { callGateway, type JsonSchema } from "./gateway";

const CAPTION_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["hook", "body", "cta", "hashtags", "emojis", "alt_text", "alternatives"],
  properties: {
    hook: { type: "string" },
    body: { type: "string" },
    cta: { type: "string" },
    hashtags: { type: "array", items: { type: "string" } },
    emojis: { type: "array", items: { type: "string" } },
    alt_text: { type: "string" },
    alternatives: { type: "array", items: { type: "string" } },
  },
};

export type CaptionResult = {
  hook: string;
  body: string;
  cta: string;
  hashtags: string[];
  emojis: string[];
  alt_text: string;
  alternatives: string[];
  caption: string;
  warnings: string[];
};

type Supa = { from: (t: string) => any };

/** Cleans hashtags, caps at 30, and trims the caption to 2,200 characters. */
function assemble(raw: {
  hook: string;
  body: string;
  cta: string;
  hashtags: string[];
  emojis: string[];
  alt_text: string;
  alternatives: string[];
}): CaptionResult {
  const warnings: string[] = [];
  const seen = new Set<string>();
  let tags = raw.hashtags
    .map((t) => `#${t.replace(/[^\p{L}\p{N}_]/gu, "")}`)
    .filter((t) => t.length > 2)
    .filter((t) => {
      const lower = t.toLowerCase();
      if (seen.has(lower)) return false;
      seen.add(lower);
      return true;
    });
  if (tags.length > 30) {
    tags = tags.slice(0, 30);
    warnings.push("Instagram allows 30 hashtags, so the extra ones were dropped.");
  }
  if (tags.length < 15) warnings.push("Fewer than 15 hashtags came back — you may want to add a few.");

  let caption = [raw.hook, raw.body, raw.cta, tags.join(" ")].filter(Boolean).join("\n\n");
  if (caption.length > 2200) {
    caption = caption.slice(0, 2197) + "...";
    warnings.push("The caption was shortened to Instagram's 2,200-character limit.");
  }

  return { ...raw, hashtags: tags, caption, warnings };
}

export async function writeCaptionFor(args: {
  supabase: Supa;
  userId: string;
  model: string;
  context: string;
  goal?: string;
  language?: string;
}): Promise<CaptionResult> {
  const { data: brand } = await args.supabase
    .from("brand_profiles")
    .select("*")
    .eq("user_id", args.userId)
    .maybeSingle();

  const language = args.language ?? brand?.language ?? "English";
  const raw = await callGateway({
    userId: args.userId,
    model: args.model,
    system:
      `You write Instagram captions. Language: ${language} (Hinglish means Hindi written in Latin script mixed with English). ` +
      `Tone: ${brand?.tone ?? "friendly"}. Business: ${brand?.business_name ?? "not set"}. Niche: ${
        brand?.niche ?? "not set"
      }. Preferred hashtags to include when relevant: ${brand?.default_hashtags ?? "none"}. ` +
      `Give a scroll-stopping hook line, a short body, one clear call to action, 18-25 hashtags mixing broad, niche and local tags (no banned, spammy or engagement-bait tags), a few emoji suggestions, ` +
      `descriptive alt text for the image, and 2 alternative full-caption versions. Hashtags must come WITHOUT the # symbol.`,
    input: `Post context: ${args.context}\nGoal: ${args.goal ?? "engagement and enquiries"}`,
    schema: { name: "caption", schema: CAPTION_SCHEMA },
  });

  let parsed: Parameters<typeof assemble>[0];
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("The caption writer returned something unreadable. Try again.");
  }
  return assemble(parsed);
}

export const writeCaption = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { context: string; goal?: string; language?: string }) => {
    const context = input?.context?.trim();
    if (!context) throw new Error("Tell me what the post is about.");
    return {
      context: context.slice(0, 3000),
      goal: input.goal ?? null,
      language: input.language ?? null,
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: settings } = await supabase
      .from("agent_settings")
      .select("model")
      .eq("user_id", userId)
      .maybeSingle();
    return writeCaptionFor({
      supabase,
      userId,
      model: settings?.model ?? "openai/gpt-6-astra",
      context: data.context,
      ...(data.goal ? { goal: data.goal } : {}),
      ...(data.language ? { language: data.language } : {}),
    });
  });
