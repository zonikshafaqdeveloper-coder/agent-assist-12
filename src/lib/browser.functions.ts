// Web-app side of the browser bridge: pairing codes, command dispatch with
// timeout, cancellation, and the vision loop that drives the extension.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const BROWSER_ACTIONS = [
  "open_url",
  "new_tab",
  "close_tab",
  "switch_tab",
  "list_tabs",
  "go_back",
  "go_forward",
  "reload",
  "wait_for_load",
  "get_page_snapshot",
  "read_page_text",
  "screenshot",
  "extract_elements",
  "find_text",
  "click",
  "type",
  "press_key",
  "hover",
  "select_option",
  "scroll",
  "drag_drop",
  "wait_for",
  "download_file",
  "capture_image",
  "upload_file_to_input",
  "paste_image_to_clipboard",
  "get_clipboard",
  "set_clipboard",
  "run_macro",
  "ai_chat",
  "capture_images",
  "instagram_post",
  "instagram_share",
  "linkedin_post",
  "linkedin_share",
] as const;

/** Slow actions get more time before the app gives up on the browser. */
const ACTION_TIMEOUTS: Record<string, number> = {
  ai_chat: 300_000,
  capture_images: 120_000,
  upload_file_to_input: 120_000,
  instagram_post: 180_000,
  instagram_share: 120_000,
  linkedin_post: 180_000,
  linkedin_share: 120_000,
  open_url: 45_000,
  new_tab: 45_000,
  wait_for: 40_000,
  wait_for_load: 40_000,
  type: 60_000,
};

/** Actions that change the outside world and always need the approval gate. */
const IRREVERSIBLE_MACROS = ["share", "post", "send", "publish"];
/** Built-in actions that always publish something. */
const ALWAYS_IRREVERSIBLE = new Set(["instagram_share", "linkedin_share"]);

type Supa = { from: (t: string) => any };

async function activeDevice(supabase: Supa, userId: string) {
  const { data } = await supabase
    .from("extension_devices")
    .select("id,device_name,last_seen,status")
    .eq("user_id", userId)
    .order("last_seen", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ?? null;
}

function isOnline(lastSeen: string | null): boolean {
  if (!lastSeen) return false;
  return Date.now() - new Date(lastSeen).getTime() < 70_000;
}

export const generatePairingCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
    const { error } = await supabase
      .from("extension_pairings")
      .insert({ user_id: userId, code, expires_at: expiresAt });
    if (error) throw new Error(error.message);
    return { code, expiresAt };
  });

export const getExtensionStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const device = await activeDevice(context.supabase, context.userId);
    return {
      paired: Boolean(device),
      online: isOnline(device?.last_seen ?? null),
      deviceId: (device?.id as string) ?? null,
      deviceName: (device?.device_name as string) ?? null,
      lastSeen: (device?.last_seen as string) ?? null,
    };
  });

export const unpairExtension = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    await supabase.from("extension_devices").delete().eq("user_id", userId);
    return { ok: true };
  });

/** Cancels every command still queued or running for this user. */
export const emergencyStop = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    await supabase
      .from("browser_commands")
      .update({ status: "cancelled", finished_at: new Date().toISOString() })
      .eq("user_id", userId)
      .in("status", ["pending", "running"]);
    await supabase
      .from("tasks")
      .update({ status: "stopped" })
      .eq("user_id", userId)
      .in("status", ["running", "planning"]);
    return { ok: true };
  });

