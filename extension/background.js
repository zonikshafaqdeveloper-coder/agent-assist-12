// AutoPilot Browser Bridge — service worker.
// Receives commands from the offscreen poller, enforces the safety rules, and
// executes them against real tabs (tabs/scripting/downloads/debugger APIs).

const STORE_KEYS = ["apiBase", "token", "deviceId", "whitelist", "allowClipboard", "log", "killFlag", "stoppedTaskId", "controlledTab"];

const BLOCKED_HOST_PATTERNS = [
  // Never automatable, no matter what the whitelist says.
  /(^|\.)paypal\./i,
  /(^|\.)stripe\.com$/i,
  /(^|\.)razorpay\./i,
  /(^|\.)onlinesbi\./i,
  /(^|\.)hdfcbank\./i,
  /(^|\.)icicibank\./i,
  /(^|\.)axisbank\./i,
  /(^|\.)kotak\./i,
  /(^|\.)netbanking\./i,
  /(^|\.)netbanking\./i,
  /(^|\.)lastpass\.com$/i,
  /(^|\.)1password\.com$/i,
  /(^|\.)bitwarden\.com$/i,
  /(^|\.)dashlane\.com$/i,
  /accounts\.google\.com$/i,
];

let state = {
  apiBase: "",
  token: "",
  deviceId: "",
  whitelist: [],
  allowClipboard: false,
  connected: false,
  log: [],
  killFlag: false,
  attachedTabs: [],
  controlledTab: null,
  actionTimes: [],
};

init();

async function init() {
  const stored = await chrome.storage.local.get(STORE_KEYS);
  state = { ...state, ...stored, log: stored.log ?? [] };
  if (state.token) startBridge();
  chrome.alarms.create("heartbeat", { periodInMinutes: 0.5 });
}

chrome.alarms.onAlarm.addListener(() => {
  // Waking the worker also re-creates the offscreen document if Chrome tore it down.
  if (state.token) startBridge();
});

chrome.runtime.onStartup.addListener(init);
chrome.runtime.onInstalled.addListener(init);

/* ---------------------------------------------------------------- */
/* Bridge lifecycle                                                  */
/* ---------------------------------------------------------------- */

async function ensureOffscreen() {
  const existing = await chrome.offscreen.hasDocument?.();
  if (existing) return;
  try {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["WORKERS"],
      justification: "Keeps the connection to the AutoPilot app alive while Chrome is open.",
    });
  } catch (error) {
    if (!String(error).includes("Only a single offscreen")) throw error;
  }
}

async function startBridge() {
  await ensureOffscreen();
  chrome.runtime
    .sendMessage({ target: "offscreen", type: "start", apiBase: state.apiBase, token: state.token })
    .catch(() => {});
}

async function save(patch) {
  state = { ...state, ...patch };
  const toStore = {};
  for (const key of STORE_KEYS) if (key in state) toStore[key] = state[key];
  await chrome.storage.local.set(toStore);
  chrome.runtime.sendMessage({ type: "state-changed" }).catch(() => {});
}

