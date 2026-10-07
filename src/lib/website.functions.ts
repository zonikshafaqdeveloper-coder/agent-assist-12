// Website builder: topic -> PRD (Lovable AI) -> full site code (Claude) -> live preview.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { callGateway, callGemini, geminiKeyPool } from "./gateway";

const CLAUDE_MODEL = "anthropic/claude-sonnet-5";

/** Claude first; if Lovable AI credits run out and a Gemini key is saved, Gemini writes the code. */
async function callClaude(system: string, prompt: string, userId?: string): Promise<string> {
  try {
    return await callClaudeRaw(system, prompt);
  } catch (err) {
    const m = err instanceof Error ? err.message : "";
    if (/credits are exhausted|busy right now|\(5\d\d\)/i.test(m) && (await geminiKeyPool(userId)).length) {
      return callGemini({ model: "gemini", system, input: prompt, ...(userId ? { userId } : {}) });
    }
    throw err;
  }
}

async function callClaudeRaw(system: string, prompt: string): Promise<string> {
  const key = process.env["LOVABLE_API_KEY"];
  if (!key) throw new Error("AI is not configured for this project yet.");
  const res = await fetch("https://ai.gateway.lovable.dev/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
      "X-Lovable-AIG-SDK": "fetch",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: 32000,
      stream: true,
      system,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    if (res.status === 402) throw new Error("AI credits are exhausted. Top up to keep going.");
    if (res.status === 429) throw new Error("The AI service is busy right now. Try again shortly.");
    if (res.status === 403) throw new Error(`Claude access was denied: ${detail.slice(0, 200)}`);
    throw new Error(`Claude request failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  if (!res.body) throw new Error("Claude returned no data.");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let stop = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith("data:")) continue;
      try {
        const ev = JSON.parse(t.slice(5).trim()) as {
          type?: string;
          delta?: { type?: string; text?: string; stop_reason?: string };
          error?: { message?: string };
        };
        if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") text += ev.delta.text ?? "";
        if (ev.type === "message_delta" && ev.delta?.stop_reason) stop = ev.delta.stop_reason;
        if (ev.type === "error") throw new Error(ev.error?.message ?? "Claude stream error");
      } catch (e) {
        if (e instanceof Error && e.message.startsWith("Claude")) throw e;
      }
    }
  }
  if (stop === "refusal") throw new Error("Claude declined to build this website.");
  return text;
}

function extractHtml(raw: string): string {
  const fence = raw.match(/```(?:html)?\s*([\s\S]*?)```/i);
  let html = (fence?.[1] ?? raw).trim();
  const start = html.search(/<!doctype html|<html/i);
  if (start > 0) html = html.slice(start);
  if (!/<html/i.test(html)) throw new Error("Claude did not return a web page. Try again.");
  return html;
}

async function setRow(supabase: any, id: string, patch: Record<string, string | null>) {
  await supabase.from("websites").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
}

export const startWebsite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ topic: z.string().min(3).max(2000) }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("websites")
      .insert({ user_id: context.userId, topic: data.topic, status: "planning" })
      .select("id")
      .single();
    if (error || !row) throw new Error(error?.message ?? "Could not start.");
    return { id: row.id };
  });

export const writePrd = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const sb = context.supabase;
    const { data: row } = await sb.from("websites").select("topic").eq("id", data.id).single();
    if (!row) throw new Error("Website not found.");
    const { data: brand } = await sb.from("brand_profiles").select("*").eq("user_id", context.userId).maybeSingle();
    try {
      const prd = await callGateway({
        userId: context.userId,
        model: "openai/gpt-6-astra",
        system:
          "You are a senior product manager and web designer. Research the topic in your head and write a clear, complete PRD for a one-page marketing/info website. Include: Title line (first line as '# Title'), goal and audience, sections in order with the exact real copy for each (headlines, text, list items, FAQs), visual direction (color palette hex, fonts from Google Fonts, mood), interactions (mobile menu, smooth scroll, contact form that shows a thank-you message), and SEO title/description. Markdown only, under 1200 words. Never invent fake reviews with real names.",
        input: `Topic: ${row.topic}\n${brand?.business_name ? `Business: ${brand.business_name} (${brand.niche ?? ""}), tone ${brand.tone}, language ${brand.language}` : ""}`,
      });
      const title = prd.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? row.topic.slice(0, 60);
      await setRow(sb, data.id, { prd, title, status: "coding", error: null });
      return { prd, title };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "PRD failed";
      await setRow(sb, data.id, { status: "failed", error: msg });
      throw new Error(msg);
    }
  });

export const buildWebsite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), prd: z.string().max(20000).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const sb = context.supabase;
    const { data: row } = await sb.from("websites").select("prd").eq("id", data.id).single();
    const prd = data.prd ?? row?.prd;
    if (!prd) throw new Error("No PRD yet.");
    await setRow(sb, data.id, { prd, status: "coding", error: null });
    try {
      const raw = await callClaude(
        "You are an expert front-end engineer. Build the website described in the PRD as ONE complete, self-contained index.html: semantic HTML, all CSS in a <style> tag, all JS in a <script> tag, Google Fonts via <link>, fully responsive, polished modern design following the PRD's visual direction, accessible. Images: use https://images.unsplash.com/ or https://picsum.photos URLs. No external JS frameworks. Output only the HTML inside a single ```html code block.",
        `PRD:\n\n${prd}`,
        context.userId,
      );
      const html = extractHtml(raw);
      await setRow(sb, data.id, { html, status: "done", error: null });
      return { ok: true };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Build failed";
      await setRow(sb, data.id, { status: "failed", error: msg });
      throw new Error(msg);
    }
  });