async function dispatch(
  supabase: Supa,
  userId: string,
  deviceId: string,
  action: string,
  params: Record<string, unknown>,
  opts: { taskId?: string | null; stepId?: string | null; timeoutMs?: number } = {},
): Promise<{ status: string; result: Record<string, unknown>; error: string | null }> {
  const { data: command, error } = await supabase
    .from("browser_commands")
    .insert({
      user_id: userId,
      device_id: deviceId,
      task_id: opts.taskId ?? null,
      step_id: opts.stepId ?? null,
      action,
      params,
      status: "pending",
    })
    .select("id")
    .single();
  if (error || !command) throw new Error(error?.message ?? "Could not queue the command.");

  const timeout = opts.timeoutMs ?? 30_000;
  const deadline = Date.now() + timeout;

  for (;;) {
    await new Promise((r) => setTimeout(r, 400));
    const { data: row } = await supabase
      .from("browser_commands")
      .select("status,result,error")
      .eq("id", command.id)
      .single();
    if (row && ["done", "failed", "cancelled"].includes(row.status)) {
      const result =
        row.result && typeof row.result === "object" && !Array.isArray(row.result)
          ? (row.result as Record<string, unknown>)
          : {};
      return { status: row.status, result, error: row.error ?? null };
    }
    if (Date.now() > deadline) {
      await supabase
        .from("browser_commands")
        .update({
          status: "failed",
          error: "timeout",
          finished_at: new Date().toISOString(),
        })
        .eq("id", command.id);
      return { status: "failed", result: {}, error: "The browser did not answer in time." };
    }
  }
}

/** One-off command, used by the Test Browser Control page. */
export const runBrowserCommand = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { action: string; params?: Record<string, unknown> }) => {
    if (!input?.action || !(BROWSER_ACTIONS as readonly string[]).includes(input.action)) {
      throw new Error("Unknown browser action.");
    }
    return { action: input.action, params: input.params ?? {} };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: settings } = await supabase
      .from("agent_settings")
      .select("kill_switch")
      .eq("user_id", userId)
      .maybeSingle();
    if (settings?.kill_switch) throw new Error("The kill switch is on. Turn it off in Settings.");

    const device = await activeDevice(supabase, userId);
    if (!device) throw new Error("No paired browser yet. Pair the Chrome extension first.");
    if (!isOnline(device.last_seen)) throw new Error("Your browser extension is offline.");

    const outcome = await dispatch(supabase, userId, device.id, data.action, data.params);
    // The result shape varies per action, so it travels as JSON text.
    return {
      status: outcome.status,
      error: outcome.error,
      resultJson: JSON.stringify(outcome.result ?? {}),
    };
  });

/* ------------------------------------------------------------------ */
/* Vision loop                                                         */
/* ------------------------------------------------------------------ */

const NEXT_ACTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["thought", "action", "params", "irreversible", "done", "summary"],
  properties: {
    thought: { type: "string" },
    action: { type: "string", enum: [...BROWSER_ACTIONS, "finish"] },
    params: { type: "string", description: "JSON object of parameters for the action" },
    irreversible: { type: "boolean" },
    done: { type: "boolean" },
    summary: { type: "string" },
  },
} as const;

type GatewayCall = (options: {
  model: string;
  system: string;
  input: string;
  schema?: { name: string; schema: Record<string, unknown> };
}) => Promise<string>;

/**
 * Runs the screenshot → decide → act loop for one task step. Returns a
 * transcript plus whether it stopped for approval.
 */