async function api(path, body) {
  const res = await fetch(`${state.apiBase}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-device-token": state.token },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `request failed (${res.status})`);
  return data;
}

function pushLog(action, domain, ok) {
  const log = [{ action, domain, ok, at: Date.now() }, ...state.log].slice(0, 20);
  save({ log });
}

/* ---------------------------------------------------------------- */
/* Messages from popup / offscreen / content scripts                  */
/* ---------------------------------------------------------------- */

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  (async () => {
    switch (msg?.type) {
      case "get-state":
        respond({
          apiBase: state.apiBase,
          token: state.token,
          connected: state.connected,
          whitelist: state.whitelist,
          log: state.log,
          killFlag: Boolean(state.killFlag),
        });
        return;

      case "pair": {
        try {
          await save({ apiBase: msg.apiBase });
          const res = await fetch(`${msg.apiBase}/api/public/extension/pair`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ code: msg.code, device_name: "Chrome" }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            respond({
              ok: false,
              error:
                data.error === "invalid_or_expired_code"
                  ? "That code is wrong or has expired. Generate a new one."
                  : "Pairing failed. Check the app address.",
            });
            return;
          }
          await save({ token: data.token, deviceId: data.device_id, killFlag: false });
          startBridge();
          respond({ ok: true });
        } catch {
          respond({ ok: false, error: "Could not reach the app. Check the address." });
        }
        return;
      }

      case "resume":
        await save({ killFlag: false, stoppedTaskId: null });
        respond({ ok: true });
        return;

      case "disconnect":
        await stopEverything();
        await save({ token: "", deviceId: "", connected: false });
        respond({ ok: true });
        return;

      case "bridge-state":
        state.connected = Boolean(msg.connected);
        if (msg.config) {
          await save({
            whitelist: msg.config.whitelist ?? [],
            allowClipboard: Boolean(msg.config.allow_clipboard),
          });
        }
        respond({ ok: true });
        return;

      case "run-command":
        respond({ ok: true });
        enqueueCommand(msg.command);
        return;

      case "agent-stop": // from the banner STOP button
        await stopEverything();
        respond({ ok: true });
        return;

      case "agent-takeover":
        await hideBanner();
        respond({ ok: true });
        return;

      default:
        respond({ ok: false });
    }
  })();
  return true; // async respond
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "emergency-stop") stopEverything();
});

async function stopEverything() {
  state.killFlag = true;
  await save({ killFlag: true, stoppedTaskId: state.currentTaskId ?? null });
  for (const tabId of state.attachedTabs) {
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      /* already gone */
    }
  }
  state.attachedTabs = [];
  await hideBanner();
  if (state.token) {
    // Tell the app so the timeline shows the stop.
    try {
      await api("/api/public/extension/result", {
        command_id: state.currentCommandId ?? "00000000-0000-0000-0000-000000000000",
        status: "cancelled",
        error: "stopped_by_user",
      });
    } catch {
      /* no running command */
    }
  }
  chrome.notifications.create({
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "AutoPilot stopped",
    message: "The agent is no longer controlling your browser.",
  });
}

/* ---------------------------------------------------------------- */
/* Safety                                                            */
/* ---------------------------------------------------------------- */

function hostAllowed(url) {
  // Blank / new-tab pages are fine: the agent navigates away from them.
  if (!url || /^(about:|chrome:\/\/newtab|chrome-search:|edge:\/\/newtab)/i.test(url)) return { ok: true };
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "bad_url" };
  }
  if (!/^https?:$/.test(parsed.protocol)) return { ok: true };
  const host = parsed.hostname.replace(/^www\./, "");
  // Every website is allowed; only banking/payment/password-manager sites stay blocked.
  if (BLOCKED_HOST_PATTERNS.some((re) => re.test(host))) {
    return { ok: false, reason: "domain_blocked" };
  }
  return { ok: true };
}

function rateLimited() {
  const now = Date.now();
  state.actionTimes = state.actionTimes.filter((t) => now - t < 60_000);
  if (state.actionTimes.length >= 60) return true;
  state.actionTimes.push(now);
  return false;
}

const READ_ONLY_ACTIONS = new Set([
  "list_tabs",
  "get_page_snapshot",
  "read_page_text",
  "screenshot",
  "extract_elements",
  "find_text",
  "wait_for",
  "wait_for_load",
]);

/* ---------------------------------------------------------------- */
/* Command execution                                                 */
/* ---------------------------------------------------------------- */

// One command at a time: overlapping commands fought over the same tab and
// the debugger ("Another debugger is already attached").
let commandQueue = Promise.resolve();
const seenCommands = new Set();
function enqueueCommand(command) {
  if (!command?.id || seenCommands.has(command.id)) return;
  seenCommands.add(command.id);
  if (seenCommands.size > 500) seenCommands.delete(seenCommands.values().next().value);
  commandQueue = commandQueue.then(() => handleCommand(command)).catch(() => {});
}

async function handleCommand(command) {
  state.currentCommandId = command.id;
  // STOP only blocks the task that was running when you pressed it. A new
  // task (or a manual test command) clears the stop automatically.
  if (state.killFlag && (command.task_id ?? null) !== (state.stoppedTaskId ?? null)) {
    await save({ killFlag: false, stoppedTaskId: null });
  } else if (state.killFlag && !command.task_id) {
    await save({ killFlag: false, stoppedTaskId: null });
  }
  state.currentTaskId = command.task_id ?? null;
  let domain = "";
  try {
    if (state.killFlag) throw new Error("stopped_by_user: you pressed STOP for this task. Start a new task or press Resume in the add-on.");
    if (rateLimited()) throw new Error("rate_limited: too many browser actions in one minute");

    const result = await execute(command.action, command.params ?? {}, command);
    domain = result?.__domain ?? domain;
    if (result) delete result.__domain;
    await api("/api/public/extension/result", {
      command_id: command.id,
      status: "done",
      result: result ?? {},
      log: { action: command.action, domain },
    });
    pushLog(command.action, domain, true);
  } catch (error) {
    const message = String(error?.message ?? error);
    let snapshot = null;
    try {
      // A fresh snapshot lets the agent retry with a different ref/selector.
      snapshot = await inPage(await activeTab(), "snapshot", {});
    } catch {
      /* page may be gone */
    }
    await api("/api/public/extension/result", {
      command_id: command.id,
      status: "failed",
      error: message.slice(0, 2000),
      result: snapshot ? { retry_snapshot: snapshot } : {},
      log: { action: command.action, domain },
    }).catch(() => {});
    pushLog(command.action, domain, false);
  } finally {
    state.currentCommandId = null;
  }
}

async function activeTab() {
  if (state.controlledTab) {
    const tab = await chrome.tabs.get(state.controlledTab).catch(() => null);
    if (tab) return tab;
    state.controlledTab = null;
  }
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) throw new Error("no_active_tab");
  return tab;
}

async function requireAllowedTab() {
  const tab = await activeTab();
  const verdict = hostAllowed(tab.url ?? "");
  if (!verdict.ok) throw new Error(`${verdict.reason}: ${tab.url}`);
  return tab;
}

/** Sends a job to the content script, injecting it first if needed. */
async function inPage(tab, job, payload) {
  try {
    return await chrome.tabs.sendMessage(tab.id, { __autopilot: true, job, payload });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ["banner.css"] });
    return chrome.tabs.sendMessage(tab.id, { __autopilot: true, job, payload });
  }
}

async function showBanner(tab) {
  // Remember the tab the agent works in, even if Chrome restarts the worker.
  if (state.controlledTab !== tab.id) await save({ controlledTab: tab.id });
  await inPage(tab, "show-banner", {}).catch(() => {});
}

async function hideBanner() {
  if (!state.controlledTab) return;
  const tab = await chrome.tabs.get(state.controlledTab).catch(() => null);
  if (tab) await inPage(tab, "hide-banner", {}).catch(() => {});
  await save({ controlledTab: null });
}

async function groupTab(tabId) {
  try {
    const groupId = await chrome.tabs.group({ tabIds: [tabId] });
    await chrome.tabGroups.update(groupId, { title: "AutoPilot", color: "green" });
  } catch {
    /* grouping is a nicety, never fatal */
  }
}

async function waitForLoad(tabId, timeout = 20000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab?.status === "complete") return tab;
    if (Date.now() > deadline) throw new Error("wait_for_load: page did not finish loading");
    await new Promise((r) => setTimeout(r, 300));
  }
}

const humanPause = () => new Promise((r) => setTimeout(r, 60 + Math.random() * 140));

async function execute(action, params, command) {
  // --- tabs and navigation -------------------------------------------------
  if (action === "open_url" || action === "new_tab") {
    let url = String(params.url ?? "about:blank").trim() || "about:blank";
    // "google.com" or "www.x.in" → add https:// so Chrome can open it.
    if (url !== "about:blank" && !/^[a-z][a-z0-9+.-]*:/i.test(url)) {
      url = url.includes(".") && !url.includes(" ")
        ? `https://${url}`
        : `https://www.google.com/search?q=${encodeURIComponent(url)}`;
    }
    if (url !== "about:blank") {
      const verdict = hostAllowed(url);
      if (!verdict.ok) throw new Error(`${verdict.reason}: ${url}`);
    }
    let tab;
    if (action === "new_tab" || params.new_tab) {
      tab = await chrome.tabs.create({ url, active: true });
      await groupTab(tab.id);
    } else {
      const current = await activeTab();
      tab = await chrome.tabs.update(current.id, { url });
    }
    await waitForLoad(tab.id).catch(() => {});
    await showBanner(await chrome.tabs.get(tab.id));
    const fresh = await chrome.tabs.get(tab.id);
    return { tab_id: tab.id, url: fresh.url, title: fresh.title, __domain: hostOf(fresh.url) };
  }

  if (action === "close_tab") {
    const tabId = params.tab_id ?? (await activeTab()).id;
    await chrome.tabs.remove(tabId);
    if (state.controlledTab === tabId) state.controlledTab = null;
    return { closed: tabId };
  }

  if (action === "switch_tab") {
    const tab = await chrome.tabs.update(params.tab_id, { active: true });
    state.controlledTab = tab.id;
    return { tab_id: tab.id, url: tab.url, title: tab.title, __domain: hostOf(tab.url) };
  }

  if (action === "list_tabs") {
    const tabs = await chrome.tabs.query({});
    return {
      tabs: tabs.map((t) => ({
        tab_id: t.id,
        url: t.url,
        title: t.title,
        active: t.active,
        allowed: hostAllowed(t.url ?? "").ok,
      })),
    };
  }

  if (action === "go_back" || action === "go_forward" || action === "reload") {
    const tab = await requireAllowedTab();
    if (action === "go_back") await chrome.tabs.goBack(tab.id);
    else if (action === "go_forward") await chrome.tabs.goForward(tab.id);
    else await chrome.tabs.reload(tab.id);
    const fresh = await waitForLoad(tab.id).catch(() => chrome.tabs.get(tab.id));
    return { url: fresh.url, title: fresh.title, __domain: hostOf(fresh.url) };
  }

  if (action === "wait_for_load") {
    const tab = await activeTab();
    const fresh = await waitForLoad(tab.id, params.timeout_ms ?? 20000);
    return { url: fresh.url, title: fresh.title, __domain: hostOf(fresh.url) };
  }

  // --- screenshots (service-worker side, needs tabs.captureVisibleTab) -----
  if (action === "screenshot") {
    const tab = await requireAllowedTab();
    if (params.with_refs) await inPage(tab, "mark-refs", {});
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: "png",
    });
    if (params.with_refs) await inPage(tab, "unmark-refs", {});
    const scaled = await downscale(dataUrl, 1280);
    return { screenshot_data_url: scaled, url: tab.url, __domain: hostOf(tab.url) };
  }

  // --- downloads / media ---------------------------------------------------
  if (action === "download_file") {
    const tab = await requireAllowedTab();
    const url = params.url ?? (await inPage(tab, "resolve-src", { ref: params.ref })).src;
    if (!url) throw new Error("download_file: nothing to download");
    const id = await chrome.downloads.download({ url, ...(params.filename ? { filename: params.filename } : {}) });
    const [item] = await chrome.downloads.search({ id });
    return { download_id: id, filename: item?.filename ?? null, __domain: hostOf(tab.url) };
  }

  if (action === "capture_image") {
    const tab = await requireAllowedTab();
    const { src } = await inPage(tab, "resolve-src", { ref: params.ref });
    if (!src) throw new Error("capture_image: no image at that ref");
    const blob = await (await fetch(src)).blob();
    const filename = (src.split("/").pop() ?? "image").split("?")[0] || "image.png";
    const signed = await api("/api/public/extension/media", {
      mode: "upload",
      filename: filename.includes(".") ? filename : `${filename}.png`,
      content_type: blob.type || "image/png",
      task_id: command.task_id ?? null,
      source: hostOf(tab.url),
    });
    const put = await fetch(signed.upload_url, {
      method: "PUT",
      headers: { "content-type": blob.type || "image/png" },
      body: blob,
    });
    if (!put.ok) throw new Error(`capture_image: upload failed (${put.status})`);
    return { asset_id: signed.asset_id, __domain: hostOf(tab.url) };
  }

  if (action === "upload_file_to_input") {
    const tab = await requireAllowedTab();
    await showBanner(tab);
    const ids = Array.isArray(params.asset_ids) ? params.asset_ids : params.asset_id ? [params.asset_id] : [];
    if (!ids.length) throw new Error("upload_file_to_input: pass asset_ids (from the Media Library / capture_images)");
    const target = await inPage(tab, "find-file-input", { ref: params.ref, selector: params.selector });
    if (target?.error) throw new Error(target.error);
    const files = await loadAssetFiles(ids);
    await attachFiles(tab, target.selector, files);
    await sleep(900);
    return withPage(tab, { uploaded: files.length });
  }

  // --- Instagram: whole Create-post flow, stops right before Share --------
  if (action === "instagram_post") return instagramPost(params);
  if (action === "instagram_share") return instagramShare();

  // --- LinkedIn: whole Create-post flow, stops right before Post ----------
  if (action === "linkedin_post") return linkedinPost(params);
  if (action === "linkedin_share") return linkedinShare();

  if (action === "paste_image_to_clipboard") {
    const tab = await requireAllowedTab();
    const signed = await api("/api/public/extension/media", { mode: "download", asset_id: params.asset_id });
    const blob = await (await fetch(signed.download_url)).blob();
    const res = await inPage(tab, "paste-image", {
      ref: params.ref,
      selector: params.selector,
      dataUrl: await blobToDataUrl(blob),
      filename: signed.filename,
      type: blob.type || "image/png",
    });
    return { ...res, __domain: hostOf(tab.url) };
  }

  // --- capture every big image on the page (or the chat reply) -----------
  if (action === "capture_images") {
    const tab = await requireAllowedTab();
    const list = params.src ? { images: [params.src] } : await inPage(tab, "page-images", {});
    const srcs = [...new Set((list?.images ?? []).slice(-(params.max ?? 6)))];
    const ids = await uploadImages(tab, srcs, command);
    if (!ids.length) throw new Error("capture_images: no big images found on this page");
    // Also save the real image files to the user's Downloads folder.
    let downloaded = 0;
    if (params.download_to_disk !== false) {
      for (let i = 0; i < srcs.length; i++) {
        try {
          const ext = (srcs[i].split("?")[0].match(/\.(png|jpe?g|webp|gif)$/i)?.[1] ?? "png")
            .toLowerCase()
            .replace("jpeg", "jpg");
          await chrome.downloads.download({
            url: srcs[i],
            filename: `AutoPilot/captured-${Date.now()}-${i + 1}.${ext}`,
            conflictAction: "uniquify",
          });
          downloaded++;
        } catch {
          /* some hosts block direct downloads; the Media Library copy still worked */
        }
      }
    }
    return { asset_ids: ids, downloaded_files: downloaded, __domain: hostOf(tab.url) };
  }

  // --- ChatGPT / Gemini / Claude: type a prompt, send, wait, collect -------
  if (action === "ai_chat") {
    return aiChat(params, command);
  }

  // --- trusted (real) clicks, typing and key presses ----------------------
  if (action === "click" || action === "type" || action === "press_key") {
    const tab = await requireAllowedTab();
    await showBanner(tab);
    await humanPause();
    if (action === "press_key") {
      await trustedKey(tab.id, params.key ?? "Enter", params.modifiers ?? []);
      await sleep(600);
      return withPage(tab, { pressed: params.key ?? "Enter" });
    }
    const spot = await inPage(tab, "locate", params);
    if (spot?.error) {
      if (action === "click" && params.x != null && params.y != null) {
        await trustedClick(tab.id, params.x, params.y);
        await sleep(700);
        return withPage(tab, { clicked: "coordinates" });
      }
      throw new Error(spot.error);
    }
    if (action === "click") {
      await trustedClick(tab.id, spot.x, spot.y);
      await sleep(450);
      const interrupt = (await inPage(tab, "snapshot", {}).catch(() => null))?.interrupt;
      if (interrupt) throw new Error(`${interrupt}: please handle this screen yourself, then press Continue`);
      return withPage(tab, { clicked: spot.label });
    }
    await trustedType(tab.id, spot, String(params.text ?? ""), Boolean(params.clear_first ?? true));
    if (params.press_enter) {
      await sleep(300);
      await trustedKey(tab.id, "Enter", []);
    }
    await sleep(600);
    return withPage(tab, { typed_into: spot.label });
  }

  if (action === "get_clipboard" || action === "set_clipboard") {
    if (!state.allowClipboard) throw new Error("clipboard_disabled: turn on Allow clipboard in Settings");
    const tab = await requireAllowedTab();
    const res = await inPage(tab, action === "get_clipboard" ? "clipboard-read" : "clipboard-write", {
      text: params.text ?? "",
    });
    return { ...res, __domain: hostOf(tab.url) };
  }

  // --- everything else happens inside the page ----------------------------
  const tab = await requireAllowedTab();
  await showBanner(tab);
  if (!READ_ONLY_ACTIONS.has(action)) await humanPause();

  const jobMap = {
    get_page_snapshot: "snapshot",
    read_page_text: "read-text",
    extract_elements: "extract",
    find_text: "find-text",
    click: "click",
    type: "type",
    press_key: "press-key",
    hover: "hover",
    select_option: "select-option",
    scroll: "scroll",
    drag_drop: "drag-drop",
    wait_for: "wait-for",
    run_macro: "run-macro",
  };
  const job = jobMap[action];
  if (!job) throw new Error(`unknown_action: ${action}`);

  const res = await inPage(tab, job, params);
  if (res?.error) throw new Error(res.error);

  // Typing into React inputs occasionally needs the CDP fallback.


  if (res?.interrupt) throw new Error(`${res.interrupt}: please handle this screen yourself, then press Continue`);

  if (["scroll", "hover", "select_option", "drag_drop", "run_macro"].includes(action)) {
    await sleep(500);
    return withPage(tab, res);
  }
  const fresh = await chrome.tabs.get(tab.id);
  return { ...res, url: fresh.url, title: fresh.title, __domain: hostOf(fresh.url) };
}

