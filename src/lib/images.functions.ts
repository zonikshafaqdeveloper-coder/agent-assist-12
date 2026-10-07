// Image generation: prompt enhancer + provider chain (your own OpenAI/Gemini
// key first when present, otherwise the built-in engine), saved to the library.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  callGateway,
  generateWithGemini,
  geminiKeyPool,
  generateWithLovable,
  generateWithOpenAI,
  type GeneratedImage,
} from "./gateway";

export const SIZE_PRESETS = {
  square: { label: "Square 1:1", api: "1024x1024", width: 1024, height: 1024 },
  portrait: { label: "Portrait 4:5", api: "1024x1024", width: 1024, height: 1024 },
  story: { label: "Story / Reel 9:16", api: "1024x1536", width: 1024, height: 1536 },
} as const;

export type SizePreset = keyof typeof SIZE_PRESETS;

type Supa = { from: (t: string) => any };

async function brandLine(supabase: Supa, userId: string): Promise<string> {
  const { data } = await supabase
    .from("brand_profiles")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) return "No brand profile set yet.";
  return `Business: ${data.business_name ?? "not set"}. Niche: ${data.niche ?? "not set"}. Tone: ${
    data.tone ?? "friendly"
  }. Language: ${data.language ?? "English"}.`;
}

/** Expands a short request into a detailed image prompt using the brand profile. */
export async function enhancePrompt(args: {
  supabase: Supa;
  userId: string;
  model: string;
  request: string;
  style?: string;
  wantsText: boolean;
}): Promise<string> {
  const brand = await brandLine(args.supabase, args.userId);
  const detailed = await callGateway({
    userId: args.userId,
    model: args.model,
    system:
      "You write prompts for an image generator. Turn the request into ONE detailed prompt: subject, composition, lighting, colour palette, mood, camera/lens or illustration style, background. " +
      (args.wantsText
        ? "Include the exact requested text as a short overlay and describe its placement."
        : "Do not put any words, letters or logos in the image.") +
      " Reply with the prompt only, no preamble.",
    input: `Request: ${args.request}\nStyle wanted: ${args.style ?? "match the brand"}\nBrand: ${brand}`,
  });
  return detailed || args.request;
}

async function providerChain(
  preference: string,
  prompt: string,
  count: number,
  size: string,
  userId?: string,
): Promise<{ images: GeneratedImage[]; provider: string; notes: string[] }> {
  const openaiKey = process.env["OPENAI_API_KEY"];
  const geminiKeys = await geminiKeyPool(userId);

  const attempts: Array<{ name: string; run: () => Promise<GeneratedImage[]> }> = [];
  const add = {
    openai: () =>
      openaiKey &&
      attempts.push({
        name: "your OpenAI key",
        run: () => generateWithOpenAI({ apiKey: openaiKey, prompt, count, size }),
      }),
    gemini: () =>
      geminiKeys.forEach((apiKey, i) =>
        attempts.push({
          name: `your Gemini key ${i + 1}`,
          run: () => generateWithGemini({ apiKey, prompt, count }),
        }),
      ),
    builtin: () =>
      attempts.push({ name: "built-in engine", run: () => generateWithLovable({ prompt, count, size }) }),
  };

  if (preference === "openai") {
    add.openai();
    add.builtin();
    add.gemini();
  } else if (preference === "gemini") {
    add.gemini();
    add.builtin();
    add.openai();
  } else if (preference === "lovable") {
    add.builtin();
    add.openai();
    add.gemini();
  } else {
    // Auto: free built-in Lovable AI first, then any personal keys.
    add.builtin();
    add.gemini();
    add.openai();
  }

  const notes: string[] = [];
  for (const attempt of attempts) {
    try {
      const images = await attempt.run();
      return { images, provider: attempt.name, notes };
    } catch (err) {
      notes.push(`${attempt.name}: ${err instanceof Error ? err.message : "failed"}`);
    }
  }
  throw new Error(`Could not create images. ${notes.join(" | ")}`);
}

/** Generates 1-4 images and saves them to the media library. */
export async function generateAndStore(args: {
  supabase: Supa;
  userId: string;
  model: string;
  imageProvider: string;
  request: string;
  count: number;
  size: SizePreset;
  style?: string;
  wantsText?: boolean;
  taskId?: string | null;
}): Promise<{
  prompt: string;
  provider: string;
  notes: string[];
  assets: Array<{ id: string; url: string; path: string }>;
}> {
  const preset = SIZE_PRESETS[args.size] ?? SIZE_PRESETS.portrait;
  const prompt = await enhancePrompt({
    supabase: args.supabase,
    userId: args.userId,
    model: args.model,
    request: args.request,
    ...(args.style ? { style: args.style } : {}),
    wantsText: Boolean(args.wantsText),
  });

  const count = Math.min(Math.max(args.count || 1, 1), 4);
  const { images, provider, notes } = await providerChain(
    args.imageProvider,
    prompt,
    count,
    preset.api,
    args.userId,
  );

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const assets: Array<{ id: string; url: string; path: string }> = [];

  for (const image of images) {
    const ext = image.mime.includes("png") ? "png" : "jpg";
    const path = `${args.userId}/${crypto.randomUUID()}.${ext}`;
    const bytes = Buffer.from(image.base64, "base64");
    const { error: uploadError } = await supabaseAdmin.storage
      .from("media")
      .upload(path, bytes, { contentType: image.mime, upsert: false });
    if (uploadError) throw new Error(`Could not save the image: ${uploadError.message}`);

    const { data: row, error } = await supabaseAdmin
      .from("media_assets")
      .insert({
        user_id: args.userId,
        task_id: args.taskId ?? null,
        storage_path: path,
        kind: "image",
        source: "api",
        prompt,
        mime: image.mime,
        width: preset.width,
        height: preset.height,
      })
      .select("id")
      .single();
    if (error || !row) throw new Error(error?.message ?? "Could not save the image.");

    const { data: signed } = await supabaseAdmin.storage.from("media").createSignedUrl(path, 3600);
    assets.push({ id: row.id as string, url: signed?.signedUrl ?? "", path });
  }

  return { prompt, provider, notes, assets };
}

/** Called from the chat UI: create images now and show them in a grid. */
export const createImages = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      request: string;
      count?: number;
      size?: SizePreset;
      style?: string;
      wantsText?: boolean;
      taskId?: string | null;
    }) => {
      const request = input?.request?.trim();
      if (!request) throw new Error("Describe the image first.");
      return {
        request: request.slice(0, 2000),
        count: Math.min(Math.max(Number(input.count) || 1, 1), 4),
        size: (input.size ?? "portrait") as SizePreset,
        style: input.style ?? null,
        wantsText: Boolean(input.wantsText),
        taskId: input.taskId ?? null,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: settings } = await supabase
      .from("agent_settings")
      .select("model,image_provider,kill_switch")
      .eq("user_id", userId)
      .maybeSingle();
    if (settings?.kill_switch) throw new Error("The kill switch is on. Turn it off in Settings.");

    const result = await generateAndStore({
      supabase,
      userId,
      model: settings?.model ?? "openai/gpt-6-astra",
      imageProvider: settings?.image_provider ?? "auto",
      request: data.request,
      count: data.count,
      size: data.size,
      ...(data.style ? { style: data.style } : {}),
      wantsText: data.wantsText,
      taskId: data.taskId,
    });

    return {
      prompt: result.prompt,
      provider: result.provider,
      notes: result.notes,
      assets: result.assets,
    };
  });
