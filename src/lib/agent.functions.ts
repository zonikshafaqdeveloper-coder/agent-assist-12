import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { runVisionLoop, PENDING_PREFIX } from "./browser.functions";

import { callGateway, type JsonSchema } from "./gateway";

const PLAN_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "steps"],
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    steps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "detail", "tool", "needs_approval"],
        properties: {
          title: { type: "string" },
          detail: { type: "string" },
          tool: {
            type: "string",
            enum: [
              "reasoning",
              "write_content",
              "generate_image",
              "browser",
              "instagram",
              "gmail",
              "google_maps",
              "storage",
            ],
          },
          needs_approval: { type: "boolean" },
        },
      },
    },
  },
};

const CAPABILITIES = `You are a REAL agent, not a demo. You control the user's real logged-in Chrome through the paired extension (tool "browser": open any website, search Google, read pages, click, type, scroll, download, upload). 
RULES for choosing tools:
- ANY step that needs live/real information from the internet (search, research, prices, news, finding businesses, checking a website, reading a page, comparing products) MUST use tool "browser" and say in detail which site/search to open, e.g. "Open google.com and search 'dentists in Panvel', read the top results". Never use reasoning/write_content to invent facts that should be looked up.
- Anything on Gmail, Google Maps, Instagram, ChatGPT, Gemini, Claude, Facebook, JustDial, or any other website → tool "browser".
- If the user names a website or app (ChatGPT, Gemini, Claude, Instagram, LinkedIn, YouTube, Facebook, X, Gmail...), do the work ON THAT SITE with tool "browser" — e.g. "make a poster on Gemini" = browser step "Use ai_chat on Gemini to generate the poster and save the images"; "post on Instagram" = browser step "Post the saved images on Instagram with instagram_post (caption included), then instagram_share" (needs_approval true); LinkedIn/YouTube = browser step "Open the site, create a post, upload the saved images, write the text, then Post" (needs_approval true).
- Keep a site's whole flow in ONE browser step (open → upload → caption → post), not split into many tiny steps.
- generate_image = create pictures with the built-in AI (only when no site was named). instagram = prepare an Instagram draft in the app calendar (only when the user did NOT ask to post through the browser).
- write_content = write final text (captions, emails, reports) using results gathered by earlier browser steps.
- reasoning = only pure thinking/summarising with no outside info.
Most real-world tasks should start with one or more browser steps. Do exactly what the user asked — no extra fake steps.
Any step that publishes, sends, posts, submits or emails anything MUST have needs_approval = true.`;

async function loadContext(
  supabase: { from: (t: string) => any },
  userId: string,
): Promise<{
  model: string;
  autoApprove: boolean;
  killSwitch: boolean;
  brand: string;
  maxSteps: number;
  autopilotMode: boolean;
}> {
  const [{ data: settings }, { data: brand }] = await Promise.all([
    supabase.from("agent_settings").select("*").eq("user_id", userId).maybeSingle(),
    supabase.from("brand_profiles").select("*").eq("user_id", userId).maybeSingle(),
  ]);

  const brandText = brand
    ? `Business: ${brand.business_name ?? "not set"}. Niche: ${brand.niche ?? "not set"}. Tone: ${
        brand.tone ?? "friendly"
      }. Language: ${brand.language ?? "English"}. Default hashtags: ${brand.default_hashtags ?? "none"}.`
    : "No brand profile set yet.";

  return {
    model: settings?.model ?? "openai/gpt-6-astra",
    autoApprove: Boolean(settings?.auto_approve),
    killSwitch: Boolean(settings?.kill_switch),
    brand: brandText,
    maxSteps: Number(settings?.max_steps ?? 40),
    autopilotMode: settings?.autopilot_mode ?? true,
  };
}

