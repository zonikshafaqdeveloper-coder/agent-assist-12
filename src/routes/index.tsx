import { createFileRoute, Link } from "@tanstack/react-router";
import { Bot, ListChecks, ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "AutoPilot Agent — your personal AI operator" },
      {
        name: "description",
        content:
          "Type a task in plain language. AutoPilot Agent plans it, runs it step by step, and asks before anything goes public.",
      },
      { property: "og:title", content: "AutoPilot Agent — your personal AI operator" },
      {
        property: "og:description",
        content: "Plain-language tasks, planned and executed step by step with your approval.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Landing,
});

const FEATURES = [
  {
    icon: Sparkles,
    title: "Plans before it acts",
    body: "Describe the outcome. The agent breaks it into clear steps you can edit before anything runs.",
  },
  {
    icon: ListChecks,
    title: "Live task timeline",
    body: "Watch each step run, pause it, retry it, or take over manually at any point.",
  },
  {
    icon: ShieldCheck,
    title: "You approve the risky bits",
    body: "Posting, emailing or anything irreversible waits for your approval. Auto-approve stays off.",
  },
];

function Landing() {
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-2">
          <div className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground">
            <Bot className="size-5" />
          </div>
          <span className="font-semibold">AutoPilot Agent</span>
        </div>
        <Button asChild variant="secondary">
          <Link to="/auth">Sign in</Link>
        </Button>
      </header>

      <section className="glow-panel mx-auto max-w-4xl px-6 py-20 text-center">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-primary">Phase 1 live</p>
        <h1 className="mt-4 text-4xl font-semibold leading-tight sm:text-6xl">
          One chat box. Your whole workflow.
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-base text-muted-foreground sm:text-lg">
          Tell the agent what you want done — a Diwali offer post, an email to a client, research on a
          market. It plans the steps, writes the work, and waits for your go-ahead before anything
          goes out.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Button asChild size="lg">
            <Link to="/auth">Start a task</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <a href="/autopilot-browser-bridge.zip" download>
              Install Chrome extension
            </a>
          </Button>
        </div>
      </section>

      <section className="mx-auto grid max-w-5xl gap-4 px-6 pb-24 sm:grid-cols-3">
        {FEATURES.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-2xl border border-border bg-card p-6">
            <Icon className="size-5 text-primary" />
            <h2 className="mt-4 font-medium">{title}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{body}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
