// Lets the user save as many free Gemini (Google AI Studio) keys as they want.
// The agent falls back to them, one after another, when Lovable AI runs out.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { KeyRound, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type KeyRow = { id: string; label: string | null; last4: string; created_at: string };

export function GeminiKeysCard() {
  const qc = useQueryClient();
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);

  const { data: keys = [] } = useQuery({
    queryKey: ["gemini-keys"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ai_keys")
        .select("id, label, last4, created_at")
        .eq("provider", "gemini")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as KeyRow[];
    },
  });

  async function add() {
    const value = key.trim();
    if (value.length < 20) {
      toast.error("Ye key poori nahi lag rahi. Google AI Studio se poori key copy karein.");
      return;
    }
    setSaving(true);
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from("ai_keys").insert({
      user_id: u.user!.id,
      provider: "gemini",
      label: label.trim() || `Key ${keys.length + 1}`,
      api_key: value,
      last4: value.slice(-4),
    });
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setKey("");
    setLabel("");
    toast.success("Gemini key saved.");
    qc.invalidateQueries({ queryKey: ["gemini-keys"] });
  }

  async function remove(id: string) {
    const { error } = await supabase.from("ai_keys").delete().eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    qc.invalidateQueries({ queryKey: ["gemini-keys"] });
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-primary" />
        <h2 className="font-medium">Gemini keys (free backup)</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Jitni chahein utni free Gemini keys add karein (AIza... ya AQ.... dono chalti hain). Lovable
        AI khatam hone par agent inhe ek ke baad ek use karega — ek ki limit poori ho toh agli.
        Key yahan se banayein: aistudio.google.com/apikey
      </p>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Input
          placeholder="Name (optional)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className="sm:w-40"
        />
        <Input
          type="password"
          placeholder="Paste Gemini API key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          autoComplete="off"
        />
        <Button onClick={add} disabled={saving}>
          {saving ? "Saving…" : "Add key"}
        </Button>
      </div>

      <ul className="mt-4 space-y-2">
        {keys.length === 0 && (
          <li className="text-sm text-muted-foreground">Abhi koi key saved nahi hai.</li>
        )}
        {keys.map((k, i) => (
          <li
            key={k.id}
            className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm"
          >
            <span>
              {i + 1}. {k.label ?? "Key"} <span className="text-muted-foreground">••••{k.last4}</span>
            </span>
            <Button size="icon" variant="ghost" onClick={() => remove(k.id)} aria-label="Delete key">
              <Trash2 className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
