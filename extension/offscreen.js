// Offscreen document: holds the long-lived connection to the AutoPilot app.
// Every 1.5s it asks the app for queued commands, and every 25s it sends a
// heartbeat so the app can show "Connected". Commands are handed to the
// service worker, which executes them.

let config = null; // { apiBase, token }
let polling = false;
let lastHeartbeat = 0;

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.target !== "offscreen") return;
  if (msg.type === "start") {
    config = { apiBase: msg.apiBase, token: msg.token };
    if (!polling) {
      polling = true;
      loop();
    }
  }
  if (msg.type === "stop") {
    config = null;
  }
});

async function sync() {
  if (!config) return;
  const res = await fetch(`${config.apiBase}/api/public/extension/sync`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-device-token": config.token },
    body: JSON.stringify({}),
  });
  if (!res.ok) throw new Error(`sync failed (${res.status})`);
  const data = await res.json();

  lastHeartbeat = Date.now();
  chrome.runtime.sendMessage({ type: "bridge-state", connected: true, config: data }).catch(() => {});

  for (const command of data.commands ?? []) {
    chrome.runtime.sendMessage({ type: "run-command", command }).catch(() => {});
  }
}

async function loop() {
  while (true) {
    try {
      if (config) await sync();
    } catch (error) {
      chrome.runtime
        .sendMessage({ type: "bridge-state", connected: false, error: String(error.message ?? error) })
        .catch(() => {});
    }
    // ~1.5s polling gives near-instant pickup; the 25s heartbeat is implicit
    // because every sync updates last_seen.
    await new Promise((r) => setTimeout(r, Date.now() - lastHeartbeat > 25000 ? 200 : 1500));
  }
}
