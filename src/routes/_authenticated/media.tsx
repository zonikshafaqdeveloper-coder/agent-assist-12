import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Download, Image as ImageIcon, Sparkles, Trash2, Upload, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createImages } from "@/lib/images.functions";
import { writeCaption } from "@/lib/caption.functions";
import { createDraftPost } from "@/lib/posts.functions";
import { deleteAsset, listAssets, prepareForInstagram, uploadOwnFile } from "@/lib/media-client";

export const Route = createFileRoute("/_authenticated/media")({
  head: () => ({
    meta: [
      { title: "Media Library — AutoPilot Agent" },
      {
        name: "description",
        content: "Every image the agent made or you uploaded, ready to post.",
      },
      { property: "og:title", content: "Media Library — AutoPilot Agent" },
      { property: "og:description", content: "Generate, upload, tag and reuse your post images." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MediaPage,
});

function MediaPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const makeImages = useServerFn(createImages);
  const makeCaption = useServerFn(writeCaption);
  const makeDraft = useServerFn(createDraftPost);

  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [prompt, setPrompt] = useState("");
  const [count, setCount] = useState("2");
  const [size, setSize] = useState("portrait");
  const [lastPrompt, setLastPrompt] = useState<string | null>(null);

  const { data: assets, isLoading } = useQuery({ queryKey: ["media"], queryFn: listAssets });

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (assets ?? []).filter((a) => {
      if (kind !== "all" && a.kind !== kind) return false;
      if (!term) return true;
      return (
        (a.prompt ?? "").toLowerCase().includes(term) ||
        (a.tags ?? []).some((t) => t.toLowerCase().includes(term)) ||
        (a.source ?? "").toLowerCase().includes(term)
      );
    });
  }, [assets, search, kind]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["media"] });

  const generateMutation = useMutation({
    mutationFn: () =>
      makeImages({
        data: { request: prompt, count: Number(count), size: size as "square" | "portrait" | "story" },
      }),
    onSuccess: (res) => {
      setLastPrompt(res.prompt);
      refresh();
      toast.success(`${res.assets.length} image(s) created with the ${res.provider}.`);
      if (res.notes.length) toast.message("Fallback used", { description: res.notes.join(" | ") });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const uploadMutation = useMutation({
    mutationFn: async (files: FileList) => {
      for (const file of Array.from(files)) await uploadOwnFile(file);
    },
    onSuccess: () => {
      refresh();
      toast.success("Uploaded.");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const prepareMutation = useMutation({
    mutationFn: (id: string) => {
      const asset = (assets ?? []).find((a) => a.id === id);
      if (!asset) throw new Error("File not found.");
      return prepareForInstagram(asset);
    },
    onSuccess: () => {
      refresh();
      toast.success("An Instagram-ready JPEG copy was added.");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => {
      const asset = (assets ?? []).find((a) => a.id === id);
      if (!asset) throw new Error("File not found.");
      return deleteAsset(asset);
    },
    onSuccess: () => {
      setSelected([]);
      refresh();
      toast.success("Deleted.");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const draftMutation = useMutation({
    mutationFn: async () => {
      const chosen = (assets ?? []).filter((a) => selected.includes(a.id));
      const caption = await makeCaption({
        data: {
          context: `Instagram post using ${chosen.length} image(s). Image brief: ${
            chosen[0]?.prompt ?? "photo uploaded by the user"
          }`,
        },
      });
      return makeDraft({
        data: {
          mediaIds: selected,
          caption: [caption.hook, caption.body, caption.cta].filter(Boolean).join("\n\n"),
          hashtags: caption.hashtags.join(" "),
          altText: caption.alt_text,
        },
      });
    },
    onSuccess: () => {
      toast.success("Draft ready for your approval.");
      navigate({ to: "/calendar" });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <div className="mx-auto max-w-6xl p-6 pb-20">
      <h1 className="text-xl font-semibold">Media Library</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Images the agent created, plus anything you upload yourself.
      </p>

      <section className="mt-6 rounded-2xl border border-border bg-card p-5">
        <h2 className="flex items-center gap-2 font-medium">
          <Sparkles className="size-4" /> Create images
        </h2>
        <div className="mt-4 space-y-3">
          <div className="space-y-2">
            <Label htmlFor="prompt">What should the image show?</Label>
            <Textarea
              id="prompt"
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Diwali offer for my dental clinic — 20% off cleaning"
            />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-28 space-y-2">
              <Label>How many</Label>
              <Select value={count} onValueChange={setCount}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["1", "2", "3", "4"].map((n) => (
                    <SelectItem key={n} value={n}>
                      {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-48 space-y-2">
              <Label>Shape</Label>
              <Select value={size} onValueChange={setSize}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="portrait">Feed portrait</SelectItem>
                  <SelectItem value="square">Feed square</SelectItem>
                  <SelectItem value="story">Story / Reel cover</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button
              onClick={() => generateMutation.mutate()}
              disabled={generateMutation.isPending || !prompt.trim()}
            >
              <Wand2 className="size-4" />
              {generateMutation.isPending ? "Creating..." : "Create"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Asking for words inside the image is possible, but AI often misspells them — check before
            posting.
          </p>
          {lastPrompt ? (
            <p className="rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Prompt used:</span> {lastPrompt}
            </p>
          ) : null}
        </div>
      </section>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Input
          className="max-w-xs"
          placeholder="Search prompts and tags"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Select value={kind} onValueChange={setKind}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All files</SelectItem>
            <SelectItem value="image">Images</SelectItem>
            <SelectItem value="video">Videos</SelectItem>
          </SelectContent>
        </Select>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept="image/*,video/*"
          className="hidden"
          onChange={(e) => e.target.files && uploadMutation.mutate(e.target.files)}
        />
        <Button variant="outline" onClick={() => fileInput.current?.click()}>
          <Upload className="size-4" /> Upload
        </Button>
        {selected.length ? (
          <Button onClick={() => draftMutation.mutate()} disabled={draftMutation.isPending}>
            Use in post ({selected.length})
          </Button>
        ) : null}
      </div>

      {isLoading ? (
        <p className="mt-8 text-sm text-muted-foreground">Loading your files...</p>
      ) : visible.length === 0 ? (
        <div className="mt-8 grid place-items-center rounded-2xl border border-dashed border-border p-12 text-center">
          <ImageIcon className="size-6 text-muted-foreground" />
          <p className="mt-2 text-sm text-muted-foreground">Nothing here yet.</p>
        </div>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {visible.map((asset) => {
            const isSelected = selected.includes(asset.id);
            return (
              <div
                key={asset.id}
                className={`overflow-hidden rounded-2xl border bg-card ${
                  isSelected ? "border-primary" : "border-border"
                }`}
              >
                <button
                  className="block aspect-square w-full bg-muted"
                  onClick={() =>
                    setSelected((current) =>
                      current.includes(asset.id)
                        ? current.filter((id) => id !== asset.id)
                        : [...current, asset.id].slice(0, 10),
                    )
                  }
                >
                  {asset.kind === "video" ? (
                    <video src={asset.url} className="size-full object-cover" muted />
                  ) : (
                    <img src={asset.url} alt={asset.alt_text ?? ""} className="size-full object-cover" />
                  )}
                </button>
                <div className="space-y-2 p-3">
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {asset.prompt ?? asset.source ?? "uploaded"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {asset.mime ?? "unknown type"}
                    {asset.width ? ` · ${asset.width}×${asset.height}` : ""}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    <Button size="sm" variant="ghost" asChild>
                      <a href={asset.url} download target="_blank" rel="noreferrer">
                        <Download className="size-3.5" />
                      </a>
                    </Button>
                    {asset.kind === "image" && !(asset.mime ?? "").includes("jpeg") ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => prepareMutation.mutate(asset.id)}
                        disabled={prepareMutation.isPending}
                      >
                        Prepare for Instagram
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => deleteMutation.mutate(asset.id)}
                      disabled={deleteMutation.isPending}
                    >
                      <Trash2 className="size-3.5 text-destructive" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
