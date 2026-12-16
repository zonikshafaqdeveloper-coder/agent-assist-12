// The extension reports command outcomes here; the web app sees them via Realtime.
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { authenticateDevice, json, preflight } from "@/lib/extension.server";

const bodySchema = z.object({
  command_id: z.string().uuid(),
  status: z.enum(["done", "failed", "cancelled"]),
  result: z.unknown().optional(),
  error: z.string().max(4000).optional(),
  log: z
    .object({ action: z.string().max(60), domain: z.string().max(200).optional() })
    .optional(),
});

export const Route = createFileRoute("/api/public/extension/result")({
  server: {
    handlers: {
      OPTIONS: () => preflight(),
      POST: async ({ request }) => {
        const device = await authenticateDevice(request);
        if (!device) return json({ error: "unauthorized" }, 401);

        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return json({ error: "invalid_request" }, 400);

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        const { data: command } = await supabaseAdmin
          .from("browser_commands")
          .select("id,task_id,action,status")
          .eq("id", parsed.data.command_id)
          .eq("device_id", device.id)
          .maybeSingle();
        if (!command) return json({ error: "not_found" }, 404);
        if (command.status !== "running") return json({ ok: true, ignored: true });

        const { data: updated } = await supabaseAdmin
          .from("browser_commands")
          .update({
            status: parsed.data.status,
            result: (parsed.data.result ?? null) as never,
            error: parsed.data.error ?? null,
            finished_at: new Date().toISOString(),
          })
          .eq("id", command.id)
          .eq("status", "running")
          .select("id")
          .maybeSingle();
        if (!updated) return json({ ok: true, ignored: true });

        // Action log only — never the typed values.
        await supabaseAdmin.from("agent_logs").insert({
          user_id: device.user_id,
          task_id: command.task_id,
          level: parsed.data.status === "failed" ? "warn" : "info",
          message: `browser: ${command.action} on ${parsed.data.log?.domain ?? "unknown"} — ${parsed.data.status}`,
        });

        return json({ ok: true });
      },
    },
  },
});
