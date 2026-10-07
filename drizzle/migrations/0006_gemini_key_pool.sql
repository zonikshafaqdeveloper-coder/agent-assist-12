CREATE TABLE public.ai_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  provider text NOT NULL DEFAULT 'gemini',
  label text,
  api_key text NOT NULL,
  last4 text NOT NULL,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT (id, user_id, provider, label, last4, last_error, created_at) ON public.ai_keys TO authenticated;
GRANT INSERT (user_id, provider, label, api_key, last4), DELETE ON public.ai_keys TO authenticated;
GRANT ALL ON public.ai_keys TO service_role;
ALTER TABLE public.ai_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own keys select" ON public.ai_keys FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "own keys insert" ON public.ai_keys FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own keys delete" ON public.ai_keys FOR DELETE TO authenticated USING (auth.uid() = user_id);