/* ---------------------------------------------------------------- */
/* Helpers for the agent's bigger moves                              */
/* ---------------------------------------------------------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Adds a fresh page snapshot to a result, so the agent always sees the page. */
async function withPage(tab, res) {
  const fresh = await chrome.tabs.get(tab.id).catch(() => tab);
  const page = await inPage(fresh, "snapshot", {}).catch(() => null);
  return { ...(res ?? {}), url: fresh.url, title: fresh.title, page, __domain: hostOf(fresh.url) };
}

/** Downloads Media Library files (in parallel) so they can go into a file input. */
async function loadAssetFiles(ids) {
  return Promise.all(
    ids.slice(0, 10).map(async (id) => {
      const signed = await api("/api/public/extension/media", { mode: "download", asset_id: id });
      const blob = await (await fetch(signed.download_url)).blob();
      return { id, dataUrl: await blobToDataUrl(blob), filename: signed.filename, type: blob.type || "image/jpeg", url: signed.download_url };
    }),
  );
}

/** Puts files into a page's file input: in-page first, then the debugger route. */
async function attachFiles(tab, selector, files) {
  const res = await inPage(tab, "set-file-input", { selector, files }).catch(() => null);
  if (res?.ok) return;
  const paths = [];
  for (const f of files) {
    const dlId = await chrome.downloads.download({ url: f.url, filename: `AutoPilot/${f.filename}`, conflictAction: "overwrite" });
    paths.push(await waitForDownload(dlId));
  }
  const doc = await cdp(tab.id, "DOM.getDocument", { depth: -1, pierce: true });
  const node = await cdp(tab.id, "DOM.querySelector", { nodeId: doc.root.nodeId, selector });
  await cdp(tab.id, "DOM.setFileInputFiles", { nodeId: node.nodeId, files: paths });
}

