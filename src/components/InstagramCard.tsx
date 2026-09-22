import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AlertTriangle, Instagram, Link2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  disconnectInstagram,
  getInstagramAccount,
  startInstagramConnect,
  testInstagram,
} from "@/lib/instagram.functions";

/** Connect / disconnect Instagram and verify the connection without posting. */
export function InstagramCard() {
  const queryClient = useQueryClient();
  const status = useServerFn(getInstagramAccount);
  const start = useServerFn(startInstagramConnect);
  const disconnect = useServerFn(disconnectInstagram);
  const test = useServerFn(testInstagram);
  const [testResult, setTestResult] = useState<{
    username: string | null;
    posts: Array<{ id: string; permalink: string | null; caption: string; likes: number | null }>;
  } | null>(null);

  const { data } = useQuery({ queryKey: ["instagram"], queryFn: () => status() });

  const connectMutation = useMutation({
    mutationFn: () => start({ data: { origin: window.location.origin } }),
    onSuccess: (res) => {
      window.location.href = res.url;
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const disconnectMutation = useMutation({
    mutationFn: () => disconnect(),
    onSuccess: () => {
      setTestResult(null);
      queryClient.invalidateQueries({ queryKey: ["instagram"] });
      toast.success("Instagram disconnected.");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const testMutation = useMutation({
    mutationFn: () => test(),
    onSuccess: (res) => {
      setTestResult(res);
      toast.success(`Connected as @${res.username ?? "your account"}.`);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const account = data?.account ?? null;
  const expiry = account?.token_expires_at
    ? new Date(account.token_expires_at).toLocaleDateString()
    : null;

  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-medium">
          <Instagram className="size-4" /> Instagram
        </h2>
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-medium ${
            account && !account.needs_reconnect
              ? "bg-primary/15 text-primary"
              : account
                ? "bg-warning/15 text-warning"
                : "bg-muted text-muted-foreground"
          }`}
        >
          {account ? (account.needs_reconnect ? "Needs reconnecting" : "Connected") : "Not connected"}
        </span>
      </div>

      {account ? (
        <div className="mt-4 flex items-center gap-3">
          {account.profile_picture_url ? (
            <img
              src={account.profile_picture_url}
              alt=""
              className="size-12 rounded-full object-cover"
            />
          ) : (
            <div className="grid size-12 place-items-center rounded-full bg-muted">
              <Instagram className="size-5 text-muted-foreground" />
            </div>
          )}
          <div className="text-sm">
            <p className="font-medium">@{account.username ?? account.ig_user_id}</p>
            <p className="text-xs text-muted-foreground">
              {account.account_type ?? "professional account"}
              {expiry ? ` · access valid until ${expiry}` : ""}
            </p>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          Connect your Instagram professional account so the agent can post for you after your
          approval.
        </p>
      )}

      {account?.needs_reconnect ? (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/5 p-3 text-xs text-warning">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          Instagram stopped accepting your access. Reconnect to keep posting.
        </div>
      ) : null}

      {!data?.configured ? (
        <p className="mt-4 rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
          Add your Meta app ID and secret first — ask me in chat and I will open the secure form.
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => connectMutation.mutate()} disabled={connectMutation.isPending}>
          <Link2 className="size-4" /> {account ? "Reconnect Instagram" : "Connect Instagram"}
        </Button>
        {account ? (
          <>
            <Button
              variant="outline"
              onClick={() => testMutation.mutate()}
              disabled={testMutation.isPending}
            >
              <RefreshCw className={`size-4 ${testMutation.isPending ? "animate-spin" : ""}`} /> Test
              Instagram
            </Button>
            <Button
              variant="ghost"
              onClick={() => disconnectMutation.mutate()}
              disabled={disconnectMutation.isPending}
            >
              Disconnect
            </Button>
          </>
        ) : null}
      </div>

      {testResult ? (
        <div className="mt-4 rounded-xl border border-border p-3">
          <p className="text-sm font-medium">@{testResult.username} — nothing was posted</p>
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
            {testResult.posts.length ? (
              testResult.posts.map((p) => (
                <li key={p.id}>
                  {p.likes ?? 0} likes ·{" "}
                  {p.permalink ? (
                    <a className="underline" href={p.permalink} target="_blank" rel="noreferrer">
                      {p.caption || "view post"}
                    </a>
                  ) : (
                    p.caption || "post"
                  )}
                </li>
              ))
            ) : (
              <li>No posts on the account yet.</li>
            )}
          </ul>
        </div>
      ) : null}

      <details className="mt-4 rounded-xl border border-border p-3 text-xs text-muted-foreground">
        <summary className="cursor-pointer text-sm font-medium text-foreground">
          How to set up your Meta app
        </summary>
        <ol className="mt-2 list-decimal space-y-1 pl-4">
          <li>Switch your Instagram account to Business or Creator in the Instagram app.</li>
          <li>
            Go to developers.facebook.com, create an app, and add the product “Instagram” (Instagram
            API with Instagram Login).
          </li>
          <li>
            In that product's settings, add this exact redirect address:{" "}
            <span className="font-mono">{`${typeof window === "undefined" ? "" : window.location.origin}/api/public/instagram/callback`}</span>
          </li>
          <li>Add yourself as an app admin/tester so posting works before app review.</li>
          <li>Copy the app ID and app secret, then ask me in chat to save them securely.</li>
        </ol>
      </details>
    </section>
  );
}
