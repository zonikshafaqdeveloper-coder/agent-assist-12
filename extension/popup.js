// Popup: pairing form, connection state, allowed sites, action log, big stop.

const el = (id) => document.getElementById(id);

const DEFAULT_API_BASE = "https://project--dd1ad5cb-c60c-4ab7-9a3b-a8c343fe9e91-dev.lovable.app";

async function render() {
  const state = await chrome.runtime.sendMessage({ type: "get-state" });
  const paired = Boolean(state?.token);

  el("apiBase").value = state?.apiBase || DEFAULT_API_BASE;
  el("status").textContent = !paired ? "Not paired" : state.connected ? "Connected" : "Disconnected";
  el("status").className = `pill ${paired && state.connected ? "on" : "off"}`;
  el("pair-section").hidden = paired;
  el("live-section").hidden = !paired;
  el("stopped-box").hidden = !state?.killFlag;

  el("domains").innerHTML = "";
  for (const d of state?.whitelist ?? []) {
    const span = document.createElement("span");
    span.textContent = d;
    el("domains").append(span);
  }

  el("log").innerHTML = "";
  for (const entry of (state?.log ?? []).slice(0, 20)) {
    const li = document.createElement("li");
    const left = document.createElement("span");
    left.textContent = `${entry.action} · ${entry.domain ?? "-"}`;
    const right = document.createElement("span");
    right.className = entry.ok ? "ok" : "bad";
    right.textContent = entry.ok ? "ok" : "fail";
    li.append(left, right);
    el("log").append(li);
  }
}

el("pair").addEventListener("click", async () => {
  el("pair-error").textContent = "";
  const code = el("code").value.trim();
  const apiBase = el("apiBase").value.trim().replace(/\/$/, "");
  if (!/^\d{6}$/.test(code)) {
    el("pair-error").textContent = "Enter the 6-digit code from the app.";
    return;
  }
  const res = await chrome.runtime.sendMessage({ type: "pair", code, apiBase });
  if (!res?.ok) {
    el("pair-error").textContent = res?.error ?? "Pairing failed. Generate a fresh code and try again.";
    return;
  }
  render();
});

el("resume").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "resume" });
  render();
});

el("disconnect").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "disconnect" });
  render();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "state-changed") render();
});

render();
setInterval(render, 3000);
