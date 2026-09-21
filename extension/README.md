# AutoPilot Browser Bridge

This is the Chrome add-on that lets your AutoPilot Agent app use your own
Chrome browser — the one where you are already signed in to Instagram, Gmail
and everything else. Your passwords are never stored or read by the app.

## Install it (about 2 minutes)

1. Download this `extension` folder to your computer (keep all the files
   together in one folder).
2. Open Chrome and type `chrome://extensions` in the address bar, then press
   Enter.
3. Turn on **Developer mode** with the switch in the top-right corner.
4. Click **Load unpacked** (top-left).
5. Choose the `extension` folder you downloaded, and click Select.
6. "AutoPilot Browser Bridge" now appears in the list. Click the puzzle-piece
   icon in Chrome's toolbar and click the pin next to it, so the icon stays
   visible.

## Pair it with your app

1. In the app, go to **Settings → Chrome extension** and click
   **Generate pairing code**. You get a 6-digit code that lasts 5 minutes.
2. Click the AutoPilot icon in Chrome's toolbar.
3. Check the app address shown in the popup (it is filled in for you), type
   the 6-digit code, and click **Pair**.
4. The popup should say **Connected**. The app's Settings page will show the
   same thing.

If the code doesn't work, generate a fresh one — codes expire after 5 minutes
and can only be used once.

## Using it safely

- The agent only acts on the sites listed in your app settings. Anything else
  is refused, and the app asks you whether to allow that site.
- Banking, payment and password-manager pages can never be automated, and the
  agent never reads or types into a password box.
- While the agent is working, a bar appears at the top of the page:
  **"🤖 AutoPilot Agent is controlling this tab"** with a big red **STOP**
  button and a **Take over** button.
- Emergency stop from anywhere: press **Ctrl+Shift+X** (Cmd+Shift+X on a Mac),
  or click **Disconnect and Stop Agent** in the popup.
- If a login screen, CAPTCHA or a two-step verification screen shows up, the
  agent stops and waits for you to handle it, then continues when you say so.
- Tabs the agent opens are grouped together under the label **AutoPilot** so
  you can always see which ones they are.

## What's in here

| File | What it does |
| --- | --- |
| `manifest.json` | Chrome's description of the add-on |
| `background.js` | Runs the commands: tabs, screenshots, downloads, uploads |
| `offscreen.html` / `offscreen.js` | Keeps the connection to the app alive |
| `content.js` | Reads the page and does the clicking and typing |
| `adapters/` | Extra know-how for ChatGPT, Gemini, Claude, Instagram, Gmail and Google Maps |
| `popup.html` / `popup.js` / `popup.css` | The panel behind the toolbar icon |
| `banner.css` | The "agent is controlling this tab" bar |

## Troubleshooting

- **Popup says Disconnected** — click the icon and pair again with a fresh
  code. Chrome sometimes pauses add-ons; opening the popup wakes it up.
- **Nothing happens on a site** — check the site is in your allowed list in
  Settings.
- **A site changed its layout** — the agent falls back to reading the page and
  clicking by what it sees, so it usually still works; it will tell you in the
  task timeline if it gets stuck.
