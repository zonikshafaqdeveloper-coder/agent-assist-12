import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CalendarClock, Check, RotateCcw, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { approvePost, cancelPost, retryPost, updatePost } from "@/lib/posts.functions";

export type PostRow = {
  id: string;
  type: string;
  media_ids: string[];
  caption: string | null;
  hashtags: string | null;
  status: string;
  scheduled_for: string | null;
  permalink: string | null;
  error: string | null;
};

function localInput(value: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Instagram-style preview with the approval buttons. */
export function PostPreviewCard({
  post,
  username,
  images,
  onDone,
}: {
  post: PostRow;
  username: string;
  images: string[];
  onDone?: () => void;
}) {
  const queryClient = useQueryClient();
  const approve = useServerFn(approvePost);
  const save = useServerFn(updatePost);
  const cancel = useServerFn(cancelPost);
  const retry = useServerFn(retryPost);

  const [caption, setCaption] = useState(post.caption ?? "");
  const [hashtags, setHashtags] = useState(post.hashtags ?? "");
  const [when, setWhen] = useState(localInput(post.scheduled_for));
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setCaption(post.caption ?? "");
    setHashtags(post.hashtags ?? "");
    setWhen(localInput(post.scheduled_for));
    setIndex(0);
  }, [post.id, post.caption, post.hashtags, post.scheduled_for]);

  const tagCount = hashtags.split(/\s+/).filter((t) => t.startsWith("#")).length;
  const total = `${caption}\n\n${hashtags}`.trim().length;
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["posts"] });
    onDone?.();
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      save({
        data: {
          postId: post.id,
          caption,
          hashtags,
          ...(when ? { scheduledFor: new Date(when).toISOString() } : {}),
        },
      }),
    onSuccess: () => {
      toast.success("Changes saved.");
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const approveMutation = useMutation({
    mutationFn: async (mode: "now" | "schedule") => {
      await save({
        data: {
          postId: post.id,
          caption,
          hashtags,
          ...(when ? { scheduledFor: new Date(when).toISOString() } : {}),
        },
      });
      return approve({
        data: {
          postId: post.id,
          mode,
          ...(mode === "schedule" ? { scheduledFor: new Date(when).toISOString() } : {}),
        },
      });
    },
    onSuccess: (res) => {
      toast.success(
        res.status === "published"
          ? `Posted${res.permalink ? `: ${res.permalink}` : ""}`
          : "Scheduled. It will go out on its own.",
      );
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const cancelMutation = useMutation({
    mutationFn: () => cancel({ data: { postId: post.id } }),
    onSuccess: () => {
      toast.success("Post rejected.");
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const retryMutation = useMutation({
    mutationFn: () => retry({ data: { postId: post.id } }),
    onSuccess: () => {
      toast.success("Posted.");
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const published = post.status === "published";

  return (
    <div className="grid gap-5 md:grid-cols-[320px_1fr]">
      <div className="overflow-hidden rounded-2xl border border-border bg-background">
        <div className="flex items-center gap-2 border-b border-border p-3">
          <div className="size-7 rounded-full bg-gradient-to-br from-primary to-accent" />
          <span className="text-sm font-medium">{username}</span>
        </div>
        {images.length ? (
          <div className="relative aspect-4/5 bg-muted">
            <img src={images[index]} alt="" className="size-full object-cover" />
            {images.length > 1 ? (
              <>
                <button
                  className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 px-2 py-1 text-xs text-white"
                  onClick={() => setIndex((i) => (i - 1 + images.length) % images.length)}
                >
                  ‹
                </button>
                <button
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 px-2 py-1 text-xs text-white"
                  onClick={() => setIndex((i) => (i + 1) % images.length)}
                >
                  ›
                </button>
                <span className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white">
                  {index + 1}/{images.length}
                </span>
              </>
            ) : null}
          </div>
        ) : (
          <div className="grid aspect-4/5 place-items-center bg-muted text-xs text-muted-foreground">
            No image attached yet
          </div>
        )}
        <div className="space-y-1 p-3 text-xs">
          <p className="whitespace-pre-wrap">{caption}</p>
          <p className="whitespace-pre-wrap text-primary">{hashtags}</p>
        </div>
      </div>

      <div className="space-y-3">
        <div className="space-y-2">
          <Label htmlFor="caption">Caption</Label>
          <Textarea
            id="caption"
            rows={7}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            disabled={published}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="tags">Hashtags</Label>
          <Textarea
            id="tags"
            rows={3}
            value={hashtags}
            onChange={(e) => setHashtags(e.target.value)}
            disabled={published}
          />
          <p
            className={`text-xs ${total > 2200 || tagCount > 30 ? "text-destructive" : "text-muted-foreground"}`}
          >
            {total}/2200 characters · {tagCount}/30 hashtags
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="when">Scheduled time</Label>
          <Input
            id="when"
            type="datetime-local"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            disabled={published}
          />
        </div>

        {post.error ? (
          <p className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
            {post.error}
          </p>
        ) : null}

        {published ? (
          <p className="text-sm text-muted-foreground">
            Published.{" "}
            {post.permalink ? (
              <a className="underline" href={post.permalink} target="_blank" rel="noreferrer">
                View on Instagram
              </a>
            ) : null}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => approveMutation.mutate("now")}
              disabled={approveMutation.isPending}
            >
              <Send className="size-4" /> Approve and post
            </Button>
            <Button
              variant="outline"
              onClick={() => approveMutation.mutate("schedule")}
              disabled={approveMutation.isPending || !when}
            >
              <CalendarClock className="size-4" /> Approve and schedule
            </Button>
            <Button
              variant="outline"
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending}
            >
              <Check className="size-4" /> Save changes
            </Button>
            {post.status === "failed" ? (
              <Button
                variant="outline"
                onClick={() => retryMutation.mutate()}
                disabled={retryMutation.isPending}
              >
                <RotateCcw className="size-4" /> Retry
              </Button>
            ) : null}
            <Button
              variant="ghost"
              onClick={() => cancelMutation.mutate()}
              disabled={cancelMutation.isPending}
            >
              <X className="size-4" /> Reject
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