/** Waits until the page reports `what` (an Instagram part), then clicks it for real. */
async function igClick(tab, what, timeout = 10000, optional = false) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (state.killFlag) throw new Error("stopped_by_user");
    const hit = await inPage(tab, "ig-find", { what }).catch(() => null);
    if (hit?.found) {
      const spot = await inPage(tab, "locate", { ref: hit.ref });
      if (!spot?.error) {
        await trustedClick(tab.id, spot.x, spot.y);
        return true;
      }
    }
    if (Date.now() > deadline) {
      if (optional) return false;
      throw new Error(`instagram: could not find the "${what}" button${hit?.disabled ? " (it is greyed out)" : ""}`);
    }
    await sleep(350);
  }
}

async function igWait(tab, check, timeout) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (state.killFlag) throw new Error("stopped_by_user");
    const st = await inPage(tab, "ig-state", {}).catch(() => null);
    if (st && check(st)) return st;
    if (Date.now() > deadline) return st;
    await sleep(400);
  }
}

async function instagramTab() {
  const [existing] = await chrome.tabs.query({ url: ["*://www.instagram.com/*", "*://instagram.com/*"] });
  let tab;
  if (existing) {
    tab = await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
  } else {
    tab = await chrome.tabs.create({ url: "https://www.instagram.com/", active: true });
    await groupTab(tab.id);
  }
  await waitForLoad(tab.id).catch(() => {});
  await save({ controlledTab: tab.id });
  const fresh = await chrome.tabs.get(tab.id);
  await showBanner(fresh);
  return fresh;
}

