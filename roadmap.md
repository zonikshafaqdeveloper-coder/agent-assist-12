# AutoPilot Agent roadmap

## Phase 1 — done
- Email + Google sign-in, per-user data isolation (RLS on every table)
- Agent chat with quick-action chips; plan generation via built-in Lovable AI
- Live task timeline: run all / run step / retry / edit / pause / stop, realtime updates
- Human approval gate with editable preview; auto-approve OFF by default
- Task history with re-run, brand profile, kill switch, allowed sites, daily email limit

## Phase 2 — next
- Manifest V3 Chrome extension in /extension, pairing code, realtime command channel
- Commands: open_url, new_tab, switch_tab, click, type, press_key, scroll, wait_for,
  read_page_text, screenshot, download_file, upload_file_to_input, extract_elements
- Vision loop (screenshot + page text), selector retry, domain whitelist enforcement,
  "Agent is controlling this tab" banner with STOP, site adapters

## Phase 3
- Image generation (API primary, browser fallback), Supabase Storage media library,
  caption/hashtag writer, Instagram Graph API publishing, scheduler + calendar

## Phase 4
- Gmail OAuth, drafts + approval + send, attachments, threads, sent log, contacts

## Phase 5
- Google Places lead finder, email enrichment with source/confidence, leads table,
  WhatsApp links, outreach campaigns with limits, opt-out list, reply/bounce tracking