export async function runVisionLoop(args: {
  supabase: Supa;
  userId: string;
  callGateway: GatewayCall;
  model: string;
  brand: string;
  goal: string;
  taskId: string;
  stepId: string;
  maxSteps: number;
  autoApprove: boolean;
  /** Action you already approved — run it first, then keep going. */
  approvedAction?: { action: string; params: Record<string, unknown> } | null;
  priorLines?: string[];
}): Promise<{ status: "done" | "awaiting_approval" | "failed"; transcript: string }> {
  const { supabase, userId } = args;
  const device = await activeDevice(supabase, userId);
  if (!device) {
    return { status: "failed", transcript: "No paired browser. Pair the Chrome extension first." };
  }
  if (!isOnline(device.last_seen)) {
    return { status: "failed", transcript: "Your browser extension is offline." };
  }

  const lines: string[] = [...(args.priorLines ?? [])];
  let lastObservation = "No page opened yet (or unknown). Start by opening the site you need.";
  let pendingApproved = args.approvedAction ?? null;
  let failStreak = 0;
  let lastFailSig = "";
  // After a post/share/send we refuse the first "done" until the page proves it.
  let mustVerify = false;
  let verifyNudges = 0;

  for (let i = 0; i < Math.max(1, args.maxSteps); i++) {
    const { data: task } = await supabase.from("tasks").select("status").eq("id", args.taskId).single();
    if (task?.status === "paused" || task?.status === "stopped") {
      lines.push("Stopped by you.");
      return { status: "failed", transcript: lines.join("\n") };
    }

    let decision: {
      thought: string;
      action: string;
      params: string;
      irreversible: boolean;
      done: boolean;
      summary: string;
    };
    let params: Record<string, unknown> = {};

    if (pendingApproved) {
      decision = {
        thought: "You approved this action.",
        action: pendingApproved.action,
        params: JSON.stringify(pendingApproved.params),
        irreversible: true,
        done: false,
        summary: "",
      };
      params = pendingApproved.params;
    } else {
      let raw: string;
      try {
        raw = await args.callGateway({
          model: args.model,
          system: VISION_SYSTEM + ` Brand context: ${args.brand}`,
          input: `GOAL:\n${args.goal}\n\nACTIONS DONE SO FAR (in this step):\n${lines.join("\n") || "none"}\n\nCURRENT PAGE / LAST RESULT:\n${lastObservation.slice(0, 14000)}`,
          schema: { name: "next_action", schema: NEXT_ACTION_SCHEMA as unknown as Record<string, unknown> },
        });
      } catch (err) {
        lines.push(`The AI could not decide the next move: ${err instanceof Error ? err.message : "error"}`);
        return { status: "failed", transcript: lines.join("\n") };
      }
      try {
        decision = JSON.parse(raw);
      } catch {
        lines.push("The agent could not decide the next browser action.");
        return { status: "failed", transcript: lines.join("\n") };
      }

      if (decision.done || decision.action === "finish") {
        if (mustVerify) {
          if (verifyNudges >= 2) {
            lines.push("Stopped: the last publish/send action could not be verified on the page. Check the site before retrying to avoid duplicates.");
            await finalScreenshot(supabase, userId, device.id, args);
            return { status: "failed", transcript: lines.join("\n") };
          }
          verifyNudges++;
          lines.push("Verifying that the last publish actually went out…");
          decision = {
            thought: "I must verify the publish before finishing.",
            action: "get_page_snapshot",
            params: "{}",
            irreversible: false,
            done: false,
            summary: "",
          };
        } else {
          lines.push(`Finished: ${decision.summary}`);
          await finalScreenshot(supabase, userId, device.id, args);
          return { status: "done", transcript: lines.join("\n") };
        }
      }

      try {
        params = decision.params ? JSON.parse(decision.params) : {};
      } catch {
        params = {};
      }

      const needsApproval =
        !args.autoApprove &&
        (decision.irreversible ||
          ALWAYS_IRREVERSIBLE.has(decision.action) ||
          (decision.action === "run_macro" &&
            IRREVERSIBLE_MACROS.some((m) => String(params["name"] ?? "").includes(m))));

      if (needsApproval) {
        await finalScreenshot(supabase, userId, device.id, args);
        const preview = `The agent is ready for the final click in your browser and needs your OK:\n\n• ${decision.thought}\n• Action: ${decision.action} ${JSON.stringify(params)}\n\nCheck the open tab in Chrome (and the screenshot). Approve to let it click, or Redo to stop.\n\nProgress so far:\n${lines.join("\n")}`;
        await supabase
          .from("task_steps")
          .update({
            status: "awaiting_approval",
            preview,
            logs: PENDING_PREFIX + JSON.stringify({ action: decision.action, params, lines }),
            updated_at: new Date().toISOString(),
          })
          .eq("id", args.stepId);
        return { status: "awaiting_approval", transcript: preview };
      }
    }
    const wasApproved = Boolean(pendingApproved);
    pendingApproved = null;

    const irreversibleAction =
      wasApproved ||
      ALWAYS_IRREVERSIBLE.has(decision.action) ||
      (decision.action === "run_macro" &&
        IRREVERSIBLE_MACROS.some((m) => String(params["name"] ?? "").includes(m)));

    const outcome = await dispatch(supabase, userId, device.id, decision.action, params, {
      taskId: args.taskId,
      stepId: args.stepId,
      timeoutMs: ACTION_TIMEOUTS[decision.action] ?? 30_000,
    });

    const resultText = describeResult(outcome.result);
    lines.push(
      `${lines.length + 1}. ${decision.action} ${shortParams(params)} → ${outcome.status}${
        outcome.error ? ` (${outcome.error.slice(0, 200)})` : ""
      }${keyFacts(outcome.result)}`,
    );
    if (irreversibleAction && outcome.status !== "done") {
      lines.push(
        "The publish/send result is uncertain. I stopped without retrying it; check the site before asking the agent to try again, to avoid a duplicate.",
      );
      await finalScreenshot(supabase, userId, device.id, args);
      return { status: "failed", transcript: lines.join("\n") };
    }
    let baseObservation =
      outcome.status === "done"
        ? `${decision.action} succeeded.\n${resultText}`
        : `${decision.action} FAILED: ${outcome.error ?? "failed"}\nTry a different ref/selector or approach.\n${resultText}`;
    if (irreversibleAction) {
      mustVerify = true;
      verifyNudges = 0;
      baseObservation +=
        "\nA POST/SHARE/SEND was attempted and its outcome may be uncertain. Before finishing or attempting it again, VERIFY on the page (get_page_snapshot or read_page_text) whether the new post/message is visible or a success confirmation is shown. Never repeat an uncertain publish/send action before checking.";
    } else if (decision.action === "get_page_snapshot" || decision.action === "read_page_text") {
      if (outcome.status === "done") mustVerify = false;
    }
    lastObservation = baseObservation;

    // Screenshots land on the step so the timeline can show them.
    const shot = (outcome.result as { screenshot_data_url?: string } | null)?.screenshot_data_url;
    if (shot) {
      await supabase
        .from("task_steps")
        .update({ screenshot_url: shot, updated_at: new Date().toISOString() })
        .eq("id", args.stepId);
    }

    if (outcome.status === "cancelled" || (outcome.error ?? "").startsWith("stopped_by_user")) {
      lines.push(
        "The browser add-on is stopped (STOP was pressed). Open the AutoPilot add-on in Chrome and press Resume agent, or start a new task.",
      );
      return { status: "failed", transcript: lines.join("\n") };
    }

    // Don't hammer the same failing action: give up after 3 identical failures in a row.
    if (outcome.status !== "done") {
      const sig = `${decision.action}:${outcome.error ?? ""}`;
      failStreak = sig === lastFailSig ? failStreak + 1 : 1;
      lastFailSig = sig;
      if (failStreak >= 3) {
        lines.push(`Stopped: "${decision.action}" failed 3 times in a row — ${outcome.error ?? "unknown error"}`);
        return { status: "failed", transcript: lines.join("\n") };
      }
    } else {
      failStreak = 0;
      lastFailSig = "";
    }

    // Short pause between actions (fast, still human-paced).
    await new Promise((r) => setTimeout(r, 100 + Math.random() * 150));
  }

  await finalScreenshot(supabase, userId, device.id, args);
  lines.push(`Reached the ${args.maxSteps}-step limit for this task.`);
  return { status: "failed", transcript: lines.join("\n") };
}

