CREATE TABLE public.extension_pairings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  code text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX extension_pairings_code_idx ON public.extension_pairings(code);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.extension_pairings TO authenticated;
GRANT ALL ON public.extension_pairings TO service_role;
ALTER TABLE public.extension_pairings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own pairings" ON public.extension_pairings FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TABLE public.extension_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_name text NOT NULL DEFAULT 'Chrome',
  token_hash text NOT NULL,
  status text NOT NULL DEFAULT 'connected',
  last_seen timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX extension_devices_user_idx ON public.extension_devices(user_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.extension_devices TO authenticated;
GRANT ALL ON public.extension_devices TO service_role;
ALTER TABLE public.extension_devices ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own devices" ON public.extension_devices FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TABLE public.browser_commands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES public.extension_devices(id) ON DELETE CASCADE,
  task_id uuid REFERENCES public.tasks(id) ON DELETE CASCADE,
  step_id uuid REFERENCES public.task_steps(id) ON DELETE CASCADE,
  action text NOT NULL,
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  result jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX browser_commands_device_idx ON public.browser_commands(device_id, status);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.browser_commands TO authenticated;
GRANT ALL ON public.browser_commands TO service_role;
ALTER TABLE public.browser_commands ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own commands" ON public.browser_commands FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TABLE public.media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id uuid REFERENCES public.tasks(id) ON DELETE SET NULL,
  storage_path text NOT NULL,
  kind text NOT NULL DEFAULT 'image',
  source text,
  prompt text,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.media_assets TO authenticated;
GRANT ALL ON public.media_assets TO service_role;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own media" ON public.media_assets FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

ALTER TABLE public.agent_settings
  ADD COLUMN IF NOT EXISTS allow_clipboard boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_steps integer NOT NULL DEFAULT 40;

ALTER PUBLICATION supabase_realtime ADD TABLE public.browser_commands;
ALTER PUBLICATION supabase_realtime ADD TABLE public.extension_devices;