// Shared Lovable AI Gateway callers. Server-side only in practice (they read
// LOVABLE_API_KEY inside the function), but kept import-safe for *.functions.ts.

const TEXT_URL = "https://ai.gateway.lovable.dev/v1/responses";
const IMAGE_URL = "https://ai.gateway.lovable.dev/v1/images/generations";

export type JsonSchema = Record<string, unknown>;

function key(): string {
  const value = process.env["LOVABLE_API_KEY"];
  if (!value) throw new Error("AI is not configured for this project yet.");
  return value;
}

type TextCall = {
  model: string;
  system: string;
  input: string;
  schema?: { name: string; schema: JsonSchema };
  /** When set, the user's saved Gemini keys are used as fallback. */
  userId?: string;
};

/** All Gemini keys to try, in order: the user's saved keys, then the project key. */
export async function geminiKeyPool(userId?: string): Promise<string[]> {
  const keys: string[] = [];
  if (userId) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin
        .from("ai_keys")
        .select("api_key")
        .eq("user_id", userId)
        .eq("provider", "gemini")
        .order("created_at", { ascending: true });
      for (const row of data ?? []) if (row.api_key) keys.push(row.api_key.trim());
    } catch (err) {
      console.warn("Could not load saved Gemini keys", err instanceof Error ? err.message : "");
    }
  }
  const env = process.env["GEMINI_API_KEY"];
  if (env) keys.push(env.trim());
  return [...new Set(keys.filter(Boolean))];
}

/** Errors where trying the next key makes sense (limit hit, bad/blocked key). */
function nextKeyWorthTrying(m: string): boolean {
  return /\(429\)|\(403\)|\(400\)|\(401\)|limit|invalid|quota|\(5\d\d\)/i.test(m);
}

/** True when the error means Lovable AI can't serve right now (credits / busy). */
function shouldFallback(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err);
  return /credits are exhausted|busy right now|\(402\)|\(429\)|\(5\d\d\)/i.test(m);
}

/** The user's own Google AI Studio key (free tier). Text/JSON generation. */
export async function callGemini(options: TextCall): Promise<string> {
  const keys = await geminiKeyPool(options.userId);
  if (!keys.length) throw new Error("No Gemini key saved.");
  const errors: string[] = [];
  for (const [i, apiKey] of keys.entries()) {
    try {
      return await callGeminiWithKey(options, apiKey);
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      errors.push(`key ${i + 1}: ${m.slice(0, 120)}`);
      if (!nextKeyWorthTrying(m)) break;
    }
  }
  throw new Error(`All Gemini keys failed. ${errors.join(" | ")}`);
}

const GEMINI_IMAGE_MODELS = [
  "gemini-3.1-flash-image",
  "gemini-2.5-flash-image",
  "gemini-3.1-flash-lite-image",
];

/** Model missing / retired / overloaded / limit on this model → try the next model. */
function nextModelWorthTrying(status: number): boolean {
  return status === 404 || status === 429 || status === 503 || status === 500;
}

async function callGeminiWithKey(options: TextCall, apiKey: string): Promise<string> {
  const system = options.schema
    ? `${options.system}\n\nReply ONLY with valid JSON (no markdown fences) matching this JSON Schema:\n${JSON.stringify(options.schema.schema)}`
    : options.system;
  const generationConfig: Record<string, unknown> = {};
  if (options.schema) generationConfig["responseMimeType"] = "application/json";
  let lastError = "Gemini request failed.";
  const catalogRes = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
    { headers: { "x-goog-api-key": apiKey } },
  );
  if (!catalogRes.ok) {
    const detail = await catalogRes.text();
    throw new Error(`Gemini model list failed (${catalogRes.status}): ${detail.slice(0, 180)}`);
  }
  const catalog = (await catalogRes.json()) as {
    models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
  };
  const models = (catalog.models ?? [])
    .filter((model) => {
      const name = model.name?.toLowerCase() ?? "";
      return (
        model.name &&
        (model.supportedGenerationMethods ?? []).includes("generateContent") &&
        /gemini/.test(name) &&
        !/(embedding|image|tts|speech|audio|video|robotics)/.test(name)
      );
    })
    .map((model) => model.name as string)
    .sort((a, b) => {
      const rank = (name: string) => {
        const n = name.toLowerCase();
        if (/flash.*latest/.test(n)) return 0;
        if (/gemini-3/.test(n) && /flash/.test(n)) return 1;
        if (/gemini-2\.5/.test(n) && /flash/.test(n)) return 2;
        if (/flash/.test(n)) return 3;
        return 4;
      };
      return rank(a) - rank(b) || a.localeCompare(b);
    })
    .slice(0, 12);
  if (!models.length) throw new Error("This Gemini key has no text model that supports generateContent.");

  for (const model of models) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${model}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: options.input }] }],
          generationConfig,
        }),
      },
    );
    if (!res.ok) {
      const detail = await res.text();
      if (res.status === 400 && /API key/i.test(detail)) throw new Error("Gemini key invalid (400).");
      if (res.status === 401 || res.status === 403) throw new Error(`Gemini key not allowed (${res.status}).`);
      lastError =
        res.status === 429
          ? "Gemini free limit reached (429)."
          : `Gemini request failed (${res.status}): ${detail.slice(0, 200)}`;
      if (res.status === 403 || nextModelWorthTrying(res.status)) continue;
      throw new Error(lastError);
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    };
    let text = (json.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? "")
      .join("")
      .trim();
    if (options.schema) text = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
    if (text) return text;
    lastError = "Gemini returned an empty reply.";
  }
  throw new Error(lastError);
}