export const PENDING_PREFIX = "browser-pending:";

const VISION_SYSTEM = `You are a real browser agent driving the user's own, already logged-in Chrome through an extension. You see the page as a numbered list of elements: [ref] role "text". Pick ONE next action per turn. Clicks, typing and key presses are real (trusted) input, so they work on React sites.

ACTIONS (params is a JSON object encoded as a string):
- open_url {"url","new_tab":true}  — open a site. Use new_tab:true when moving to a different site.
- get_page_snapshot {} — refresh the element list.  read_page_text {"selector"?} — read visible text.
- click {"ref"} (or {"text"} or {"selector"} or {"x","y"})
- type {"ref","text","clear_first":true,"press_enter":false} — clicks the box, then types.
- press_key {"key":"Enter"|"Escape"|"Tab"|"ArrowDown"...,"modifiers":["ctrl"|"shift"|"meta"]}
- scroll {"direction":"down"|"up"}  wait_for {"ms":3000} or {"text"}
- ai_chat {"site":"chatgpt"|"gemini"|"claude","prompt","want_images":true|false} — BEST way to use ChatGPT/Gemini/Claude: opens it in a new tab, types and SENDS the prompt, waits for the full answer and saves any generated pictures to the Media Library. Returns reply_text and asset_ids.
- instagram_post {"asset_ids":[...],"caption"} — BEST way to post on Instagram: opens instagram.com (reuses an open tab), clicks Create → Post, uploads the pictures, presses Next twice and types the caption. Stops right before Share.
- instagram_share {} — clicks the final "Share" on Instagram and waits until Instagram confirms. ALWAYS irreversible=true.
- linkedin_post {"asset_ids":[...],"text"} — BEST way to post on LinkedIn: opens linkedin.com/feed (reuses an open tab), clicks "Start a post", attaches the pictures through the media picker, types the text. Stops right before Post.
- linkedin_share {} — clicks the final "Post" on LinkedIn and waits until the post is live. ALWAYS irreversible=true.
- capture_images {} — save the big pictures on the current page to the Media Library, returns asset_ids.
- upload_file_to_input {"asset_ids":[...],"ref"?} — attach Media Library pictures to the page's file input (finds the hidden input itself). Use after opening the site's upload / create dialog.
- download_file {"url"|"ref"}  list_tabs {}  switch_tab {"tab_id"}  go_back {}
- finish — set done=true with a summary of what was achieved (include links, asset ids, text found).

PLAYBOOKS (adapt if the UI differs — always trust the element list):
- Make a picture / poster with ChatGPT or Gemini: ai_chat with want_images:true and a detailed prompt. Then use the returned asset_ids. Never try to type into ChatGPT/Gemini/Claude by hand — use ai_chat.
- Instagram post: instagram_post {"asset_ids":[...],"caption":"..."} → instagram_share {} (irreversible=true) → finish. Only if instagram_post fails twice, do it by hand: click "Create" → "Post" → upload_file_to_input → click "Next" → click "Next" → type into "Write a caption..." → click "Share" (irreversible=true).
- LinkedIn post: linkedin_post {"asset_ids":[...],"text":"..."} (omit asset_ids for a text-only post) → linkedin_share {} (irreversible=true) → finish. Only if linkedin_post fails twice, do it by hand: click "Start a post" → click "Add media" → upload_file_to_input → click "Done" → type into the editor → click "Post" (irreversible=true).
- YouTube (studio.youtube.com): "Create" → "Upload videos" → upload_file_to_input → fill title/description → Next ×3 → choose visibility → "Publish"/"Save" (irreversible=true). For a community post: youtube.com/@channel/community → write → "Post" (irreversible=true).
- Facebook / X / others: find the composer, type, attach media with upload_file_to_input, final button is irreversible.
- Google search: open_url "https://www.google.com/search?q=..." then read_page_text.

RULES:
- NEVER finish early. The goal may have several parts (make pictures → download → post). Finish with done=true ONLY when EVERY part is verified done, and say what is still missing otherwise.
- After you post / share / send / publish / submit, do NOT finish yet: take get_page_snapshot (or read_page_text) and confirm the new post/message is actually visible on the page or a success confirmation is shown. If it is not there, it did NOT go out — fix it and try again. Include that confirmation in your finish summary.
- Images flow: ai_chat with want_images:true returns asset_ids (pictures already saved to the Media Library AND downloaded to the user's computer). To attach them anywhere, pass those same asset_ids to upload_file_to_input / instagram_post / linkedin_post. Never re-generate pictures that already exist.
- If the user is not logged in, or you see a CAPTCHA / 2FA / suspicious-activity screen, finish with done=true and explain they must handle it in that tab.
- Set irreversible=true ONLY on the final click that posts / shares / sends / publishes / submits.
- Do not repeat an action that just failed the same way — choose another ref, use {"text":...}, scroll, or take a fresh snapshot.
- Results from earlier task steps (like asset_ids) are given in the GOAL — reuse them; don't regenerate pictures that already exist.
- When the goal of THIS step is reached and verified, finish immediately.`;

