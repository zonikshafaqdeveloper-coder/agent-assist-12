// AutoPilot Browser Bridge — service worker.
// Receives commands from the offscreen poller, enforces the safety rules, and
// executes them against real tabs (tabs/scripting/downloads/debugger APIs).

const STORE_KEYS = ["apiBase", "token", "deviceId", "whitelist", "allowClipboard", "log", "killFlag", "stoppedTaskId"];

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
        handleCommand(msg.command);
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
  state.controlledTab = tab.id;
  await inPage(tab, "show-banner", {}).catch(() => {});
}

async function hideBanner() {
  if (!state.controlledTab) return;
  const tab = await chrome.tabs.get(state.controlledTab).catch(() => null);
  if (tab) await inPage(tab, "hide-banner", {}).catch(() => {});
  state.controlledTab = null;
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

const humanPause = () => new Promise((r) => setTimeout(r, 120 + Math.random() * 380));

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

  if (action === "upload_file_to_input" || action === "paste_image_to_clipboard") {
    const tab = await requireAllowedTab();
    const signed = await api("/api/public/extension/media", {
      mode: "download",
      asset_id: params.asset_id,
    });
    const blob = await (await fetch(signed.download_url)).blob();
    const dataUrl = await blobToDataUrl(blob);
    const job = action === "upload_file_to_input" ? "set-file-input" : "paste-image";
    const res = await inPage(tab, job, {
      ref: params.ref,
      selector: params.selector,
      dataUrl,
      filename: signed.filename,
      type: blob.type || "image/png",
    });
    if (!res?.ok && action === "upload_file_to_input") {
      // Fallback: drive the file chooser with the debugger protocol.
      await withDebugger(tab.id, async () => {
        const doc = await sendDebugger(tab.id, "DOM.getDocument", {});
        const node = await sendDebugger(tab.id, "DOM.querySelector", {
          nodeId: doc.root.nodeId,
          selector: params.selector ?? `[data-agent-ref="${params.ref}"]`,
        });
        const path = `${signed.filename}`;
        await sendDebugger(tab.id, "DOM.setFileInputFiles", { nodeId: node.nodeId, files: [path] });
      });
    }
    return { ok: true, __domain: hostOf(tab.url) };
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
  if (action === "type" && res?.needs_cdp) {
    await withDebugger(tab.id, async () => {
      await sendDebugger(tab.id, "Input.insertText", { text: params.text ?? "" });
    });
  }

  if (res?.interrupt) throw new Error(`${res.interrupt}: please handle this screen yourself, then press Continue`);

  const fresh = await chrome.tabs.get(tab.id);
  return { ...res, url: fresh.url, title: fresh.title, __domain: hostOf(fresh.url) };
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
  await chrome.debugger.attach({ tabId }, "1.3");
  state.attachedTabs = [...new Set([...state.attachedTabs, tabId])];
  try {
    await fn();
  } finally {
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      /* ignore */
    }
    state.attachedTabs = state.attachedTabs.filter((id) => id !== tabId);
  }
}

function sendDebugger(tabId, method, params) {
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

// Clean up if a controlled tab disappears.
chrome.tabs.onRemoved.addListener((tabId) => {
  if (state.controlledTab === tabId) state.controlledTab = null;
  state.attachedTabs = state.attachedTabs.filter((id) => id !== tabId);
});
