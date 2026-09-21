// Pairs the Chrome extension with a user account using a 6-digit code.
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { hashToken, newDeviceToken, json, preflight } from "@/lib/extension.server";

const bodySchema = z.object({
  code: z.string().regex(/^\d{6}$/),
  device_name: z.string().max(80).optional(),
});

export const Route = createFileRoute("/api/public/extension/pair")({
  server: {
    handlers: {
      OPTIONS: () => preflight(),
      POST: async ({ request }) => {
        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return json({ error: "invalid_request" }, 400);

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        const { data: pairing } = await supabaseAdmin
          .from("extension_pairings")
          .select("id,user_id,expires_at,used_at")
          .eq("code", parsed.data.code)
          .is("used_at", null)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!pairing || new Date(pairing.expires_at).getTime() < Date.now()) {
          return json({ error: "invalid_or_expired_code" }, 401);
        }

        const token = newDeviceToken();
        const { data: device, error } = await supabaseAdmin
          .from("extension_devices")
          .insert({
            user_id: pairing.user_id,
            device_name: parsed.data.device_name?.slice(0, 80) ?? "Chrome",
            token_hash: hashToken(token),
            status: "connected",
          })
          .select("id")
          .single();
        if (error || !device) return json({ error: "pairing_failed" }, 500);

        await supabaseAdmin
          .from("extension_pairings")
          .update({ used_at: new Date().toISOString() })
          .eq("id", pairing.id);

        await supabaseAdmin.from("agent_logs").insert({
          user_id: pairing.user_id,
          message: "Chrome extension paired",
        });

        return json({ device_id: device.id, token });
      },
    },
  },
});