type PageSnap = {
  url?: string;
  title?: string;
  interrupt?: string | null;
  elements?: Array<{ ref: number; role: string; text: string; placeholder?: string | null; type?: string | null; in_viewport?: boolean }>;
};

function formatPage(page: PageSnap | null | undefined): string {
  if (!page || typeof page !== "object") return "";
  const els = (page.elements ?? []).slice(0, 180).map((e) => {
    const bits = [`[${e.ref}] ${e.role}`];
    const text = (e.text ?? "").replace(/\s+/g, " ").slice(0, 80);
    if (text) bits.push(`"${text}"`);
    if (e.placeholder) bits.push(`placeholder="${e.placeholder.slice(0, 40)}"`);
    if (e.type && !["submit", "button"].includes(e.type)) bits.push(`type=${e.type}`);
    if (e.in_viewport === false) bits.push("(offscreen)");
    return bits.join(" ");
  });
  return `PAGE: ${page.title ?? ""} — ${page.url ?? ""}${page.interrupt ? `\n!! ${page.interrupt}` : ""}\nELEMENTS:\n${els.join("\n")}`;
}

function describeResult(result: Record<string, unknown>): string {
  const { page, retry_snapshot, screenshot_data_url, elements, ...rest } = result as Record<string, unknown> & {
    page?: PageSnap;
    retry_snapshot?: PageSnap;
    elements?: unknown;
  };
  void screenshot_data_url;
  const snap = (page ?? retry_snapshot ?? (elements ? (result as PageSnap) : null)) as PageSnap | null;
  const restText = JSON.stringify(
    Object.fromEntries(Object.entries(rest).filter(([k]) => !["url", "title", "interrupt"].includes(k))),
  ).slice(0, 5000);
  return `${restText !== "{}" ? `Result: ${restText}\n` : ""}${formatPage(snap) || (rest["url"] ? `PAGE: ${rest["title"] ?? ""} — ${rest["url"]}\n(call get_page_snapshot to see elements)` : "")}`;
}

