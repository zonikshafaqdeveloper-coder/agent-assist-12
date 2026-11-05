# AutoPilot Agent roadmap

## Phase 1 — done
- Email + Google sign-in, per-user data isolation (RLS on every table)
- Agent chat with quick-action chips; plan generation via built-in Lovable AI
- Live task timeline: run all / run step / retry / edit / pause / stop, realtime updates
- Human approval gate with editable preview; auto-approve OFF by default
- Task history with re-run, brand profile, kill switch, allowed sites, daily email limit

## Phase 2 — done
- Manifest V3 Chrome extension in /extension (no build step), 6-digit pairing, command queue
- 27 commands incl. page snapshot with numbered refs, human-like click/type (CDP fallback),
  screenshots with ref markers, downloads, file-input uploads, clipboard, macros
- Vision loop (screenshot + snapshot → next action), max steps per task, selector retry with a
  fresh snapshot on failure, domain whitelist + permanent banking/password blocklist
- "Agent is controlling this tab" banner with STOP and Take over, Ctrl+Shift+X emergency stop,
  AutoPilot tab group, CAPTCHA/login/2FA pause, action log in agent_logs
- Site adapters: chatgpt.com, gemini.google.com, claude.ai, instagram.com, mail.google.com,
  google.com/maps — with generic fallback when a site changes
- Settings: pairing card, extension status, allowed sites, clipboard toggle, max steps,
  emergency stop; plus a Test browser control page
- Note: media capture/upload endpoints are live and used by the extension; the Media Library
  page itself lands in phase 3

## Phase 3 — done
- Image generation (API primary, browser fallback), Supabase Storage media library,
  caption/hashtag writer, Instagram posting via browser composite flow, scheduler + calendar
- Website Builder (/websites): PRD → generated site with preview/download

## Autopilot — done
- One command runs the whole task by itself (agent_settings.autopilot_mode, default ON);
  toggle in chat composer + Settings; approval gates and kill switch still pause/stop.

## Phase 4
- Gmail OAuth, drafts + approval + send, attachments, threads, sent log, contacts

## Phase 5
- Google Places lead finder, email enrichment with source/confidence, leads table,
  WhatsApp links, outreach campaigns with limits, opt-out list, reply/bounce tracking
