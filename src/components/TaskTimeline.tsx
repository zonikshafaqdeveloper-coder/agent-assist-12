import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  CircleDashed,
  Loader2,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Square,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { executeStep, resolveApproval, updateStepPlan } from "@/lib/agent.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";

type Step = {
  id: string;
  step_index: number;
  title: string;
  detail: string | null;
  tool: string | null;
  status: string;
  needs_approval: boolean;
  preview: string | null;
  result: string | null;
  logs: string | null;
  screenshot_url: string | null;
};

type Task = {
  id: string;
  title: string;
  prompt: string;
  status: string;
  summary: string | null;
};

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-muted text-muted-foreground",
  running: "bg-primary/15 text-primary",
  done: "bg-success/15 text-success",
  failed: "bg-destructive/15 text-destructive",
  blocked: "bg-warning/15 text-warning",
  awaiting_approval: "bg-warning/15 text-warning",
};

function StatusIcon({ status }: { status: string }) {
  if (status === "running") return <Loader2 className="size-4 animate-spin text-primary" />;
  if (status === "done") return <Check className="size-4 text-success" />;
  if (status === "failed" || status === "blocked")
    return <AlertTriangle className="size-4 text-warning" />;
  if (status === "awaiting_approval") return <Pause className="size-4 text-warning" />;
  return <CircleDashed className="size-4 text-muted-foreground" />;
}