async function instagramPost(params) {
  const ids = Array.isArray(params.asset_ids) ? params.asset_ids : params.asset_id ? [params.asset_id] : [];
  if (!ids.length) throw new Error("instagram_post: pass asset_ids (the pictures to post)");
  const filesPromise = loadAssetFiles(ids); // download while Instagram opens
  filesPromise.catch(() => {});
  const tab = await instagramTab();

  const st = await igWait(tab, (s) => s.logged_in, 4000);
  if (st && !st.logged_in) throw new Error("login_page_detected: please log in to Instagram in this tab, then run the step again");

  // Open Create → Post, unless the upload dialog is already showing.
  let input = await inPage(tab, "ig-file-input", {}).catch(() => null);
  if (!input?.in_dialog) {
    await igClick(tab, "create", 15000);
    await sleep(700);
    await igClick(tab, "post-menu", 2500, true);
    const deadline = Date.now() + 10000;
    for (;;) {
      input = await inPage(tab, "ig-file-input", {}).catch(() => null);
      if (input?.found && input.in_dialog) break;
      if (Date.now() > deadline) {
        if (input?.found) break;
        throw new Error("instagram: the Create post window did not open");
      }
      await sleep(350);
    }
  }

  const files = await filesPromise;
  await attachFiles(tab, input.selector, input.multiple ? files : files.slice(0, 1));

  // Crop screen → Next, filters screen → Next. Dismiss any "OK" tips first.
  await sleep(1200);
  await igClick(tab, "ok", 800, true);
  await igClick(tab, "next", 25000);
  await sleep(900);
  await igClick(tab, "next", 10000);
  await sleep(900);

  const caption = String(params.caption ?? "").trim();
  if (caption) {
    const deadline = Date.now() + 8000;
    let box = null;
    while (!box) {
      const hit = await inPage(tab, "ig-find", { what: "caption" }).catch(() => null);
      if (hit?.found) box = hit;
      else if (Date.now() > deadline) throw new Error("instagram: caption box not found");
      else await sleep(300);
    }
    const spot = await inPage(tab, "locate", { ref: box.ref });
    if (spot?.error) throw new Error(spot.error);
    await trustedType(tab.id, spot, caption.slice(0, 2200), true);
    await sleep(300);
  }

  const ready = await inPage(tab, "ig-find", { what: "share" }).catch(() => null);
  return withPage(tab, {
    ready_to_share: Boolean(ready?.found),
    uploaded: files.length,
    caption_typed: Boolean(caption),
    note: "Everything is filled in. Next: instagram_share (needs approval).",
  });
}

async function instagramShare() {
  const tab = await instagramTab();
  await igClick(tab, "share", 8000);
  const st = await igWait(tab, (s) => s.shared || s.failed, 90000);
  if (st?.failed) throw new Error("instagram: Instagram said the post could not be shared — check the tab");
  if (!st?.shared) return withPage(tab, { shared: "unknown", note: "Clicked Share; Instagram has not confirmed yet — check the tab" });
  await sleep(500);
  await igClick(tab, "ok", 1000, true);
  return withPage(tab, { shared: true });
}

