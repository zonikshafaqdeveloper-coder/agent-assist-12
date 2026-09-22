import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Chrome, Copy, Download, OctagonX, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  emergencyStop,
  generatePairingCode,
  getExtensionStatus,
  unpairExtension,
} from "@/lib/browser.functions";

/** Chrome extension pairing, status and emergency stop. */
export function ExtensionCard() {
  const queryClient = useQueryClient();
  const status = useServerFn(getExtensionStatus);
  const makeCode = useServerFn(generatePairingCode);
  const unpair = useServerFn(unpairExtension);
  const stop = useServerFn(emergencyStop);
  const [code, setCode] = useState<string | null>(null);

  const { data, isFetching } = useQuery({
    queryKey: ["extension-status"],
    queryFn: () => status(),
    refetchInterval: 15000,
  });

  const codeMutation = useMutation({
    mutationFn: () => makeCode(),
    onSuccess: (res) => {
      setCode(res.code);
      toast.success("Pairing code ready — it expires in 5 minutes.");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const unpairMutation = useMutation({
    mutationFn: () => unpair(),
    onSuccess: () => {
      setCode(null);
      queryClient.invalidateQueries({ queryKey: ["extension-status"] });
      toast.success("Browser disconnected.");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const stopMutation = useMutation({
    mutationFn: () => stop(),
    onSuccess: () => toast.success("Everything the agent was doing has been stopped."),
    onError: (error: Error) => toast.error(error.message),
  });

  const online = Boolean(data?.online);

  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-medium">
          <Chrome className="size-4" /> Chrome extension
        </h2>
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-medium ${
            online
              ? "bg-primary/15 text-primary"
              : data?.paired
                ? "bg-warning/15 text-warning"
                : "bg-muted text-muted-foreground"
          }`}
        >
          {online ? "Connected" : data?.paired ? "Paired but offline" : "Not paired"}
        </span>
      </div>

      <p className="mt-2 text-sm text-muted-foreground">
        Lets the agent use your own browser, where you are already signed in. Install the add-on from
        the <span className="font-mono text-xs">extension</span> folder, then pair it with a code.
      </p>

      {code ? (
        <div className="mt-4 flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4">
          <span className="font-mono text-3xl tracking-[0.3em] text-primary">{code}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              navigator.clipboard.writeText(code);
              toast.success("Code copied.");
            }}
          >
            <Copy className="size-4" /> Copy
          </Button>
          <span className="text-xs text-muted-foreground">Type this in the extension popup.</span>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button asChild>
          <a href="/autopilot-browser-bridge.zip" download>
            <Download className="size-4" /> Install extension
          </a>
        </Button>
        <Button variant="outline" onClick={() => codeMutation.mutate()} disabled={codeMutation.isPending}>
          {code ? "New pairing code" : "Generate pairing code"}
        </Button>
        <Button variant="outline" asChild>
          <Link to="/browser-test">Test browser control</Link>
        </Button>
        <Button
          variant="outline"
          onClick={() => queryClient.invalidateQueries({ queryKey: ["extension-status"] })}
          disabled={isFetching}
        >
          <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} /> Refresh
        </Button>
        {data?.paired ? (
          <Button
            variant="ghost"
            onClick={() => unpairMutation.mutate()}
            disabled={unpairMutation.isPending}
          >
            Disconnect browser
          </Button>
        ) : null}
      </div>

      <div className="mt-4 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
        <p className="text-sm font-medium text-destructive">Emergency stop</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Cancels every running task and browser action right now. In Chrome you can also press
          Ctrl+Shift+X.
        </p>
        <Button
          variant="destructive"
          size="sm"
          className="mt-3"
          onClick={() => stopMutation.mutate()}
          disabled={stopMutation.isPending}
        >
          <OctagonX className="size-4" /> Stop everything
        </Button>
      </div>
    </section>
  );
}
