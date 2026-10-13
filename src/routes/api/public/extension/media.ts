// Signed upload (capture_image) and signed download (upload_file_to_input) for
// media the extension moves in and out of the browser.
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { authenticateDevice, json, preflight } from "@/lib/extension.server";

const bodySchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("upload"),
    filename: z.string().max(200),
    content_type: z.string().max(100).default("image/png"),
    task_id: z.string().uuid().nullish(),
    source: z.string().max(120).optional(),
  }),
  z.object({ mode: z.literal("download"), asset_id: z.string().uuid() }),
]);

export const Route = createFileRoute("/api/public/extension/media")({
  server: {
    handlers: {
      OPTIONS: () => preflight(),
      POST: async ({ request }) => {
        const device = await authenticateDevice(request);
        if (!device) return json({ error: "unauthorized" }, 401);

        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return json({ error: "invalid_request" }, 400);

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        if (parsed.data.mode === "upload") {
          const safeName = parsed.data.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
          const path = `${device.user_id}/${crypto.randomUUID()}-${safeName}`;

          const { data: signed, error } = await supabaseAdmin.storage
            .from("media")
            .createSignedUploadUrl(path);
          if (error || !signed) return json({ error: "signing_failed" }, 500);

          const { data: asset, error: assetError } = await supabaseAdmin
            .from("media_assets")
            .insert({
              user_id: device.user_id,
              task_id: parsed.data.task_id ?? null,
              storage_path: path,
              kind: parsed.data.content_type.startsWith("video") ? "video" : "image",
              mime: parsed.data.content_type,
              source: parsed.data.source ?? "browser",
            })
            .select("id")
            .single();
          if (assetError || !asset) return json({ error: "asset_failed" }, 500);

          return json({ asset_id: asset.id, upload_url: signed.signedUrl, path, token: signed.token });
        }

        const { data: asset } = await supabaseAdmin
          .from("media_assets")
          .select("storage_path")
          .eq("id", parsed.data.asset_id)
          .eq("user_id", device.user_id)
          .maybeSingle();
        if (!asset) return json({ error: "not_found" }, 404);

        const { data: signed, error } = await supabaseAdmin.storage
          .from("media")
          .createSignedUrl(asset.storage_path, 300);
        if (error || !signed) return json({ error: "signing_failed" }, 500);

        const name = asset.storage_path.split("/").pop() ?? "file";
        return json({ download_url: signed.signedUrl, filename: name });
      },
    },
  },
});