/* ------------------------- LinkedIn one-shot flow ------------------------ */

async function linkedinTab() {
  const [existing] = await chrome.tabs.query({ url: ["*://www.linkedin.com/*"] });
  let tab;
  if (existing) {
    tab = await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
  } else {
    tab = await chrome.tabs.create({ url: "https://www.linkedin.com/feed/", active: true });
    await groupTab(tab.id);
  }
  await waitForLoad(tab.id).catch(() => {});
  await save({ controlledTab: tab.id });
  const fresh = await chrome.tabs.get(tab.id);
  await showBanner(fresh);
  return fresh;
}

/** Waits until the page reports `what` (a LinkedIn part), then clicks it for real. */
async function liClick(tab, what, timeout = 10000, optional = false) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (state.killFlag) throw new Error("stopped_by_user");
    const hit = await inPage(tab, "li-find", { what }).catch(() => null);
    if (hit?.found) {
      const spot = await inPage(tab, "locate", { ref: hit.ref });
      if (!spot?.error) {
        await trustedClick(tab.id, spot.x, spot.y);
        return true;
      }
    }
    if (Date.now() > deadline) {
      if (optional) return false;
      throw new Error(`linkedin: could not find the "${what}" button${hit?.disabled ? " (it is greyed out)" : ""}`);
    }
    await sleep(350);
  }
}

async function linkedinPost(params) {
  const ids = Array.isArray(params.asset_ids) ? params.asset_ids : params.asset_id ? [params.asset_id] : [];
  const text = String(params.text ?? params.caption ?? "").trim();
  if (!ids.length && !text) throw new Error("linkedin_post: pass asset_ids and/or text (the pictures and the post text)");
  const filesPromise = ids.length ? loadAssetFiles(ids) : null; // download while LinkedIn opens
  filesPromise?.catch(() => {});
  const tab = await linkedinTab();

  const st = await inPage(tab, "li-state", {}).catch(() => null);
  if (st && !st.logged_in) throw new Error("login_page_detected: please log in to LinkedIn in this tab, then run the step again");

  // Open the "Start a post" composer, unless it is already open.
  let dialogOpen = (await inPage(tab, "li-state", {}).catch(() => null))?.dialog_open;
  if (!dialogOpen) {
    await liClick(tab, "start", 15000);
    await sleep(1000);
  }

  // Attach pictures through the media picker (skip for text-only posts).
  if (ids.length) {
    await liClick(tab, "media", 12000, true);
    await sleep(800);
    let input = null;
    const deadline = Date.now() + 10000;
    for (;;) {
      input = await inPage(tab, "li-file-input", {}).catch(() => null);
      if (input?.found) break;
      if (Date.now() > deadline) {
        // Fallback: any image file input on the page.
        const any = await inPage(tab, "find-file-input", {}).catch(() => null);
        if (any?.selector) input = { found: true, selector: any.selector, multiple: any.multiple };
        if (input) break;
        throw new Error("linkedin: the photo picker did not open");
      }
      await sleep(350);
    }
    const files = await filesPromise;
    await attachFiles(tab, input.selector, input.multiple ? files : files.slice(0, 1));
    await sleep(1500);
    await liClick(tab, "done", 90000); // waits until LinkedIn finishes processing
    await sleep(900);
  }

  if (text) {
    const hit = await inPage(tab, "li-find", { what: "editor" }).catch(() => null);
    if (!hit?.found) throw new Error("linkedin: the text editor is not open");
    const spot = await inPage(tab, "locate", { ref: hit.ref });
    if (spot?.error) throw new Error(spot.error);
    await trustedType(tab.id, spot, text.slice(0, 3000), true);
    await sleep(400);
  }

  const ready = await inPage(tab, "li-find", { what: "post" }).catch(() => null);
  return withPage(tab, {
    ready_to_post: Boolean(ready?.found && !ready?.disabled),
    attached: ids.length,
    text_typed: Boolean(text),
    note: "Everything is filled in. Next: linkedin_share (needs approval).",
  });
}

async function linkedinShare() {
  const tab = await linkedinTab();
  await liClick(tab, "post", 8000);
  const started = Date.now();
  const deadline = started + 90000;
  let st = null;
  for (;;) {
    if (state.killFlag) throw new Error("stopped_by_user");
    await sleep(700);
    st = await inPage(tab, "li-state", {}).catch(() => null);
    if (st?.success) break;
    if (st && !st.dialog_open && !st.uploading && Date.now() - started > 3000) break; // composer closed
    if (Date.now() > deadline) break;
  }
  if (st?.dialog_open) throw new Error("linkedin: the post window is still open — the Post button may not have worked; check the tab");
  if (!st?.success) {
    return withPage(tab, {
      posted: "unknown",
      note: "Clicked Post; LinkedIn has not confirmed yet — verify on the page before finishing.",
    });
  }
  return withPage(tab, { posted: true });
}

async function waitForDownload(id, timeout = 60000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const [item] = await chrome.downloads.search({ id });
    if (item?.state === "complete") return item.filename;
    if (item?.state === "interrupted") throw new Error("download_failed");
    if (Date.now() > deadline) throw new Error("download_timeout");
    await sleep(500);
  }
}