export const createTaskWithPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { prompt: string }) => {
    const prompt = input?.prompt?.trim();
    if (!prompt) throw new Error("Describe the task first.");
    return { prompt: prompt.slice(0, 4000) };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const ctx = await loadContext(supabase, userId);
    if (ctx.killSwitch) throw new Error("The kill switch is on. Turn it off in Settings to run tasks.");

    const raw = await callGateway({
      userId,
      model: ctx.model,
      system: `You are AutoPilot Agent, a personal AI operator. Turn the user's plain-language task into a concrete, ordered plan of 2-7 steps. Keep every step a single concrete action with a short title and one-sentence detail. ${CAPABILITIES} Brand context: ${ctx.brand}`,
      input: data.prompt,
      schema: { name: "task_plan", schema: PLAN_SCHEMA },
    });

    let plan: {
      title: string;
      summary: string;
      steps: Array<{ title: string; detail: string; tool: string; needs_approval: boolean }>;
    };
    try {
      plan = JSON.parse(raw);
    } catch {
      throw new Error("The agent could not build a plan for that. Try rephrasing the task.");
    }

    const { data: task, error } = await supabase
      .from("tasks")
      .insert({
        user_id: userId,
        title: plan.title.slice(0, 160),
        prompt: data.prompt,
        summary: plan.summary,
        status: "planned",
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    const steps = plan.steps.slice(0, 12).map((step, index) => ({
      task_id: task.id,
      user_id: userId,
      step_index: index,
      title: step.title.slice(0, 200),
      detail: step.detail,
      tool: step.tool,
      needs_approval: step.needs_approval,
      status: "pending",
    }));
    if (steps.length) {
      const { error: stepError } = await supabase.from("task_steps").insert(steps);
      if (stepError) throw new Error(stepError.message);
    }

    await supabase.from("agent_logs").insert({
      user_id: userId,
      task_id: task.id,
      message: `Planned ${steps.length} steps for "${plan.title}"`,
    });

    return { taskId: task.id as string };
  });

// Gmail / Google Maps run through the real browser until their APIs are connected.
const BLOCKED: Record<string, string> = {};
const BROWSER_TOOLS = new Set(["browser", "gmail", "google_maps"]);

export const executeStep = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { stepId: string }) => {
    if (!input?.stepId) throw new Error("Missing step.");
    return { stepId: input.stepId };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const ctx = await loadContext(supabase, userId);
    if (ctx.killSwitch) throw new Error("The kill switch is on. Turn it off in Settings to run tasks.");

    const { data: step, error } = await supabase
      .from("task_steps")
      .select("*")
      .eq("id", data.stepId)
      .single();
    if (error || !step) throw new Error("Step not found.");

    const { data: task } = await supabase.from("tasks").select("*").eq("id", step.task_id).single();
    if (task?.status === "paused" || task?.status === "stopped") {
      return { status: step.status as string, result: step.result as string | null };
    }

    const { data: claimedStep, error: claimError } = await supabase
      .from("task_steps")
      .update({ status: "running", updated_at: new Date().toISOString() })
      .eq("id", step.id)
      .in("status", ["pending", "failed"])
      .select("id")
      .maybeSingle();

    if (claimError) throw new Error(claimError.message);
    if (!claimedStep) {
      const { data: current } = await supabase.from("task_steps").select("status,result").eq("id", step.id).maybeSingle();
      return { status: current?.status as string, result: current?.result as string | null };
    }
    await supabase.from("tasks").update({ status: "running" }).eq("id", step.task_id);

    const blockedReason = BLOCKED[step.tool as string];
    if (blockedReason) {
      await supabase
        .from("task_steps")
        .update({
          status: "blocked",
          result: blockedReason,
          logs: `tool: ${step.tool} — not available yet`,
          updated_at: new Date().toISOString(),
        })
        .eq("id", step.id);
      await supabase.from("agent_logs").insert({
        user_id: userId,
        task_id: step.task_id,
        level: "warn",
        message: `Step "${step.title}" blocked: ${blockedReason}`,
      });
      return { status: "blocked", result: blockedReason };
    }

    const { data: prior } = await supabase
      .from("task_steps")
      .select("title,result")
      .eq("task_id", step.task_id)
      .lt("step_index", step.step_index)
      .order("step_index");

    const history = (prior ?? [])
      .filter((p: { result: string | null }) => p.result)
      .map((p: { title: string; result: string | null }) => `- ${p.title}: ${p.result}`)
      .join("\n");

    // Browser steps run the vision loop against the paired Chrome extension.
    if (BROWSER_TOOLS.has(step.tool as string)) {
      let loop: Awaited<ReturnType<typeof runVisionLoop>>;
      try {
        loop = await runVisionLoop({
          supabase,
          userId,
          callGateway: (o) => callGateway({ ...o, userId }),
          model: ctx.model,
          brand: ctx.brand,
          goal: `Overall task: ${task?.prompt ?? ""}\nThis step: ${step.title}. ${step.detail ?? ""}\n\nResults so far:\n${history || "none"}`,
          taskId: step.task_id,
          stepId: step.id,
          maxSteps: ctx.maxSteps,
          autoApprove: ctx.autoApprove,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Browser step failed unexpectedly.";
        await supabase
          .from("task_steps")
          .update({ status: "failed", logs: message, updated_at: new Date().toISOString() })
          .eq("id", step.id);
        await supabase.from("agent_logs").insert({
          user_id: userId,
          task_id: step.task_id,
          level: "error",
          message: `Browser step "${step.title}" failed: ${message}`,
        });
        throw error;
      }

      if (loop.status !== "awaiting_approval") {
        const { data: latestTask } = await supabase
          .from("tasks")
          .select("status")
          .eq("id", step.task_id)
          .maybeSingle();
        await supabase
          .from("task_steps")
          .update({
            status:
              (latestTask?.status === "paused" || latestTask?.status === "stopped") && loop.status === "failed"
                ? "pending"
                : loop.status,
            result: loop.transcript,
            logs:
              latestTask?.status === "paused" || latestTask?.status === "stopped"
                ? `browser: task ${latestTask.status} by user`
                : "tool: browser",
            updated_at: new Date().toISOString(),
          })
          .eq("id", step.id);
      }

      await supabase.from("agent_logs").insert({
        user_id: userId,
        task_id: step.task_id,
        level: loop.status === "failed" ? "warn" : "info",
        message: `Browser step "${step.title}" → ${loop.status}`,
      });

      return { status: loop.status, result: loop.transcript };
    }

    // Picture steps: generate images and save them to the media library.
    if (step.tool === "generate_image" || step.tool === "storage") {
      try {
        const { generateAndStore } = await import("./images.functions");
        const { data: settings } = await supabase
          .from("agent_settings")
          .select("image_provider")
          .eq("user_id", userId)
          .maybeSingle();
        const made = await generateAndStore({
          supabase,
          userId,
          model: ctx.model,
          imageProvider: settings?.image_provider ?? "auto",
          request: `${step.title}. ${step.detail ?? ""} (overall task: ${task?.prompt ?? ""})`,
          count: 2,
          size: "portrait",
          taskId: step.task_id,
        });
        const summary = `Created ${made.assets.length} image(s) in your Media Library.\nPrompt used: ${made.prompt}`;
        await supabase
          .from("task_steps")
          .update({
            status: "done",
            result: summary,
            screenshot_url: made.assets[0]?.url ?? null,
            logs: `tool: image (${made.provider})`,
            updated_at: new Date().toISOString(),
          })
          .eq("id", step.id);
        return { status: "done", result: summary };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Image generation failed.";
        await supabase
          .from("task_steps")
          .update({ status: "failed", logs: message, updated_at: new Date().toISOString() })
          .eq("id", step.id);
        throw error;
      }
    }

    // Instagram steps: build a draft post and hand it to you for approval.
    if (step.tool === "instagram") {
      const { writeCaptionFor } = await import("./caption.functions");
      const caption = await writeCaptionFor({
        supabase,
        userId,
        model: ctx.model,
        context: `${task?.prompt ?? ""}\nStep: ${step.title}. ${step.detail ?? ""}`,
      });
      const { data: media } = await supabase
        .from("media_assets")
        .select("id")
        .eq("user_id", userId)
        .eq("task_id", step.task_id)
        .order("created_at", { ascending: true })
        .limit(10);
      const mediaIds = (media ?? []).map((m: { id: string }) => m.id);

      const { data: post } = await supabase
        .from("scheduled_posts")
        .insert({
          user_id: userId,
          task_id: step.task_id,
          type: mediaIds.length > 1 ? "carousel" : "image",
          media_ids: mediaIds,
          caption: [caption.hook, caption.body, caption.cta].filter(Boolean).join("\n\n"),
          hashtags: caption.hashtags.join(" "),
          alt_text: caption.alt_text,
          status: "awaiting_approval",
        })
        .select("id")
        .single();

      const preview = `A post is ready in your Calendar for approval (${mediaIds.length} image(s)).\n\n${caption.caption}`;
      await supabase
        .from("task_steps")
        .update({
          status: "awaiting_approval",
          preview,
          result: preview,
          logs: `tool: instagram (post ${post?.id ?? "draft"})`,
          updated_at: new Date().toISOString(),
        })
        .eq("id", step.id);
      return { status: "awaiting_approval", result: preview };
    }

    let output: string;
    try {
      output = await callGateway({
        userId,
        model: ctx.model,
        system: `You are AutoPilot Agent executing ONE step of a task. Produce the finished deliverable for this step only — real, usable content, no placeholders and no meta commentary. Keep it tight and formatted for reading in a panel. Brand context: ${ctx.brand}`,
        input: `Overall task: ${task?.prompt ?? ""}\n\nStep: ${step.title}\nDetail: ${step.detail ?? ""}\n\nResults so far:\n${history || "none"}`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      await supabase
        .from("task_steps")
        .update({ status: "failed", logs: message, updated_at: new Date().toISOString() })
        .eq("id", step.id);
      await supabase.from("agent_logs").insert({
        user_id: userId,
        task_id: step.task_id,
        level: "error",
        message: `Step "${step.title}" failed: ${message}`,
      });
      throw err;
    }

    const needsApproval = Boolean(step.needs_approval) && !ctx.autoApprove;
    await supabase
      .from("task_steps")
      .update({
        status: needsApproval ? "awaiting_approval" : "done",
        result: output,
        preview: needsApproval ? output : null,
        logs: `tool: ${step.tool}`,
        updated_at: new Date().toISOString(),
      })
      .eq("id", step.id);

    await supabase.from("agent_logs").insert({
      user_id: userId,
      task_id: step.task_id,
      message: needsApproval
        ? `Step "${step.title}" is waiting for your approval`
        : `Step "${step.title}" completed`,
    });

    return { status: needsApproval ? "awaiting_approval" : "done", result: output };
  });

export const resolveApproval = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { stepId: string; approve: boolean; editedPreview?: string }) => {
    if (!input?.stepId) throw new Error("Missing step.");
    return {
      stepId: input.stepId,
      approve: Boolean(input.approve),
      editedPreview: input.editedPreview ?? null,
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    // Browser step paused before a final click (Share / Post / Send):
    // approving runs that exact click in your Chrome, then keeps going.
    const { data: stepRow } = await supabase
      .from("task_steps")
      .select("*")
      .eq("id", data.stepId)
      .eq("user_id", userId)
      .maybeSingle();
    const logs = String(stepRow?.logs ?? "");
    if (stepRow && logs.startsWith(PENDING_PREFIX)) {
      if (!data.approve) {
        await supabase
          .from("task_steps")
          .update({ status: "pending", preview: null, result: null, logs: "browser: you said redo", updated_at: new Date().toISOString() })
          .eq("id", stepRow.id);
        return { ok: true, status: "pending" };
      }
      let pending: { action: string; params: Record<string, unknown>; lines: string[] };
      try {
        pending = JSON.parse(logs.slice(PENDING_PREFIX.length));
      } catch {
        throw new Error("Could not read the approved action. Run the step again.");
      }
      const ctx = await loadContext(supabase, userId);
      if (ctx.killSwitch) throw new Error("The kill switch is on. Turn it off in Settings to run tasks.");
      await supabase.from("agent_logs").insert({
        user_id: userId,
        task_id: stepRow.task_id,
        message: `You approved: ${pending.action} in the browser`,
      });
      await supabase
        .from("task_steps")
        .update({ status: "running", preview: null, logs: "browser: approved, continuing", updated_at: new Date().toISOString() })
        .eq("id", stepRow.id);
      await supabase.from("tasks").update({ status: "running" }).eq("id", stepRow.task_id);
      const { data: task } = await supabase.from("tasks").select("prompt").eq("id", stepRow.task_id).single();
      const loop = await runVisionLoop({
        supabase,
        userId,
        callGateway: (o) => callGateway({ ...o, userId }),
        model: ctx.model,
        brand: ctx.brand,
        goal: `Overall task: ${task?.prompt ?? ""}\nThis step: ${stepRow.title}. ${stepRow.detail ?? ""}`,
        taskId: stepRow.task_id,
        stepId: stepRow.id,
        maxSteps: ctx.maxSteps,
        autoApprove: ctx.autoApprove,
        approvedAction: { action: pending.action, params: pending.params ?? {} },
        priorLines: [...(pending.lines ?? []), "(you approved the next action)"],
      });
      if (loop.status !== "awaiting_approval") {
        await supabase
          .from("task_steps")
          .update({ status: loop.status, result: loop.transcript, logs: "tool: browser", updated_at: new Date().toISOString() })
          .eq("id", stepRow.id);
      }
      return { ok: true, status: loop.status as string };
    }

    const update: {
      status: string;
      preview: string | null;
      result?: string | null;
      updated_at: string;
    } = data.approve
      ? {
          status: "done",
          preview: null,
          updated_at: new Date().toISOString(),
          ...(data.editedPreview ? { result: data.editedPreview } : {}),
        }
      : { status: "pending", preview: null, result: null, updated_at: new Date().toISOString() };

    const { error } = await supabase
      .from("task_steps")
      .update(update)
      .eq("id", data.stepId)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
    return { ok: true, status: data.approve ? "done" : "pending" };
  });

export const updateStepPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { stepId: string; title: string; detail: string }) => {
    if (!input?.stepId) throw new Error("Missing step.");
    if (!input.title?.trim()) throw new Error("A step needs a title.");
    return { stepId: input.stepId, title: input.title.trim(), detail: input.detail ?? "" };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { error } = await supabase
      .from("task_steps")
      .update({
        title: data.title,
        detail: data.detail,
        status: "pending",
        result: null,
        preview: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.stepId)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
