// Server-only helpers shared by the extension HTTP endpoints.
import { createHash, randomBytes } from "crypto";

export const DEFAULT_WHITELIST = ["*"];
  "chatgpt.com",
  "gemini.google.com",
  "claude.ai",
  "instagram.com",
  "mail.google.com",
  "google.com/maps",
  "facebook.com",
  "justdial.com",
];

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newDeviceToken(): string {
  return randomBytes(32).toString("hex");
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      // The extension calls these endpoints from its own origin-less context.
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type, x-device-token",
      "access-control-allow-methods": "POST, OPTIONS",
    },
  });
}

export function preflight(): Response {
  return json({ ok: true });
}

/** Resolves the device row from the X-Device-Token header, or null. */
export async function authenticateDevice(request: Request) {
  const token = request.headers.get("x-device-token");
  if (!token) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("extension_devices")
    .select("id,user_id,device_name,status")
    .eq("token_hash", hashToken(token))
    .maybeSingle();
  return data ?? null;
}
