import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Rocket, ShieldAlert } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ExtensionCard } from "@/components/ExtensionCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Settings — AutoPilot Agent" },
      {
        name: "description",
        content: "Brand voice, approval rules, allowed sites and the kill switch.",
      },
      { property: "og:title", content: "Settings — AutoPilot Agent" },
      { property: "og:description", content: "Control how the agent behaves and what it may touch." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SettingsPage,
});

const MODELS = [
  { id: "openai/gpt-6-astra", label: "Most capable (recommended)" },
  { id: "openai/gpt-5.5", label: "Strong reasoning" },
  { id: "google/gemini-3.8-flash", label: "Fast and cheap" },
];

function SettingsPage() {
  const queryClient = useQueryClient();

  const { data } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => {
      const { data: user } = await supabase.auth.getUser();
      const uid = user.user!.id;
      const [settings, brand] = await Promise.all([
        supabase.from("agent_settings").select("*").eq("user_id", uid).maybeSingle(),
        supabase.from("brand_profiles").select("*").eq("user_id", uid).maybeSingle(),
      ]);
      return { uid, settings: settings.data, brand: brand.data };
    },
  });

  const [agent, setAgent] = useState({
    model: "openai/gpt-6-astra",
    auto_approve: false,
    autopilot_mode: true,
    kill_switch: false,
    allow_clipboard: false,
    max_steps: 40,
    image_provider: "auto",
    daily_post_limit: 3,
    daily_email_limit: 30,
    domains: "instagram.com, mail.google.com, google.com",
  });
  const [brand, setBrand] = useState({
    business_name: "",
    niche: "",
    tone: "friendly",
    language: "English",
    default_hashtags: "",
  });

  useEffect(() => {
    if (!data) return;
    if (data.settings) {
      setAgent({
        model: data.settings.model,
        auto_approve: data.settings.auto_approve,
        autopilot_mode: data.settings.autopilot_mode ?? true,
        kill_switch: data.settings.kill_switch,
        allow_clipboard: data.settings.allow_clipboard ?? false,
        max_steps: data.settings.max_steps ?? 40,
        image_provider: data.settings.image_provider ?? "auto",
        daily_post_limit: data.settings.daily_post_limit ?? 3,
        daily_email_limit: data.settings.daily_email_limit,
        domains: (data.settings.domain_whitelist ?? []).join(", "),
      });
    }
    if (data.brand) {
      setBrand({
        business_name: data.brand.business_name ?? "",
        niche: data.brand.niche ?? "",
        tone: data.brand.tone ?? "friendly",
        language: data.brand.language ?? "English",
        default_hashtags: data.brand.default_hashtags ?? "",
      });
    }
  }, [data]);

  async function save() {
    if (!data) return;
    const [a, b] = await Promise.all([
      supabase.from("agent_settings").upsert({
        user_id: data.uid,
        model: agent.model,
        auto_approve: agent.auto_approve,
        autopilot_mode: agent.autopilot_mode,
        kill_switch: agent.kill_switch,
        allow_clipboard: agent.allow_clipboard,
        max_steps: Math.min(Math.max(Number(agent.max_steps) || 40, 1), 200),
        image_provider: agent.image_provider,
        daily_post_limit: Math.min(Math.max(Number(agent.daily_post_limit) || 3, 1), 10),
        daily_email_limit: Number(agent.daily_email_limit) || 30,
        domain_whitelist: agent.domains
          .split(",")
          .map((d) => d.trim())
          .filter(Boolean),
        updated_at: new Date().toISOString(),
      }),
      supabase.from("brand_profiles").upsert({
        user_id: data.uid,
        ...brand,
        updated_at: new Date().toISOString(),
      }),
    ]);
    if (a.error || b.error) {
      toast.error(a.error?.message ?? b.error?.message ?? "Could not save.");
      return;
    }
    queryClient.invalidateQueries({ queryKey: ["settings"] });
    toast.success("Settings saved.");
  }

  return (
    <div className="mx-auto max-w-3xl p-6 pb-20">
      <h1 className="text-xl font-semibold">Settings</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        How the agent writes, what it may touch, and when it must ask you first.
      </p>

      <div className="mt-6 space-y-4">
        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="font-medium">Agent behaviour</h2>
          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label>AI model</Label>
              <Select value={agent.model} onValueChange={(v) => setAgent({ ...agent, model: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MODELS.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-start justify-between gap-4 rounded-xl border border-primary/40 bg-primary/5 p-4">
              <div>
                <p className="flex items-center gap-2 text-sm font-medium">
                  <Rocket className="size-4 text-primary" /> Autopilot
                </p>
                <p className="text-xs text-muted-foreground">
                  On: one command is enough — the agent plans and runs everything by itself. Risky
                  actions still wait for your approval.
                </p>
              </div>
              <Switch
                checked={agent.autopilot_mode}
                onCheckedChange={(v) => setAgent({ ...agent, autopilot_mode: v })}
              />
            </div>

            <div className="flex items-start justify-between gap-4 rounded-xl border border-border p-4">
              <div>
                <p className="text-sm font-medium">Auto-approve</p>
                <p className="text-xs text-muted-foreground">
                  Off means posting, emailing and anything irreversible waits for you.
                </p>
              </div>
              <Switch
                checked={agent.auto_approve}
                onCheckedChange={(v) => setAgent({ ...agent, auto_approve: v })}
              />
            </div>

            <div className="flex items-start justify-between gap-4 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
              <div>
                <p className="flex items-center gap-2 text-sm font-medium text-destructive">
                  <ShieldAlert className="size-4" /> Kill switch
                </p>
                <p className="text-xs text-muted-foreground">
                  Stops the agent from starting or running anything at all.
                </p>
              </div>
              <Switch
                checked={agent.kill_switch}
                onCheckedChange={(v) => setAgent({ ...agent, kill_switch: v })}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="limit">Daily email limit</Label>
                <Input
                  id="limit"
                  type="number"
                  min={1}
                  value={agent.daily_email_limit}
                  onChange={(e) =>
                    setAgent({ ...agent, daily_email_limit: Number(e.target.value) })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label>Picture engine</Label>
                <Select
                  value={agent.image_provider}
                  onValueChange={(v) => setAgent({ ...agent, image_provider: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Automatic (your key first)</SelectItem>
                    <SelectItem value="lovable">Built-in engine</SelectItem>
                    <SelectItem value="openai">Your OpenAI key</SelectItem>
                    <SelectItem value="gemini">Your Gemini key</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="posts">Instagram posts per day</Label>
                <Input
                  id="posts"
                  type="number"
                  min={1}
                  max={10}
                  value={agent.daily_post_limit}
                  onChange={(e) => setAgent({ ...agent, daily_post_limit: Number(e.target.value) })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="steps">Max browser steps per task</Label>
                <Input
                  id="steps"
                  type="number"
                  min={1}
                  max={200}
                  value={agent.max_steps}
                  onChange={(e) => setAgent({ ...agent, max_steps: Number(e.target.value) })}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="domains">Allowed sites</Label>
                <Input
                  id="domains"
                  value={agent.domains}
                  onChange={(e) => setAgent({ ...agent, domains: e.target.value })}
                  placeholder="instagram.com, mail.google.com, google.com/maps"
                />
                <p className="text-xs text-muted-foreground">
                  The agent refuses to touch anything else. Banking, payment and password pages can
                  never be added.
                </p>
              </div>
            </div>

            <div className="flex items-start justify-between gap-4 rounded-xl border border-border p-4">
              <div>
                <p className="text-sm font-medium">Allow clipboard</p>
                <p className="text-xs text-muted-foreground">
                  Lets the agent copy and paste through your clipboard. Off by default.
                </p>
              </div>
              <Switch
                checked={agent.allow_clipboard}
                onCheckedChange={(v) => setAgent({ ...agent, allow_clipboard: v })}
              />
            </div>
          </div>
        </section>

        <ExtensionCard />


        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="font-medium">Brand profile</h2>
          <p className="text-xs text-muted-foreground">
            Used for every caption, email and post the agent writes.
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="biz">Business name</Label>
              <Input
                id="biz"
                value={brand.business_name}
                onChange={(e) => setBrand({ ...brand, business_name: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="niche">Niche</Label>
              <Input
                id="niche"
                value={brand.niche}
                onChange={(e) => setBrand({ ...brand, niche: e.target.value })}
                placeholder="Web design for local businesses"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tone">Tone</Label>
              <Input
                id="tone"
                value={brand.tone}
                onChange={(e) => setBrand({ ...brand, tone: e.target.value })}
                placeholder="friendly, confident"
              />
            </div>
            <div className="space-y-2">
              <Label>Language</Label>
              <Select
                value={brand.language}
                onValueChange={(v) => setBrand({ ...brand, language: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="English">English</SelectItem>
                  <SelectItem value="Hindi">Hindi</SelectItem>
                  <SelectItem value="Hinglish">Hinglish</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="tags">Default hashtags</Label>
              <Textarea
                id="tags"
                rows={2}
                value={brand.default_hashtags}
                onChange={(e) => setBrand({ ...brand, default_hashtags: e.target.value })}
                placeholder="#webdesign #panvel #smallbusiness"
              />
            </div>
          </div>
        </section>

        <Button onClick={save}>Save settings</Button>
      </div>
    </div>
  );
}