/** Uploads image srcs from the page into the Media Library; returns asset ids. */
async function uploadImages(tab, srcs, command) {
  const ids = [];
  for (const src of srcs) {
    try {
      let blob = null;
      const inPageData = await inPage(tab, "image-data", { src }).catch(() => null);
      if (inPageData?.dataUrl) blob = await (await fetch(inPageData.dataUrl)).blob();
      else {
        const res = await fetch(src, { credentials: "include" });
        if (res.ok) blob = await res.blob();
      }
      if (!blob || blob.size < 2000) continue;
      const type = blob.type && blob.type.startsWith("image/") ? blob.type : "image/png";
      const ext = type.split("/")[1]?.replace("jpeg", "jpg") ?? "png";
      const signed = await api("/api/public/extension/media", {
        mode: "upload",
        filename: `${hostOf(tab.url).replace(/\./g, "-")}-${Date.now()}.${ext}`,
        content_type: type,
        task_id: command?.task_id ?? null,
        source: hostOf(tab.url),
      });
      const put = await fetch(signed.upload_url, { method: "PUT", headers: { "content-type": type }, body: blob });
      if (put.ok) ids.push(signed.asset_id);
    } catch {
      /* skip unreadable image */
    }
  }
  return ids;
}

const AI_URLS = {
  chatgpt: "https://chatgpt.com/",
  gemini: "https://gemini.google.com/app",
  claude: "https://claude.ai/new",
};

/**
 * Opens ChatGPT / Gemini / Claude in a new tab, types the prompt with real
 * keystrokes, sends it, waits for the full answer and saves any pictures.
 */
async function aiChat(params, command) {
  const siteKey = String(params.site ?? "gemini").toLowerCase().replace(/[^a-z]/g, "");
  const url = AI_URLS[siteKey] ?? AI_URLS.gemini;
  const prompt = String(params.prompt ?? "").trim();
  if (!prompt) throw new Error("ai_chat: prompt is empty");

  const tab = await chrome.tabs.create({ url, active: true });
  await groupTab(tab.id);
  await waitForLoad(tab.id).catch(() => {});
  await save({ controlledTab: tab.id });

  // Wait for the chat box (sites render it a moment after load).
  let composer = null;
  for (let i = 0; i < 20 && !composer; i++) {
    await sleep(800);
    const res = await inPage(tab, "ai-composer", {}).catch(() => null);
    if (res?.ref) composer = res;
  }
  if (!composer) {
    const snap = await inPage(tab, "snapshot", {}).catch(() => null);
    if (snap?.interrupt) throw new Error(`${snap.interrupt}: please log in to ${hostOf(url)} in this tab, then run the step again`);
    throw new Error(`composer_not_found: could not find the chat box on ${hostOf(url)} — are you logged in?`);
  }
  await showBanner(await chrome.tabs.get(tab.id));

  const before = await inPage(tab, "ai-status", {}).catch(() => ({ reply_count: 0 }));
  const spot = await inPage(tab, "locate", { ref: composer.ref });
  if (spot?.error) throw new Error(spot.error);
  await trustedType(tab.id, spot, prompt, true);
  await sleep(500);

  // Send: real Enter first, then the Send button if the text is still there.
  await trustedKey(tab.id, "Enter", []);
  await sleep(1200);
  let status = await inPage(tab, "ai-status", {}).catch(() => null);
  const stillThere = (await inPage(tab, "active-text", {}).catch(() => ({ text: "" })))?.text ?? "";
  if (!status?.busy && (status?.reply_count ?? 0) <= (before?.reply_count ?? 0) && stillThere.includes(prompt.slice(0, 15))) {
    const send = await inPage(tab, "ai-send-button", {}).catch(() => null);
    if (send?.found) {
      const s = await inPage(tab, "locate", { ref: send.ref });
      if (!s?.error) await trustedClick(tab.id, s.x, s.y);
    }
  }

  // Wait for the reply to finish (pictures can take a couple of minutes).
  const wantImages = Boolean(params.want_images);
  const deadline = Date.now() + Math.min(Number(params.timeout_ms ?? 240000), 280000);
  let calm = 0;
  let lastText = "";
  for (;;) {
    await sleep(2000);
    if (state.killFlag) throw new Error("stopped_by_user");
    status = await inPage(tab, "ai-status", {}).catch(() => null);
    const started = (status?.reply_count ?? 0) > (before?.reply_count ?? 0) || status?.busy;
    const steady = status && !status.busy && status.last_text === lastText;
    lastText = status?.last_text ?? "";
    if (started && steady) calm++;
    else calm = 0;
    const imagesReady = !wantImages || (status?.images?.length ?? 0) > 0;
    if (calm >= 3 && imagesReady) break;
    if (calm >= 15) break; // finished, just no pictures
    if (Date.now() > deadline) break;
  }

  let assetIds = [];
  if (wantImages || (status?.images?.length ?? 0) > 0) {
    let srcs = status?.images ?? [];
    if (!srcs.length) srcs = (await inPage(tab, "page-images", {}).catch(() => ({ images: [] })))?.images ?? [];
    assetIds = await uploadImages(tab, [...new Set(srcs)].slice(-(params.max_images ?? 6)), command);
  }

  return {
    site: hostOf(url),
    tab_id: tab.id,
    reply_text: (status?.last_text ?? "").slice(0, 6000),
    images_found: status?.images?.length ?? 0,
    asset_ids: assetIds,
    finished: calm >= 3,
    __domain: hostOf(url),
  };
}

/* --- trusted input through the debugger protocol ------------------------ */

const attachedAt = new Map();

async function ensureDebugger(tabId) {
  if (!state.attachedTabs.includes(tabId)) {
    try {
      await chrome.debugger.attach({ tabId }, "1.3");
    } catch (error) {
      const msg = String(error?.message ?? error);
      if (/another debugger is already attached/i.test(msg)) {
        // A stale attachment from this add-on (e.g. after a worker restart): drop and retry once.
        await chrome.debugger.detach({ tabId }).catch(() => {});
        await new Promise((r) => setTimeout(r, 300));
        try {
          await chrome.debugger.attach({ tabId }, "1.3");
        } catch (again) {
          throw new Error(
            "Chrome DevTools or another extension is controlling this tab. Close DevTools on that tab and try again.",
          );
        }
      } else if (!/already attached/i.test(msg)) throw error;
    }
    state.attachedTabs = [...new Set([...state.attachedTabs, tabId])];
  }
  attachedAt.set(tabId, Date.now());
  // Detach after 2 minutes without agent input so Chrome's "debugging" bar goes away.
  setTimeout(async () => {
    if (Date.now() - (attachedAt.get(tabId) ?? 0) >= 115000 && state.attachedTabs.includes(tabId)) {
      await chrome.debugger.detach({ tabId }).catch(() => {});
      state.attachedTabs = state.attachedTabs.filter((id) => id !== tabId);
    }
  }, 120000);
}

