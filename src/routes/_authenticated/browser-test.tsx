import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { runBrowserCommand } from "@/lib/browser.functions";

export const Route = createFileRoute("/_authenticated/browser-test")({
  head: () => ({
    meta: [
      { title: "Test browser control — AutoPilot Agent" },
      {
        name: "description",
        content: "Check that the paired Chrome extension can open pages, read them and click.",
      },
      { property: "og:title", content: "Test browser control — AutoPilot Agent" },
      {
        property: "og:description",
        content: "A quick check of the connection between the app and your browser.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: BrowserTestPage,
});

type Outcome = {
  label: string;
  status: string;
  error: string | null;
  screenshot: string | null;
  detail: string;
};

function BrowserTestPage() {
  const run = useServerFn(runBrowserCommand);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [pendingLabel, setPendingLabel] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (vars: { label: string; action: string; params?: Record<string, unknown> }) => {
      setPendingLabel(vars.label);
      return run({ data: { action: vars.action, ...(vars.params ? { params: vars.params } : {}) } });
    },
    onSuccess: (res, vars) => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(res.resultJson) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
      const shot = parsed["screenshot_data_url"];
      const { screenshot_data_url: _drop, ...rest } = parsed;
      setOutcome({
        label: vars.label,
        status: res.status,
        error: res.error,
        screenshot: typeof shot === "string" ? shot : null,
        detail: JSON.stringify(rest, null, 2).slice(0, 4000),
      });
      if (res.error) toast.error(res.error);
    },
    onError: (error: Error) => toast.error(error.message),
    onSettled: () => setPendingLabel(null),
  });

  const tests: Array<{ label: string; action: string; params?: Record<string, unknown> }> = [
    { label: "Open google.com", action: "open_url", params: { url: "https://www.google.com", new_tab: true } },
    { label: "Take screenshot", action: "screenshot", params: { with_refs: true } },
    { label: "Get snapshot", action: "get_page_snapshot" },
    { label: "Click first link", action: "click", params: { ref: 1 } },
  ];

  return (
    <div className="mx-auto max-w-3xl p-6 pb-20">
      <h1 className="text-xl font-semibold">Test browser control</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Run these in order to check your paired browser before giving the agent a real task. Watch
        Chrome while they run — you should see the control bar appear.
      </p>

      <div className="mt-6 flex flex-wrap gap-2">
        {tests.map((test) => (
          <Button
            key={test.label}
            variant="outline"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate(test)}
          >
            {pendingLabel === test.label ? "Running…" : test.label}
          </Button>
        ))}
      </div>

      {outcome ? (
        <div className="mt-6 space-y-3 rounded-2xl border border-border bg-card p-5">
          <div className="flex items-center justify-between gap-3">
            <p className="font-medium">{outcome.label}</p>
            <span
              className={`rounded-full px-2.5 py-1 text-xs ${
                outcome.status === "done" ? "bg-primary/15 text-primary" : "bg-destructive/15 text-destructive"
              }`}
            >
              {outcome.status}
            </span>
          </div>
          {outcome.error ? <p className="text-sm text-destructive">{outcome.error}</p> : null}
          {outcome.screenshot ? (
            <img
              src={outcome.screenshot}
              alt="What your browser looked like"
              className="w-full rounded-xl border border-border"
            />
          ) : null}
          <pre className="max-h-80 overflow-auto rounded-xl bg-muted/40 p-3 font-mono text-xs text-muted-foreground">
            {outcome.detail}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
