import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { RefreshCw, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { createTaskWithPlan } from "@/lib/agent.functions";
import { TaskTimeline } from "@/components/TaskTimeline";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/_authenticated/tasks")({
  head: () => ({
    meta: [
      { title: "Tasks — AutoPilot Agent" },
      { name: "description", content: "Every task the agent has run, with its full step timeline." },
      { property: "og:title", content: "Tasks — AutoPilot Agent" },
      { property: "og:description", content: "Task history you can re-run any time." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: TasksPage,
});

function TasksPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const rerun = useServerFn(createTaskWithPlan);
  const [selected, setSelected] = useState<string | null>(null);

  const { data: tasks } = useQuery({
    queryKey: ["tasks", "all"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tasks")
        .select("id,title,prompt,status,created_at")
        .order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });

  async function remove(id: string) {
    await supabase.from("tasks").delete().eq("id", id);
    if (selected === id) setSelected(null);
    queryClient.invalidateQueries({ queryKey: ["tasks"] });
  }

  async function replay(prompt: string) {
    try {
      const res = await rerun({ data: { prompt } });
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      setSelected(res.taskId);
      toast.success("Fresh plan ready.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not re-run that task.");
    }
  }

  return (
    <div className="flex h-[calc(100vh-3.25rem)] flex-col md:h-screen lg:flex-row">
      <section className="min-h-0 flex-1 overflow-y-auto p-6">
        <h1 className="text-xl font-semibold">Tasks</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Your task history. Open one to see its timeline, or re-run it with a fresh plan.
        </p>

        <div className="mt-6 space-y-2">
          {tasks?.map((task) => (
            <div
              key={task.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4"
            >
              <button
                className="min-w-0 flex-1 text-left"
                onClick={() => setSelected(task.id)}
              >
                <p className="truncate text-sm font-medium">{task.title}</p>
                <p className="truncate text-xs text-muted-foreground">{task.prompt}</p>
              </button>
              <Badge variant="secondary">{task.status}</Badge>
              <Button size="sm" variant="ghost" onClick={() => replay(task.prompt)}>
                <RefreshCw className="size-3.5" /> Re-run
              </Button>
              <Button size="sm" variant="ghost" onClick={() => remove(task.id)}>
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
          {!tasks?.length && (
            <div className="rounded-xl border border-dashed border-border p-8 text-center">
              <p className="text-sm text-muted-foreground">No tasks yet.</p>
              <Button className="mt-4" onClick={() => navigate({ to: "/agent" })}>
                Start your first task
              </Button>
            </div>
          )}
        </div>
      </section>

      {selected && (
        <aside className="min-h-0 w-full border-t border-border lg:w-[440px] lg:border-l lg:border-t-0">
          <TaskTimeline taskId={selected} />
        </aside>
      )}
    </div>
  );
}