export function TaskTimeline({ taskId, autoStart }: { taskId: string; autoStart?: boolean }) {
  const queryClient = useQueryClient();
  const runStep = useServerFn(executeStep);
  const resolve = useServerFn(resolveApproval);
  const editStep = useServerFn(updateStepPlan);
  const [running, setRunning] = useState(false);
  const runLock = useRef(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ title: "", detail: "" });
  const [previewDraft, setPreviewDraft] = useState<Record<string, string>>({});
  const autoStarted = useRef(false);

  const { data } = useQuery({
    queryKey: ["task", taskId],
    queryFn: async () => {
      const [taskRes, stepsRes] = await Promise.all([
        supabase.from("tasks").select("*").eq("id", taskId).single(),
        supabase.from("task_steps").select("*").eq("task_id", taskId).order("step_index"),
      ]);
      if (taskRes.error) throw new Error(taskRes.error.message);
      return { task: taskRes.data as Task, steps: (stepsRes.data ?? []) as Step[] };
    },
  });

  useEffect(() => {
    const channel = supabase
      .channel(`task-${taskId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "task_steps", filter: `task_id=eq.${taskId}` },
        () => queryClient.invalidateQueries({ queryKey: ["task", taskId] }),
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "tasks", filter: `id=eq.${taskId}` },
        () => queryClient.invalidateQueries({ queryKey: ["task", taskId] }),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [taskId, queryClient]);

  const task = data?.task;
  const steps = data?.steps ?? [];

  // Autopilot: a fresh plan starts running by itself, no Run press needed.
  useEffect(() => {
    if (!autoStart || autoStarted.current || !data) return;
    if (data.task.status === "planned" && data.steps.length > 0) {
      autoStarted.current = true;
      toast.info("Autopilot — running the plan. Risky steps still wait for your approval.");
      void runAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, data]);

  async function setTaskStatus(status: string) {
    const allowedFrom =
      status === "completed"
        ? ["running"]
        : status === "failed"
          ? ["running", "planned"]
          : status === "running"
            ? ["planned", "paused", "failed", "running"]
            : ["planned", "running", "paused"];
    const { data: updated, error } = await supabase
      .from("tasks")
      .update({ status })
      .eq("id", taskId)
      .in("status", allowedFrom)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    queryClient.invalidateQueries({ queryKey: ["task", taskId] });
    queryClient.invalidateQueries({ queryKey: ["tasks"] });
    return Boolean(updated);
  }

  async function getFreshState() {
    const [taskRes, stepsRes] = await Promise.all([
      supabase.from("tasks").select("id,status").eq("id", taskId).single(),
      supabase.from("task_steps").select("id,step_index,status").eq("task_id", taskId).order("step_index"),
    ]);
    if (taskRes.error) throw new Error(taskRes.error.message);
    if (stepsRes.error) throw new Error(stepsRes.error.message);
    return { task: taskRes.data, steps: stepsRes.data ?? [] };
  }

  async function runStepRequest(stepId: string) {
    try {
      const res = await runStep({ data: { stepId } });
      return res.status;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That step failed.");
      return "failed";
    } finally {
      queryClient.invalidateQueries({ queryKey: ["task", taskId] });
    }
  }

  async function runAll() {
    if (runLock.current) return;
    runLock.current = true;
    setRunning(true);
    try {
      let fresh = await getFreshState();
      if (fresh.task.status === "stopped") {
        toast.info("This task was stopped. Start a new task to continue.");
        return;
      }
      if (fresh.task.status === "paused") await setTaskStatus("running");

      for (let attempt = 0; attempt <= fresh.steps.length; attempt++) {
        fresh = await getFreshState();
        if (fresh.task.status === "paused" || fresh.task.status === "stopped") {
          toast.info(fresh.task.status === "paused" ? "Task paused." : "Task stopped.");
          return;
        }
        if (fresh.steps.some((step) => step.status === "awaiting_approval")) {
          toast.info("Waiting for your approval before continuing.");
          return;
        }
        if (fresh.steps.some((step) => step.status === "failed")) {
          if (fresh.task.status !== "failed") await setTaskStatus("failed");
          return;
        }
        if (fresh.steps.some((step) => step.status === "running")) {
          toast.info("A step is already running. Refresh the timeline before starting another run.");
          return;
        }

        const next = fresh.steps.find((step) => step.status === "pending");
        if (!next) {
          if (fresh.steps.length > 0 && fresh.steps.every((step) => step.status === "done")) {
            await setTaskStatus("completed");
            toast.success("Task finished.");
          } else {
            await setTaskStatus("failed");
            toast.error("A blocked or unfinished step is stopping this task from completing.");
          }
          return;
        }

        if (fresh.task.status !== "running") await setTaskStatus("running");
        const status = await runStepRequest(next.id);
        if (status === "awaiting_approval") {
          toast.info("Waiting for your approval before continuing.");
          return;
        }
        if (status !== "done") {
          const current = await getFreshState();
          if (current.task.status === "paused" || current.task.status === "stopped") {
            toast.info(current.task.status === "paused" ? "Task paused." : "Task stopped.");
            return;
          }
          await setTaskStatus("failed");
          return;
        }
      }
      throw new Error("The task did not reach a finished state. Review its steps and run it again.");
    } catch (error) {
      await setTaskStatus("failed").catch(() => {});
      toast.error(error instanceof Error ? error.message : "Could not continue this task.");
      queryClient.invalidateQueries({ queryKey: ["task", taskId] });
    } finally {
      runLock.current = false;
      setRunning(false);
    }
  }

  async function runOne(stepId: string) {
    if (runLock.current) return;
    runLock.current = true;
    setRunning(true);
    try {
      const status = await runStepRequest(stepId);
      if (status === "failed") await setTaskStatus("failed");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That step failed.");
    } finally {
      runLock.current = false;
      setRunning(false);
      queryClient.invalidateQueries({ queryKey: ["task", taskId] });
    }
  }

  async function approve(step: Step, approveIt: boolean) {
    if (runLock.current) return;
    runLock.current = true;
    const edited = previewDraft[step.id] ?? step.preview;
    if (approveIt) toast.info("Approved — the agent is continuing in your browser…");
    setRunning(true);
    const res = await resolve({
      data: {
        stepId: step.id,
        approve: approveIt,
        ...(edited ? { editedPreview: edited } : {}),
      },
    })
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "Could not continue.");
        return null;
      })
      .finally(() => {
        runLock.current = false;
        setRunning(false);
      });
    await queryClient.invalidateQueries({ queryKey: ["task", taskId] });
    toast[approveIt ? "success" : "info"](approveIt ? "Approved." : "Sent back for a redo.");
    // After a browser approval the agent has already clicked and finished the step,
    // so carry on with the rest of the task.
    if (approveIt && res?.status === "done") await runAll();
  }

  if (!task) {
    return <div className="p-6 text-sm text-muted-foreground">Loading task…</div>;
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate font-semibold">{task.title}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{task.summary}</p>
          </div>
          <Badge className={STATUS_STYLE[task.status] ?? "bg-muted text-muted-foreground"}>
            {task.status}
          </Badge>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" onClick={runAll} disabled={running}>
            {running ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
            Run
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setTaskStatus("paused")}>
            <Pause className="size-4" /> Pause
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setTaskStatus("stopped")}>
            <Square className="size-4" /> Stop
          </Button>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {steps.map((step) => (
          <div key={step.id} className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5">
                <StatusIcon status={step.status} />
              </div>
              <div className="min-w-0 flex-1">
                {editing === step.id ? (
                  <div className="space-y-2">
                    <Input
                      value={draft.title}
                      onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    />
                    <Textarea
                      value={draft.detail}
                      onChange={(e) => setDraft({ ...draft, detail: e.target.value })}
                      rows={2}
                    />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={async () => {
                          await editStep({ data: { stepId: step.id, ...draft } });
                          setEditing(null);
                          queryClient.invalidateQueries({ queryKey: ["task", taskId] });
                        }}
                      >
                        Save step
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium">
                        {step.step_index + 1}. {step.title}
                      </p>
                      {step.tool && (
                        <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                          {step.tool}
                        </span>
                      )}
                      {step.needs_approval && (
                        <span className="rounded-md bg-warning/15 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-warning">
                          approval
                        </span>
                      )}
                    </div>
                    {step.detail && (
                      <p className="mt-1 text-xs text-muted-foreground">{step.detail}</p>
                    )}
                  </>
                )}

                {step.status === "awaiting_approval" && step.preview && (
                  <div className="mt-3 rounded-lg border border-warning/40 bg-warning/5 p-3">
                    <p className="text-xs font-medium text-warning">
                      Review before this goes anywhere
                    </p>
                    <Textarea
                      className="mt-2 font-mono text-xs"
                      rows={8}
                      value={previewDraft[step.id] ?? step.preview}
                      onChange={(e) =>
                        setPreviewDraft({ ...previewDraft, [step.id]: e.target.value })
                      }
                    />
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" onClick={() => approve(step, true)}>
                        Approve
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => approve(step, false)}>
                        Redo
                      </Button>
                    </div>
                  </div>
                )}

                {step.status !== "awaiting_approval" && step.result && (
                  <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-secondary/60 p-3 font-mono text-xs text-foreground">
                    {step.result}
                  </pre>
                )}

                {step.screenshot_url && (
                  <img
                    src={step.screenshot_url}
                    alt={`Screenshot from ${step.title}`}
                    className="mt-3 rounded-lg border border-border"
                  />
                )}

                {step.logs && (
                  <p className="mt-2 font-mono text-[11px] text-muted-foreground">{step.logs}</p>
                )}

                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={running}
                    onClick={() => runOne(step.id)}
                  >
                    <RotateCcw className="size-3.5" />
                    {step.status === "pending" ? "Run step" : "Retry"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditing(step.id);
                      setDraft({ title: step.title, detail: step.detail ?? "" });
                    }}
                  >
                    <Pencil className="size-3.5" /> Edit
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ))}
        {!steps.length && (
          <p className="text-sm text-muted-foreground">This task has no steps yet.</p>
        )}
      </div>
    </div>
  );
}
