# Your AI Co-Pilot

Build a full-stack web app called "AutoPilot Agent": a personal AI agent that takes a plain-language task from me and executes it end to end across my browser and connected accounts. Stack: React + TypeScript + Tailwind + shadcn/ui, Supabase (auth, Postgres, storage, realtime, edge functions). Dark, modern, ChatGPT-like UI.

## 1. Core Agent (brain)

- Chat interface where I type tasks like "Create 3 images for a Diwali offer, write caption + hashtags, and post on my Instagram".

- Agent loop using the Anthropic Claude API (model selectable in settings; API key stored in Supabase secrets). Flow: understand task -> make step-by-step plan -> show plan -> execute step by step with tool calls -> report result.

- Live "Task Timeline" panel showing each step, status (pending/running/done/failed), screenshots, and logs. Ability to Pause, Stop, Retry, and Edit any step.

- Task history saved in Supabase, with the ability to re-run a task.

- HUMAN APPROVAL GATE: before any irreversible action (publishing a post, sending an email, sending bulk email) the agent must show a preview (image + caption / full email text + recipients) and wait for my "Approve" or "Edit" click. Add a settings toggle "Auto-approve" that is OFF by default.

## 2. Browser Control (Chrome Extension)

- Also generate a Manifest V3 Chrome extension (in /extension folder) that I load unpacked and pair with the web app using a pairing code.

- Extension connects to the app through Supabase Realtime and executes commands: open_url, new_tab, switch_tab, click(selector or text), type(selector, text), press_key, scroll, wait_for, read_page_text, screenshot, download_file, upload_file_to_input, extract_elements.

- Agent uses screenshots + page text to decide the next action (vision loop), and retries with a different selector if an action fails.

- Extension only acts on domains I whitelist in settings, and shows a visible "Agent is controlling this tab" banner with a big STOP button.

- Site adapters for: chatgpt.com, gemini.google.com, claude.ai, instagram.com, mail.google.com, google.com/maps. The agent may open these in my already logged-in browser session (I log in manually; the app never stores my passwords).

## 3. Content Creation and Instagram Posting

- Image generation: primary via API (OpenAI Images API or Gemini image model, keys in settings). Fallback: browser flow, where the extension opens chatgpt.com or gemini.google.com, pastes the prompt, waits for the image, and downloads it.

- Save all generated media in Supabase Storage with a Media Library page.

- Caption writer: agent writes caption, 15-25 relevant hashtags, CTA, and emoji suggestions, in my brand voice. Settings page has "Brand Profile" (business name, niche, tone, language: English/Hindi/Hinglish, default hashtags).

- Publishing: primary via Instagram Graph API (Instagram Business account connected via Meta OAuth): single image, carousel, reels. Fallback: browser flow on instagram.com through the extension.

- Post Scheduler: schedule posts for later; show a content calendar.

## 4. Email (Gmail)

- Connect Gmail via Google OAuth (gmail.send, gmail.compose, gmail.readonly).

- Commands like "Email Rahul about tomorrow's meeting": agent drafts the email, saves it as a Gmail draft, shows preview, and sends only after my approval.

- Support attachments (from Media Library or lead exports), reply to threads, and a Sent log.

- Contacts table with name, email, tags.

## 5. Local Business Lead Finder (Google Maps)

- Command example: "Find dentists in Panvel without a website; give me phone numbers and emails".

- Data sources, in order: (a) Google Places API (Text Search + Place Details) using my API key; (b) if allowed, browser extraction from Google Maps via the extension for extra fields.

- For each business capture: name, category, address, phone, Google Maps URL, rating, review count, website (yes/no), opening hours.

- Filters: "no website", "has website", min rating, category, radius/city, keyword.

- Email enrichment: for businesses with no email listed, the agent checks their public Facebook page, Instagram bio, JustDial/IndiaMart listing, or website contact page (only public pages) and extracts any public contact email. Mark each email with its source and a confidence level. If no email is found, mark "phone only" and still keep the lead.

- Leads page: sortable/filterable table, dedupe by phone/place_id, tags, status (New/Contacted/Replied/Not interested), notes, and one-click export to CSV/XLSX.

- Add "Send to WhatsApp list": generate click-to-chat wa.me links for leads with phone numbers.

## 6. Outreach Campaigns

- From Leads, select a group and click "Email these leads". Agent writes a personalized email per lead (business name, category, location; e.g. offering website/design/marketing services depending on my Brand Profile), shows previews, and sends through Gmail only after my approval.

- Compliance built in: sending limits (default 30 emails/day, random 45-120 sec delay between emails), every email includes a clear opt-out line and my business identity, an Unsubscribe/Do-Not-Contact list that is always respected, and no sending to anyone marked Not interested.

- Track sent / replied / bounced by reading Gmail threads. Show simple campaign analytics.

## 7. Integrations and Settings page

- Cards to connect/disconnect: Gmail, Instagram (Meta), Google Maps/Places API key, OpenAI, Gemini, Claude, Chrome Extension status.

- Domain whitelist, daily limits, auto-approve toggle, Brand Profile, kill switch that stops all agent activity instantly.

- Security: all keys/tokens encrypted in Supabase secrets, Row Level Security on every table, never log secrets, per-user data isolation.

## 8. Database tables

profiles, brand_profiles, tasks, task_steps, media_assets, scheduled_posts, contacts, leads, lead_emails, campaigns, campaign_messages, do_not_contact, integrations, agent_logs.

## 9. UX

- Left sidebar: Agent Chat, Tasks, Media Library, Leads, Campaigns, Calendar, Integrations, Settings.

- Quick-action chips on chat home: "Create Instagram post", "Find local leads", "Write email", "Research on the web".

- Mobile responsive. Show clear error messages and always let me take over manually.

Build in phases: (1) auth + chat + agent loop + task timeline, (2) Chrome extension + browser control, (3) image generation + Instagram, (4) Gmail, (5) Lead Finder + Campaigns. Start with phase 1 and 2, make them fully working, then continue.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://agent-assist-12.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/dd1ad5cb-c60c-4ab7-9a3b-a8c343fe9e91).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