async function cdp(tabId, method, params) {
  await ensureDebugger(tabId);
  try {
    return await chrome.debugger.sendCommand({ tabId }, method, params);
  } catch (error) {
    // The page navigated or the debugger was dropped: re-attach once.
    state.attachedTabs = state.attachedTabs.filter((id) => id !== tabId);
    await ensureDebugger(tabId);
    return chrome.debugger.sendCommand({ tabId }, method, params);
  }
}

const lastMouse = new Map();

/** Real mouse: glides to the point (so hover menus open), then presses. */
async function trustedClick(tabId, x, y) {
  const from = lastMouse.get(tabId) ?? { x: x - 60, y: y - 40 };
  chrome.tabs.sendMessage(tabId, { __autopilot: true, job: "cursor", payload: { x, y } }).catch(() => {});
  for (let i = 1; i <= 4; i++) {
    const t = i / 4;
    await cdp(tabId, "Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: Math.round(from.x + (x - from.x) * t),
      y: Math.round(from.y + (y - from.y) * t),
    });
    await sleep(12);
  }
  lastMouse.set(tabId, { x, y });
  await sleep(30 + Math.random() * 40);
  chrome.tabs.sendMessage(tabId, { __autopilot: true, job: "cursor", payload: { x, y, press: true } }).catch(() => {});
  await cdp(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await sleep(30 + Math.random() * 40);
  await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

const KEYS = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Tab: { code: "Tab", keyCode: 9 },
  Escape: { code: "Escape", keyCode: 27 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Delete: { code: "Delete", keyCode: 46 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  PageDown: { code: "PageDown", keyCode: 34 },
  PageUp: { code: "PageUp", keyCode: 33 },
  Space: { code: "Space", keyCode: 32, text: " ", key: " " },
};

async function trustedKey(tabId, key, modifiers) {
  const mods = (modifiers ?? []).map((m) => String(m).toLowerCase());
  const flag = (mods.includes("alt") ? 1 : 0) | (mods.includes("ctrl") ? 2 : 0) | (mods.includes("meta") ? 4 : 0) | (mods.includes("shift") ? 8 : 0);
  const info = KEYS[key] ?? (key.length === 1
    ? { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), text: key }
    : { code: key, keyCode: 0 });
  const base = { key: info.key ?? key, code: info.code, windowsVirtualKeyCode: info.keyCode, nativeVirtualKeyCode: info.keyCode, modifiers: flag };
  const withText = info.text && !(flag & 7); // plain or Shift only
  const commands = (flag & 6) && key.toLowerCase() === "a" ? { commands: ["selectAll"] } : {};
  await cdp(tabId, "Input.dispatchKeyEvent", { type: withText ? "keyDown" : "rawKeyDown", ...base, ...commands, ...(withText ? { text: info.text, unmodifiedText: info.text } : {}) });
  await sleep(30 + Math.random() * 50);
  await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

async function trustedType(tabId, spot, text, clearFirst) {
  // Focus with a real click.
  await trustedClick(tabId, spot.x, spot.y);
  await sleep(120);
  if (clearFirst) {
    const platform = await chrome.runtime.getPlatformInfo();
    await trustedKey(tabId, "a", [platform.os === "mac" ? "meta" : "ctrl"]);
    await trustedKey(tabId, "Backspace", []);
  }
  // Type in small chunks with short random pauses — fast but human-paced.
  const lines = text.split("\n");
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    for (let i = 0; i < line.length; ) {
      const size = 8 + Math.floor(Math.random() * 10);
      await cdp(tabId, "Input.insertText", { text: line.slice(i, i + size) });
      i += size;
      await sleep(8 + Math.random() * 25);
    }
    // New line inside chat boxes: Shift+Enter (plain Enter would send).
    if (li < lines.length - 1) await trustedKey(tabId, "Enter", ["shift"]);
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

async function blobToDataUrl(blob) {
  const buffer = await blob.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return `data:${blob.type || "application/octet-stream"};base64,${btoa(binary)}`;
}

/** Downscales a PNG data URL to maxWidth using OffscreenCanvas. */
async function downscale(dataUrl, maxWidth) {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const bitmap = await createImageBitmap(blob);
    if (bitmap.width <= maxWidth) return dataUrl;
    const scale = maxWidth / bitmap.width;
    const canvas = new OffscreenCanvas(maxWidth, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const out = await canvas.convertToBlob({ type: "image/png" });
    return await blobToDataUrl(out);
  } catch {
    return dataUrl;
  }
}

/* --- debugger helpers (always detached when finished) ------------------- */

async function withDebugger(tabId, fn) {
  await ensureDebugger(tabId);
  await fn();
}

function sendDebugger(tabId, method, params) {
  return cdp(tabId, method, params);
}

// Clean up if a controlled tab disappears.
chrome.tabs.onRemoved.addListener((tabId) => {
  if (state.controlledTab === tabId) state.controlledTab = null;
  state.attachedTabs = state.attachedTabs.filter((id) => id !== tabId);
});

// If you close Chrome's "debugging this browser" bar, forget the attachment.
chrome.debugger.onDetach.addListener((source) => {
  state.attachedTabs = state.attachedTabs.filter((id) => id !== source.tabId);
});
