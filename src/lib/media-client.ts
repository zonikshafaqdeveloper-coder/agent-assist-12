// Browser-side media helpers: signed URLs, uploads and JPEG conversion
// (Instagram feed posts must be JPEG).
import { supabase } from "@/integrations/supabase/client";

export type MediaAsset = {
  id: string;
  storage_path: string;
  kind: string;
  source: string | null;
  prompt: string | null;
  mime: string | null;
  width: number | null;
  height: number | null;
  alt_text: string | null;
  tags: string[];
  created_at: string;
};

export async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  const id = data.user?.id;
  if (!id) throw new Error("Please sign in again.");
  return id;
}

export async function listAssets(): Promise<Array<MediaAsset & { url: string }>> {
  const { data, error } = await supabase
    .from("media_assets")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw new Error(error.message);
  const assets = (data ?? []) as unknown as MediaAsset[];
  const withUrls = await Promise.all(
    assets.map(async (asset) => {
      const { data: signed } = await supabase.storage
        .from("media")
        .createSignedUrl(asset.storage_path, 3600);
      return { ...asset, url: signed?.signedUrl ?? "" };
    }),
  );
  return withUrls;
}

export async function signedUrlFor(path: string): Promise<string> {
  const { data } = await supabase.storage.from("media").createSignedUrl(path, 3600);
  return data?.signedUrl ?? "";
}

async function imageSize(file: Blob): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read that image."));
      el.src = url;
    });
    return { width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadOwnFile(file: File): Promise<string> {
  const uid = await currentUserId();
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `${uid}/${crypto.randomUUID()}-${safe}`;
  const { error } = await supabase.storage
    .from("media")
    .upload(path, file, { contentType: file.type || "application/octet-stream" });
  if (error) throw new Error(error.message);

  let size = { width: 0, height: 0 };
  if (file.type.startsWith("image/")) {
    try {
      size = await imageSize(file);
    } catch {
      /* size is optional */
    }
  }

  const { data, error: rowError } = await supabase
    .from("media_assets")
    .insert({
      user_id: uid,
      storage_path: path,
      kind: file.type.startsWith("video") ? "video" : "image",
      source: "upload",
      mime: file.type,
      width: size.width || null,
      height: size.height || null,
    })
    .select("id")
    .single();
  if (rowError || !data) throw new Error(rowError?.message ?? "Could not save the file.");
  return data.id as string;
}

/**
 * Makes an Instagram-ready JPEG copy of an asset: converts to JPEG and pads or
 * crops to a 4:5 - 1.91:1 safe ratio when needed.
 */
export async function prepareForInstagram(asset: MediaAsset & { url: string }): Promise<string> {
  const uid = await currentUserId();
  const res = await fetch(asset.url);
  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob);

  let { width, height } = bitmap;
  const ratio = width / height;
  const target = Math.min(Math.max(ratio, 0.8), 1.91);
  if (Math.abs(target - ratio) > 0.001) {
    if (target > ratio) height = Math.round(width / target);
    else width = Math.round(height * target);
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser could not convert that image.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  const offsetX = (width - bitmap.width) / 2;
  const offsetY = (height - bitmap.height) / 2;
  ctx.drawImage(bitmap, offsetX, offsetY);

  const jpeg = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Conversion failed."))), "image/jpeg", 0.92),
  );

  const path = `${uid}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage
    .from("media")
    .upload(path, jpeg, { contentType: "image/jpeg" });
  if (error) throw new Error(error.message);

  const { data, error: rowError } = await supabase
    .from("media_assets")
    .insert({
      user_id: uid,
      storage_path: path,
      kind: "image",
      source: asset.source ?? "upload",
      prompt: asset.prompt,
      mime: "image/jpeg",
      width,
      height,
      tags: ["instagram-ready"],
    })
    .select("id")
    .single();
  if (rowError || !data) throw new Error(rowError?.message ?? "Could not save the JPEG.");
  return data.id as string;
}

export async function deleteAsset(asset: MediaAsset): Promise<void> {
  await supabase.storage.from("media").remove([asset.storage_path]);
  const { error } = await supabase.from("media_assets").delete().eq("id", asset.id);
  if (error) throw new Error(error.message);
}

export async function saveTags(id: string, tags: string[]): Promise<void> {
  const { error } = await supabase.from("media_assets").update({ tags }).eq("id", id);
  if (error) throw new Error(error.message);
}
