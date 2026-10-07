import { createFileRoute, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { toast } from "sonner";
import { ExtensionCard } from "@/components/ExtensionCard";
import { InstagramCard } from "@/components/InstagramCard";
import { GeminiKeysCard } from "@/components/GeminiKeysCard";

export const Route = createFileRoute("/_authenticated/integrations")({
  validateSearch: (search: Record<string, unknown>) => ({
    instagram: typeof search["instagram"] === "string" ? (search["instagram"] as string) : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Integrations — AutoPilot Agent" },
      {
        name: "description",
        content: "Connect Instagram and your browser so the agent can work for you.",
      },
      { property: "og:title", content: "Integrations — AutoPilot Agent" },
      { property: "og:description", content: "Instagram, Chrome and the keys the agent uses." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: IntegrationsPage,
});

function IntegrationsPage() {
  const search = useSearch({ from: "/_authenticated/integrations" });

  useEffect(() => {
    if (!search.instagram) return;
    if (search.instagram === "connected") toast.success("Instagram connected.");
    else toast.error(search.instagram);
  }, [search.instagram]);

  return (
    <div className="mx-auto max-w-3xl p-6 pb-20">
      <h1 className="text-xl font-semibold">Integrations</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        The accounts and tools the agent is allowed to use on your behalf.
      </p>

      <div className="mt-6 space-y-4">
        <GeminiKeysCard />
        <InstagramCard />
        <ExtensionCard />

        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="font-medium">Image engines</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Pictures are made with the built-in engine by default. If you have your own OpenAI or
            Google (Gemini) key, ask me in chat and I will open a secure form to save it — the agent
            then prefers your key and falls back automatically when one fails.
          </p>
        </section>
      </div>
    </div>
  );
}
