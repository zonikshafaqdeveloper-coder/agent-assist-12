// Heartbeat + command poll. The extension calls this on a short interval from
// its offscreen document, which keeps the MV3 service worker's connection warm.
import { createFileRoute } from "@tanstack/react-router";
import { authenticateDevice, json, preflight, DEFAULT_WHITELIST } from "@/lib/extension.server";

export const Route = createFileRoute("/api/public/extension/sync")({
  server: {
    handlers: {
      OPTIONS: () => preflight(),
      POST: async ({ request }) => {
        const device = await authenticateDevice(request);
        if (!device) return json({ error: "unauthorized" }, 401);

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        await supabaseAdmin
          .from("extension_devices")
          .update({ last_seen: new Date().toISOString(), status: "connected" })
          .eq("id", device.id);

        const [{ data: settings }, { data: pending }] = await Promise.all([
          supabaseAdmin
            .from("agent_settings")
            .select("domain_whitelist,allow_clipboard,kill_switch")
            .eq("user_id", device.user_id)
            .maybeSingle(),
          supabaseAdmin
            .from("browser_commands")
            .select("id,action,params,task_id,step_id")
            .eq("device_id", device.id)
            .eq("status", "pending")
            .order("created_at")
            .limit(5),
        ]);

        const killSwitch = Boolean(settings?.kill_switch);
        const commands = killSwitch ? [] : (pending ?? []);

        if (commands.length) {
          await supabaseAdmin
            .from("browser_commands")
            .update({ status: "running" })
            .in(
              "id",
              commands.map((c) => c.id),
            );
        }

        return json({
          device_id: device.id,
          whitelist: settings?.domain_whitelist ?? DEFAULT_WHITELIST,
          allow_clipboard: Boolean(settings?.allow_clipboard),
          kill_switch: killSwitch,
          commands,
        });
      },
    },
  },
});
