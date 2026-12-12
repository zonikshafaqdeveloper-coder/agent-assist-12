import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowUp, Bot, Loader2, Rocket, Trash2, User } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { createTaskWithPlan } from "@/lib/agent.functions";
import { TaskTimeline } from "@/components/TaskTimeline";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/_authenticated/agent")({
  head: () => ({
    meta: [
      { title: "Agent Chat — AutoPilot Agent" },
      {
        name: "description",
        content: "Type a task in plain language and watch the agent plan and run it.",
      },
      { property: "og:title", content: "Agent Chat — AutoPilot Agent" },
      { property: "og:description", content: "Plain-language tasks, planned and run step by step." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AgentChat,
});

const CHIPS = [
  "Create an Instagram post for a Diwali offer with caption and hashtags",
  "Find local leads: dentists in Panvel without a website",
  "Write an email to Rahul about tomorrow's meeting",
  "Research the web: pricing for website design services in India",
];

function AgentChat() {
  const queryClient = useQueryClient();
  const plan = useServerFn(createTaskWithPlan);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [autopilot, setAutopilot] = useState(true);

  const { data: recent } = useQuery({
    queryKey: ["tasks", "recent"],
    queryFn: async () => {
      const { data } = await supabase
        .from("tasks")
        .select("id,title,status,created_at")
        .order("created_at", { ascending: false })
        .limit(6);
      return data ?? [];
    },
  });

  const { data: settingsLite } = useQuery({
    queryKey: ["settings", "lite"],
    queryFn: async () => {
      const { data: user } = await supabase.auth.getUser();
      const { data } = await supabase
        .from("agent_settings")
        .select("autopilot_mode,kill_switch")
        .eq("user_id", user.user!.id)
        .maybeSingle();
      return data;
    },
  });

  useEffect(() => {
    if (settingsLite) setAutopilot(settingsLite.autopilot_mode ?? true);
  }, [settingsLite]);

  async function toggleAutopilot(on: boolean) {
    setAutopilot(on);
    const { data: user } = await supabase.auth.getUser();
    const { error } = await supabase
      .from("agent_settings")
      .upsert({ user_id: user.user!.id, autopilot_mode: on, updated_at: new Date().toISOString() });
    if (error) toast.error("Could not save the autopilot setting.");
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  }

  async function deleteTask(id: string) {
    if (!confirm("Delete this chat from history?")) return;
    const { error } = await supabase.from("tasks").delete().eq("id", id);
    if (error) {
      toast.error("Could not delete that chat.");
      return;
    }
      if (activeTaskId === id) setActiveTaskId(null);
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      queryClient.invalidateQueries({ queryKey: ["task-convo", id] });
      toast.success("Chat deleted.");
    }
  async function submit(text: string) {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const res = await plan({ data: { prompt: text } });
      setActiveTaskId(res.taskId);
      setPrompt("");
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      toast.success(
        autopilot
          ? "Autopilot on — the agent is running the plan now."
          : "Plan ready — review the steps, then hit Run.",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not plan that task.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-[calc(100vh-3.25rem)] flex-col md:h-screen lg:flex-row">
      <section className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 overflow-y-auto p-6">
          {!activeTaskId ? (
            <div className="mx-auto max-w-2xl pt-10">
              <div className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground">
                <Bot className="size-6" />
              </div>
              <h1 className="mt-5 text-2xl font-semibold">What should I get done?</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                Describe the outcome in your own words. I'll plan the steps, run them one by one, and
                check with you before anything goes out.
              </p>
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                {CHIPS.map((chip) => (
                  <button
                    key={chip}
                    onClick={() => submit(chip)}
                    disabled={busy}
                    className="rounded-xl border border-border bg-card p-3 text-left text-sm transition-colors hover:border-primary/60 disabled:opacity-60"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              {!!recent?.length && (
                <div className="mt-10">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Recent tasks
                  </p>
                  <div className="mt-3 space-y-2">
                    {recent.map((task) => (
                      <div
                        key={task.id}
                        className="group flex w-full items-center rounded-lg border border-border bg-card pl-3 pr-1.5 hover:border-primary/60"
                      >
                        <button
                          onClick={() => setActiveTaskId(task.id)}
                          className="flex min-w-0 flex-1 items-center justify-between py-2 text-left text-sm"
                        >
                          <span className="truncate">{task.title}</span>
                          <span className="ml-3 shrink-0 text-xs text-muted-foreground">
                            {task.status}
                          </span>
                        </button>
                        <button
                          aria-label={`Delete ${task.title}`}
                          onClick={() => deleteTask(task.id)}
                          className="ml-1 grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="mx-auto max-w-2xl space-y-4">
              <button
                onClick={() => setActiveTaskId(null)}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                ← New task
              </button>
              <ActiveConversation taskId={activeTaskId} />
            </div>
          )}
        </div>

        <div className="border-t border-border p-4">
          <div className="mx-auto flex max-w-2xl items-end gap-2">
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit(prompt);
                }
              }}
              rows={2}
              placeholder="e.g. Create 3 images for a Diwali offer, write caption + hashtags, and post on Instagram"
              className="resize-none"
            />
            <Button onClick={() => submit(prompt)} disabled={busy} size="icon" className="size-10">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
            </Button>
          </div>
          <div className="mx-auto mt-2 flex max-w-2xl items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <Switch checked={autopilot} onCheckedChange={toggleAutopilot} />
              <Rocket className="size-3.5 text-primary" />
              <span className="font-medium text-foreground">Autopilot</span>
              <span className="hidden sm:inline">
                {autopilot
                  ? "— runs the plan by itself; risky actions still ask you"
                  : "— you press Run yourself"}
              </span>
            </label>
            <p className="hidden text-[11px] text-muted-foreground sm:block">
              Nothing is published or emailed without your approval.
            </p>
          </div>
        </div>
      </section>

      {activeTaskId && (
        <aside className="min-h-0 w-full border-t border-border lg:w-[440px] lg:border-l lg:border-t-0">
          <TaskTimeline key={activeTaskId} taskId={activeTaskId} autoStart={autopilot} />
        </aside>
      )}
    </div>
  );
}

function ActiveConversation({ taskId }: { taskId: string }) {
  const { data } = useQuery({
    queryKey: ["task-convo", taskId],
    queryFn: async () => {
      const { data } = await supabase
        .from("tasks")
        .select("prompt,title,summary")
        .eq("id", taskId)
        .single();
      return data;
    },
  });

  if (!data) return null;
  return (
    <div className="space-y-4">
      <div className="flex gap-3">
        <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-secondary">
          <User className="size-4" />
        </div>
        <p className="rounded-xl bg-secondary px-4 py-3 text-sm">{data.prompt}</p>
      </div>
      <div className="flex gap-3">
        <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
          <Bot className="size-4" />
        </div>
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <p className="font-medium">{data.title}</p>
          <p className="mt-1 text-muted-foreground">{data.summary}</p>
          <p className="mt-2 text-xs text-muted-foreground">
            The plan is in the timeline. Autopilot runs it; risky steps wait for your approval.
          </p>
        </div>
      </div>
    </div>
  );
}
