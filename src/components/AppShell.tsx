import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import {
  Bot,
  Globe,
  CalendarDays,
  Images,
  ListChecks,
  Mail,
  Menu,
  MonitorSmartphone,
  Plug,
  Settings as SettingsIcon,
  Users,
  LogOut,
  Download,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/agent", label: "Agent Chat", icon: Bot, ready: true },
  { to: "/tasks", label: "Tasks", icon: ListChecks, ready: true },
  { to: "/websites", label: "Website Builder", icon: Globe, ready: true },
  { to: "/media", label: "Media Library", icon: Images, ready: true },
  { to: "/calendar", label: "Calendar", icon: CalendarDays, ready: true },
  { to: "/integrations", label: "Integrations", icon: Plug, ready: true },
  { to: "/browser-test", label: "Test browser", icon: MonitorSmartphone, ready: true },
  { to: "/settings", label: "Settings", icon: SettingsIcon, ready: true },
] as const;

const SOON = [
  { label: "Leads", icon: Users },
  { label: "Campaigns", icon: Mail },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="flex min-h-screen bg-background md:h-screen md:overflow-hidden">
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-sidebar-border bg-sidebar p-4 transition-transform md:static md:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="mb-6 flex items-center gap-2 px-2">
          <div className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground">
            <Bot className="size-4" />
          </div>
          <div className="leading-tight">
            <p className="text-sm font-semibold">AutoPilot</p>
            <p className="text-[11px] text-muted-foreground">Agent</p>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <nav className="space-y-1">
            {NAV.map(({ to, label, icon: Icon }) => (
              <Link
                key={to}
                to={to}
                onClick={() => setOpen(false)}
                className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent"
                activeProps={{ className: "bg-sidebar-accent font-medium text-primary" }}
              >
                <Icon className="size-4" />
                {label}
              </Link>
            ))}
          </nav>

          <p className="mt-6 px-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Coming next
          </p>
          <div className="mt-2 space-y-1 opacity-50">
            {SOON.map(({ label, icon: Icon }) => (
              <div
                key={label}
                className="flex cursor-not-allowed items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground"
              >
                <Icon className="size-4" />
                {label}
              </div>
            ))}
          </div>
        </div>

        <a
          href="/autopilot-browser-bridge.zip"
          download
          className="mt-auto flex items-center gap-3 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
        >
          <Download className="size-4" />
          Install extension
        </a>
        <button
          onClick={signOut}
          className="mt-2 flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
        >
          <LogOut className="size-4" />
          Sign out
        </button>
      </aside>

      {open && (
        <button
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-black/60 md:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-border px-4 py-3 md:hidden">
          <button onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu className="size-5" />
          </button>
          <span className="text-sm font-semibold">AutoPilot Agent</span>
        </header>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
