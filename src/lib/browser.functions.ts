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
] as const;

/** Actions that change the outside world and always need the approval gate. */
const IRREVERSIBLE_MACROS = ["share", "post", "send", "publish"];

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
    await new Promise((r) => setTimeout(r, 700));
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
}): Promise<{ status: "done" | "awaiting_approval" | "failed"; transcript: string }> {
  const { supabase, userId } = args;
  const device = await activeDevice(supabase, userId);
  if (!device) {
    return { status: "failed", transcript: "No paired browser. Pair the Chrome extension first." };
  }
  if (!isOnline(device.last_seen)) {
    return { status: "failed", transcript: "Your browser extension is offline." };
  }

  const lines: string[] = [];
  let lastObservation = "No page opened yet.";
  let failStreak = 0;
  let lastFailSig = "";

  for (let i = 0; i < Math.max(1, args.maxSteps); i++) {
    const { data: task } = await supabase.from("tasks").select("status").eq("id", args.taskId).single();
    if (task?.status === "paused" || task?.status === "stopped") {
      lines.push("Stopped by you.");
      return { status: "failed", transcript: lines.join("\n") };
    }

    const raw = await args.callGateway({
      model: args.model,
      system:
        `You control a real Chrome browser through a bridge extension. Decide the single next action to reach the goal. ` +
        `Act by element ref from the latest snapshot whenever possible. Set irreversible=true for anything that posts, shares, sends or publishes. ` +
        `Set done=true with a summary when the goal is reached or clearly impossible. params must be a JSON object encoded as a string. Brand context: ${args.brand}`,
      input: `Goal: ${args.goal}\n\nSteps so far:\n${lines.join("\n") || "none"}\n\nLatest observation:\n${lastObservation.slice(0, 12000)}`,
      schema: { name: "next_action", schema: NEXT_ACTION_SCHEMA as unknown as Record<string, unknown> },
    });

    let decision: {
      thought: string;
      action: string;
      params: string;
      irreversible: boolean;
      done: boolean;
      summary: string;
    };
    try {
      decision = JSON.parse(raw);
    } catch {
      lines.push("The agent could not decide the next browser action.");
      return { status: "failed", transcript: lines.join("\n") };
    }

    if (decision.done || decision.action === "finish") {
      lines.push(`Finished: ${decision.summary}`);
      return { status: "done", transcript: lines.join("\n") };
    }

    let params: Record<string, unknown> = {};
    try {
      params = decision.params ? JSON.parse(decision.params) : {};
    } catch {
      params = {};
    }

    const needsApproval =
      !args.autoApprove &&
      (decision.irreversible ||
        (decision.action === "run_macro" &&
          IRREVERSIBLE_MACROS.some((m) => String(params["name"] ?? "").includes(m))));

    if (needsApproval) {
      const preview = `The agent wants to do something irreversible in your browser:\n\n${decision.action} ${JSON.stringify(
        params,
        null,
        2,
      )}\n\nWhy: ${decision.thought}\n\nProgress so far:\n${lines.join("\n")}`;
      await supabase
        .from("task_steps")
        .update({
          status: "awaiting_approval",
          preview,
          logs: "browser: waiting for your approval",
          updated_at: new Date().toISOString(),
        })
        .eq("id", args.stepId);
      return { status: "awaiting_approval", transcript: preview };
    }

    const outcome = await dispatch(supabase, userId, device.id, decision.action, params, {
      taskId: args.taskId,
      stepId: args.stepId,
    });

    const resultText =
      outcome.status === "done"
        ? JSON.stringify(outcome.result).slice(0, 12000)
        : `ERROR: ${outcome.error ?? "failed"}`;
    lines.push(
      `${i + 1}. ${decision.action} → ${outcome.status}${outcome.error ? ` (${outcome.error.slice(0, 160)})` : ""}`,
    );
    lastObservation = `${decision.action} result:\n${resultText}`;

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

    // Human-like pacing between actions.
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 500));
  }

  lines.push(`Reached the ${args.maxSteps}-step limit for this task.`);
  return { status: "failed", transcript: lines.join("\n") };
}