/** Lovable AI first; if credits run out / busy and a Gemini key is saved, Gemini takes over. */
export async function callGateway(options: TextCall): Promise<string> {
  try {
    return await callLovable(options);
  } catch (err) {
    if (shouldFallback(err)) {
      const keys = await geminiKeyPool(options.userId);
      if (keys.length) {
        console.warn("Lovable AI unavailable, falling back to Gemini");
        return callGemini(options);
      }
    }
    throw err;
  }
}

async function callLovable(options: TextCall): Promise<string> {
  const body: Record<string, unknown> = {
    model: options.model,
    instructions: options.system,
    input: options.input,
    stream: true,
    store: false,
    reasoning: { effort: "low", summary: "auto" },
    include: ["reasoning.encrypted_content"],
  };
  if (options.schema) {
    body["text"] = {
      format: {
        type: "json_schema",
        name: options.schema.name,
        strict: true,
        schema: options.schema.schema,
      },
    };
  }

  const res = await fetch(TEXT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Lovable-API-Key": key(),
      "X-Lovable-AIG-SDK": "fetch",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const detail = await res.text();
    if (res.status === 402) throw new Error("AI credits are exhausted. Top up to keep going.");
    if (res.status === 429) throw new Error("The AI service is busy right now. Try again shortly.");
    throw new Error(`AI request failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  if (!res.body) throw new Error("AI request returned no data.");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const event = JSON.parse(payload) as {
          type?: string;
          delta?: string;
          response?: { output_text?: string };
        };
        if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
          text += event.delta;
        } else if (event.type === "response.completed" && !text) {
          text = event.response?.output_text ?? "";
        }
      } catch {
        // keep-alive / non-JSON frame
      }
    }
  }

  return text.trim();
}

export type GeneratedImage = { base64: string; mime: string };

/** Built-in Lovable AI image generation. */
export async function generateWithLovable(args: {
  prompt: string;
  count: number;
  size: string;
}): Promise<GeneratedImage[]> {
  const res = await fetch(IMAGE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Lovable-API-Key": key(),
      "X-Lovable-AIG-SDK": "fetch",
    },
    body: JSON.stringify({
      model: "openai/gpt-image-2.5-sunburst",
      prompt: args.prompt,
      n: args.count,
      size: args.size,
      output_format: "jpeg",
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    if (res.status === 402) throw new Error("AI credits are exhausted. Top up to keep going.");
    throw new Error(`Image generation failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  const json = (await res.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
  const out: GeneratedImage[] = [];
  for (const item of json.data ?? []) {
    if (item.b64_json) {
      out.push({ base64: item.b64_json, mime: "image/jpeg" });
    } else if (item.url) {
      const file = await fetch(item.url);
      const buf = Buffer.from(await file.arrayBuffer());
      out.push({ base64: buf.toString("base64"), mime: file.headers.get("content-type") ?? "image/png" });
    }
  }
  if (!out.length) throw new Error("The image service returned nothing.");
  return out;
}

/** The user's own OpenAI key. */
export async function generateWithOpenAI(args: {
  apiKey: string;
  prompt: string;
  count: number;
  size: string;
}): Promise<GeneratedImage[]> {
  const res = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${args.apiKey}` },
    body: JSON.stringify({
      model: "gpt-image-1",
      prompt: args.prompt,
      n: args.count,
      size: args.size,
      output_format: "jpeg",
    }),
  });
  if (!res.ok) throw new Error(`OpenAI images failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const json = (await res.json()) as { data?: Array<{ b64_json?: string }> };
  const out = (json.data ?? [])
    .filter((d) => d.b64_json)
    .map((d) => ({ base64: d.b64_json as string, mime: "image/jpeg" }));
  if (!out.length) throw new Error("OpenAI returned no image.");
  return out;
}

/** The user's own Google AI Studio (Gemini) key. */
export async function generateWithGemini(args: {
  apiKey: string;
  prompt: string;
  count: number;
}): Promise<GeneratedImage[]> {
  const out: GeneratedImage[] = [];
  for (let i = 0; i < args.count; i++) {
    let lastError = "Gemini returned no image.";
    let image: GeneratedImage | null = null;
    for (const model of GEMINI_IMAGE_MODELS) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": args.apiKey },
          body: JSON.stringify({ contents: [{ parts: [{ text: args.prompt }] }] }),
        },
      );
      if (!res.ok) {
        lastError = `Gemini images failed (${res.status}): ${(await res.text()).slice(0, 200)}`;
        if (nextModelWorthTrying(res.status)) continue;
        throw new Error(lastError);
      }
      const json = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
        }>;
      };
      const part = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (part?.inlineData?.data) {
        image = { base64: part.inlineData.data, mime: part.inlineData.mimeType ?? "image/png" };
        break;
      }
    }
    if (!image) throw new Error(lastError);
    out.push(image);
  }
  return out;
}
