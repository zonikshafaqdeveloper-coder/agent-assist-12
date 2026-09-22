-- Phase 3: media metadata, Instagram connection, scheduled posts, insights

ALTER TABLE public.media_assets
  ADD COLUMN IF NOT EXISTS width integer,
  ADD COLUMN IF NOT EXISTS height integer,
  ADD COLUMN IF NOT EXISTS mime text,
  ADD COLUMN IF NOT EXISTS alt_text text,
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';

ALTER TABLE public.agent_settings
  ADD COLUMN IF NOT EXISTS image_provider text NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS daily_post_limit integer NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'Asia/Kolkata';

-- Public-safe Instagram account info (owner readable)
CREATE TABLE IF NOT EXISTS public.instagram_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  ig_user_id text NOT NULL,
  username text,
  profile_picture_url text,
  account_type text,
  token_expires_at timestamptz,
  needs_reconnect boolean NOT NULL DEFAULT false,
  connected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, DELETE ON public.instagram_accounts TO authenticated;
GRANT ALL ON public.instagram_accounts TO service_role;
ALTER TABLE public.instagram_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own instagram account" ON public.instagram_accounts;
CREATE POLICY "own instagram account" ON public.instagram_accounts
  FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Tokens live in their own table with NO client access at all.
CREATE TABLE IF NOT EXISTS public.instagram_tokens (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  access_token text NOT NULL,
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.instagram_tokens TO service_role;
ALTER TABLE public.instagram_tokens ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.instagram_oauth_states (
  state text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.instagram_oauth_states TO service_role;
ALTER TABLE public.instagram_oauth_states ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.scheduled_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id uuid REFERENCES public.tasks(id) ON DELETE SET NULL,
  type text NOT NULL DEFAULT 'image',
  media_ids uuid[] NOT NULL DEFAULT '{}',
  caption text,
  hashtags text,
  alt_text text,
  scheduled_for timestamptz,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  status text NOT NULL DEFAULT 'draft',
  instagram_media_id text,
  permalink text,
  error text,
  attempts integer NOT NULL DEFAULT 0,
  approved_by uuid,
  approved_at timestamptz,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS scheduled_posts_due_idx ON public.scheduled_posts (status, scheduled_for);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scheduled_posts TO authenticated;
GRANT ALL ON public.scheduled_posts TO service_role;
ALTER TABLE public.scheduled_posts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own scheduled posts" ON public.scheduled_posts;
CREATE POLICY "own scheduled posts" ON public.scheduled_posts
  FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.post_insights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  instagram_media_id text NOT NULL,
  permalink text,
  media_type text,
  caption text,
  likes integer,
  comments integer,
  reach integer,
  impressions integer,
  posted_at timestamptz,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, instagram_media_id)
);
GRANT SELECT, DELETE ON public.post_insights TO authenticated;
GRANT ALL ON public.post_insights TO service_role;
ALTER TABLE public.post_insights ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own post insights" ON public.post_insights;
CREATE POLICY "own post insights" ON public.post_insights
  FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);