function shortParams(params: Record<string, unknown>): string {
  const copy: Record<string, unknown> = { ...params };
  if (typeof copy["text"] === "string" && (copy["text"] as string).length > 40) copy["text"] = `${(copy["text"] as string).slice(0, 40)}…`;
  if (typeof copy["prompt"] === "string" && (copy["prompt"] as string).length > 60) copy["prompt"] = `${(copy["prompt"] as string).slice(0, 60)}…`;
  const out = JSON.stringify(copy);
  return out === "{}" ? "" : out.slice(0, 160);
}

/** Facts later steps need: picture ids, reply text, links. */
function keyFacts(result: Record<string, unknown>): string {
  const facts: string[] = [];
  const ids = result["asset_ids"];
  if (Array.isArray(ids) && ids.length) facts.push(`asset_ids=${JSON.stringify(ids)}`);
  if (typeof result["asset_id"] === "string") facts.push(`asset_id=${result["asset_id"]}`);
  if (typeof result["reply_text"] === "string" && result["reply_text"]) {
    facts.push(`reply: ${(result["reply_text"] as string).replace(/\s+/g, " ").slice(0, 400)}`);
  }
  if (typeof result["text"] === "string" && result["text"]) {
    facts.push(`text: ${(result["text"] as string).replace(/\s+/g, " ").slice(0, 600)}`);
  }
  return facts.length ? ` | ${facts.join(" | ")}` : "";
}

async function finalScreenshot(
  supabase: Supa,
  userId: string,
  deviceId: string,
  args: { taskId: string; stepId: string },
) {
  try {
    const shot = await dispatch(supabase, userId, deviceId, "screenshot", {}, {
      taskId: args.taskId,
      stepId: args.stepId,
      timeoutMs: 15_000,
    });
    const url = shot.result["screenshot_data_url"];
    if (typeof url === "string") {
      await supabase
        .from("task_steps")
        .update({ screenshot_url: url, updated_at: new Date().toISOString() })
        .eq("id", args.stepId);
    }
  } catch {
    /* screenshot is a nicety */
  }
}
