import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CheckCircle2, Circle, Download, ExternalLink, Globe, Loader2, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { buildWebsite, startWebsite, writePrd } from "@/lib/website.functions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/_authenticated/websites")({
  head: () => ({
    meta: [
      { title: "Website Builder — AutoPilot Agent" },
      { name: "description", content: "Describe a topic; the agent writes a PRD, Claude codes the site, and you get a live preview." },
      { property: "og:title", content: "Website Builder — AutoPilot Agent" },
      { property: "og:description", content: "Topic to PRD to finished website, automatically." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: WebsitesPage,
});

type Site = { id: string; topic: string; title: string | null; prd: string | null; html: string | null; status: string; error: string | null; created_at: string };

function notify(title: string, body: string) {
  toast.success(`${title} — ${body}`);
  try {
    if ("Notification" in window && Notification.permission === "granted") new Notification(title, { body });
  } catch {
    /* ignore */
  }
}

function WebsitesPage() {
  const qc = useQueryClient();
  const start = useServerFn(startWebsite);
  const prdFn = useServerFn(writePrd);
  const build = useServerFn(buildWebsite);
  const [topic, setTopic] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [prdDraft, setPrdDraft] = useState<string | null>(null);

  const { data: sites } = useQuery({
    queryKey: ["websites"],
    refetchInterval: busy ? 3000 : false,
    queryFn: async () => {
      const { data } = await supabase.from("websites").select("*").order("created_at", { ascending: false }).limit(30);
      return (data ?? []) as Site[];
    },
  });
  const active = sites?.find((s) => s.id === activeId) ?? null;

  async function runBuild(id: string, prd?: string) {
    setBusy(true);
    try {
      await build({ data: prd ? { id, prd } : { id } });
      notify("Website ready", "Your site is built and running in the preview.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Build failed");
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ["websites"] });
    }
  }

  async function go() {
    if (topic.trim().length < 3 || busy) return;
    if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission();
    setBusy(true);
    try {
      const { id } = await start({ data: { topic } });
      setActiveId(id);
      setPrdDraft(null);
      qc.invalidateQueries({ queryKey: ["websites"] });
      const { prd } = await prdFn({ data: { id } });
      setPrdDraft(prd);
      qc.invalidateQueries({ queryKey: ["websites"] });
      setTopic("");
      await runBuild(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong");
      setBusy(false);
      qc.invalidateQueries({ queryKey: ["websites"] });
    }
  }

  function download(site: Site) {
    if (!site.html) return;
    const url = URL.createObjectURL(new Blob([site.html], { type: "text/html" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "index.html";
    a.click();
    URL.revokeObjectURL(url);
  }
  function openTab(site: Site) {
    if (!site.html) return;
    window.open(URL.createObjectURL(new Blob([site.html], { type: "text/html" })), "_blank");
  }

  const steps = active
    ? [
        { label: "Plan (PRD) banaya", done: !!active.prd },
        { label: "Claude se code liya", done: !!active.html },
        { label: "Website run ho rahi hai", done: active.status === "done" },
      ]
    : [];

  return (
    <div className="grid min-h-screen gap-0 lg:grid-cols-[380px_1fr]">
      <section className="space-y-5 border-b border-border p-5 lg:border-b-0 lg:border-r">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold"><Globe className="size-5 text-primary" /> Website Builder</h1>
          <p className="mt-1 text-sm text-muted-foreground">Topic likho. Agent khud PRD banayega, Claude se code likhwayega, website chalayega aur ready hone par notification dega.</p>
        </div>
        <Textarea rows={4} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Panvel ke dental clinic ki website, appointment booking ke saath" />
        <Button className="w-full" onClick={go} disabled={busy}>
          {busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
          {busy ? "Kaam chal raha hai…" : "Website banao"}
        </Button>

        {active && (
          <div className="space-y-2 rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-medium">{active.title ?? active.topic}</p>
            {steps.map((s) => (
              <p key={s.label} className="flex items-center gap-2 text-sm">
                {s.done ? <CheckCircle2 className="size-4 text-primary" /> : busy ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : <Circle className="size-4 text-muted-foreground" />}
                {s.label}
              </p>
            ))}
            {active.status === "failed" && (
              <div className="space-y-2 pt-2">
                <p className="flex items-start gap-2 text-sm text-destructive"><XCircle className="mt-0.5 size-4 shrink-0" />{active.error}</p>
                <Button size="sm" variant="secondary" onClick={() => (active.prd ? runBuild(active.id) : prdFn({ data: { id: active.id } }).then(() => runBuild(active.id)))} disabled={busy}>Retry</Button>
              </div>
            )}
          </div>
        )}

        {active?.prd && (
          <details className="rounded-xl border border-border bg-card p-4" open={!active.html}>
            <summary className="cursor-pointer text-sm font-medium">PRD (edit karke dobara build kar sakte ho)</summary>
            <Textarea className="mt-3 font-mono text-xs" rows={14} value={prdDraft ?? active.prd} onChange={(e) => setPrdDraft(e.target.value)} />
            <Button size="sm" className="mt-2" disabled={busy} onClick={() => runBuild(active.id, prdDraft ?? active.prd ?? undefined)}>Is PRD se rebuild karo</Button>
          </details>
        )}

        {!!sites?.length && (
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Meri websites</p>
            <div className="mt-2 space-y-1.5">
              {sites.map((s) => (
                <button key={s.id} onClick={() => { setActiveId(s.id); setPrdDraft(null); }} className="flex w-full items-center justify-between rounded-lg border border-border bg-card px-3 py-2 text-left text-sm hover:border-primary/60">
                  <span className="truncate">{s.title ?? s.topic}</span>
                  <span className="ml-2 shrink-0 text-xs text-muted-foreground">{s.status}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="flex min-h-[70vh] flex-col p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">Live preview</p>
          {active?.html && (
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => openTab(active)}><ExternalLink className="mr-1 size-4" />Naye tab mein</Button>
              <Button size="sm" variant="secondary" onClick={() => download(active)}><Download className="mr-1 size-4" />Download</Button>
            </div>
          )}
        </div>
        <div className="flex-1 overflow-hidden rounded-xl border border-border bg-card">
          {active?.html ? (
            <iframe title="Website preview" srcDoc={active.html} sandbox="allow-scripts allow-forms allow-popups" className="h-full min-h-[70vh] w-full bg-background" />
          ) : (
            <div className="grid h-full min-h-[70vh] place-items-center p-6 text-center text-sm text-muted-foreground">
              {busy ? "Claude code likh raha hai — 1-3 minute lag sakte hain. Ready hote hi notification aayega." : "Yahan aapki website chalegi."}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
