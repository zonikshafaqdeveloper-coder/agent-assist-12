-- One-command autopilot: agent runs the whole plan by itself after planning.
ALTER TABLE public.agent_settings ADD COLUMN IF NOT EXISTS autopilot_mode boolean NOT NULL DEFAULT true;