import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CalendarDays, ChevronLeft, ChevronRight, Lightbulb, Sparkles } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PostPreviewCard, type PostRow } from "@/components/PostPreviewCard";
import { planContentWeek, runDuePosts, updatePost } from "@/lib/posts.functions";
import { getInstagramAccount } from "@/lib/instagram.functions";
import { signedUrlFor } from "@/lib/media-client";

export const Route = createFileRoute("/_authenticated/calendar")({
  head: () => ({
    meta: [
      { title: "Content Calendar — AutoPilot Agent" },
      {
        name: "description",
        content: "Plan, approve and schedule your Instagram posts in one calendar.",
      },
      { property: "og:title", content: "Content Calendar — AutoPilot Agent" },
      { property: "og:description", content: "Drafts, scheduled posts and what already went out." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CalendarPage,
});

const STATUS_COLOR: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  awaiting_approval: "bg-warning/20 text-warning",
  scheduled: "bg-primary/20 text-primary",
  publishing: "bg-accent/20 text-accent",
  published: "bg-primary/30 text-primary",
  failed: "bg-destructive/20 text-destructive",
  cancelled: "bg-muted text-muted-foreground line-through",
};

function monthDays(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
}

function CalendarPage() {
  const queryClient = useQueryClient();
  const plan = useServerFn(planContentWeek);
  const runDue = useServerFn(runDuePosts);
  const move = useServerFn(updatePost);
  const igStatus = useServerFn(getInstagramAccount);

  const [month, setMonth] = useState(() => new Date());
  const [active, setActive] = useState<PostRow | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [topic, setTopic] = useState("");

  const { data: posts } = useQuery({
    queryKey: ["posts"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("scheduled_posts")
        .select("*")
        .order("scheduled_for", { ascending: true })
        .limit(300);
      if (error) throw new Error(error.message);
      return (data ?? []) as unknown as PostRow[];
    },
    refetchInterval: 30000,
  });

  const { data: ig } = useQuery({ queryKey: ["instagram"], queryFn: () => igStatus() });

  // Publishes anything of yours that is due while the page is open.
  useQuery({
    queryKey: ["run-due"],
    queryFn: async () => {
      const res = await runDue();
      if (res.published) {
        queryClient.invalidateQueries({ queryKey: ["posts"] });
        toast.success(`${res.published} scheduled post(s) went out.`);
      }
      return res;
    },
    refetchInterval: 60000,
  });

  const { data: insights } = useQuery({
    queryKey: ["insights"],
    queryFn: async () => {
      const { data } = await supabase
        .from("post_insights")
        .select("likes,comments,posted_at")
        .limit(100);
      return data ?? [];
    },
  });

  const bestTime = useMemo(() => {
    const buckets = new Map<number, { score: number; count: number }>();
    for (const row of insights ?? []) {
      if (!row.posted_at) continue;
      const hour = new Date(row.posted_at as string).getHours();
      const score = (Number(row.likes) || 0) + (Number(row.comments) || 0) * 3;
      const current = buckets.get(hour) ?? { score: 0, count: 0 };
      buckets.set(hour, { score: current.score + score, count: current.count + 1 });
    }
    let best: { hour: number; avg: number } | null = null;
    for (const [hour, value] of buckets) {
      const avg = value.score / value.count;
      if (!best || avg > best.avg) best = { hour, avg };
    }
    return best;
  }, [insights]);

  const byDay = useMemo(() => {
    const map = new Map<string, PostRow[]>();
    for (const post of posts ?? []) {
      const key = post.scheduled_for
        ? new Date(post.scheduled_for).toDateString()
        : new Date().toDateString();
      map.set(key, [...(map.get(key) ?? []), post]);
    }
    return map;
  }, [posts]);

  const planMutation = useMutation({
    mutationFn: () => plan({ data: { topic, days: 7 } }),
    onSuccess: (res) => {
      setTopic("");
      queryClient.invalidateQueries({ queryKey: ["posts"] });
      toast.success(`${res.created} drafts created — approve them when you are happy.`);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const moveMutation = useMutation({
    mutationFn: (args: { postId: string; scheduledFor: string }) => move({ data: args }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["posts"] });
      toast.success("Moved.");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  async function openPost(post: PostRow) {
    setActive(post);
    setImages([]);
    const ids = post.media_ids ?? [];
    if (!ids.length) return;
    const { data } = await supabase.from("media_assets").select("id,storage_path").in("id", ids);
    const urls = await Promise.all((data ?? []).map((a) => signedUrlFor(a.storage_path as string)));
    setImages(urls.filter(Boolean));
  }

  const days = monthDays(month);
  const pending = (posts ?? []).filter((p) => p.status === "awaiting_approval");

  return (
    <div className="mx-auto max-w-6xl p-6 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <CalendarDays className="size-5" /> Content Calendar
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {pending.length
              ? `${pending.length} post(s) waiting for your approval.`
              : "Everything is either scheduled or already out."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="w-36 text-center text-sm font-medium">
            {month.toLocaleString(undefined, { month: "long", year: "numeric" })}
          </span>
          <Button
            variant="outline"
            size="icon"
            onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4">
        <div className="min-w-56 flex-1">
          <label className="text-xs text-muted-foreground" htmlFor="topic">
            Plan a week of posts
          </label>
          <Input
            id="topic"
            className="mt-1"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="my dental clinic in Panvel"
          />
        </div>
        <Button onClick={() => planMutation.mutate()} disabled={planMutation.isPending || !topic.trim()}>
          <Sparkles className="size-4" /> {planMutation.isPending ? "Writing..." : "Plan 7 days"}
        </Button>
        {bestTime ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Lightbulb className="size-4 text-warning" /> Your posts do best around{" "}
            {bestTime.hour}:00.
          </p>
        ) : null}
      </div>

      <div className="mt-5 grid grid-cols-7 gap-1 text-center text-[11px] uppercase text-muted-foreground">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {days.map((day) => {
          const items = byDay.get(day.toDateString()) ?? [];
          const dim = day.getMonth() !== month.getMonth();
          return (
            <div
              key={day.toISOString()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const postId = e.dataTransfer.getData("text/post");
                if (!postId) return;
                const target = new Date(day);
                target.setHours(19, 0, 0, 0);
                moveMutation.mutate({ postId, scheduledFor: target.toISOString() });
              }}
              className={`min-h-24 rounded-lg border border-border p-1.5 ${dim ? "opacity-40" : ""}`}
            >
              <p className="text-[11px] text-muted-foreground">{day.getDate()}</p>
              <div className="mt-1 space-y-1">
                {items.map((post) => (
                  <button
                    key={post.id}
                    draggable={post.status !== "published"}
                    onDragStart={(e) => e.dataTransfer.setData("text/post", post.id)}
                    onClick={() => openPost(post)}
                    className={`block w-full truncate rounded px-1.5 py-1 text-left text-[11px] ${
                      STATUS_COLOR[post.status] ?? "bg-muted"
                    }`}
                  >
                    {post.scheduled_for
                      ? new Date(post.scheduled_for).toLocaleTimeString(undefined, {
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "draft"}{" "}
                    · {(post.caption ?? "post").slice(0, 18)}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <Dialog open={Boolean(active)} onOpenChange={(open) => !open && setActive(null)}>
        <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Review this post</DialogTitle>
          </DialogHeader>
          {active ? (
            <PostPreviewCard
              post={active}
              username={ig?.account?.username ? `@${ig.account.username}` : "your account"}
              images={images}
              onDone={() => setActive(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
