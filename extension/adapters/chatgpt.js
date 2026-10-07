// chatgpt.com helpers. Selector fallbacks: aria-label → role → text → position.
// Best effort only: if ChatGPT changes its UI the agent falls back to generic
// snapshot + click + type actions.

const promptBox = () =>
  document.querySelector("#prompt-textarea") ??
  document.querySelector('div[contenteditable="true"]') ??
  document.querySelector("textarea");

export async function new_chat(_args, api) {
  const link =
    document.querySelector('a[href="/"][aria-label], [data-testid="create-new-chat-button"]') ??
    document.querySelector('nav a[href="/"]');
  if (link) link.click();
  else location.assign("https://chatgpt.com/");
  await api.sleep(1200);
  return { ok: true };
}

export async function send_prompt(args, api) {
  const box = promptBox();
  if (!box) throw new Error("prompt box not found — ChatGPT UI may have changed");
  box.setAttribute("data-agent-ref", "9001");
  return fillAndSend(box, String(args.text ?? ""), () =>
    document.querySelector('[data-testid="send-button"]') ??
    document.querySelector('#composer-submit-button') ??
    document.querySelector('button[aria-label*="Send" i]'), api);
}

export async function wait_until_response_complete(args, api) {
  const deadline = Date.now() + (args.timeout_ms ?? 120000);
  await api.sleep(1500);
  while (Date.now() < deadline) {
    const stopping = document.querySelector('[data-testid="stop-button"], button[aria-label*="Stop" i]');
    if (!stopping) return { complete: true };
    await api.sleep(1000);
  }
  return { complete: false, error: "response did not finish in time" };
}

export function get_last_response_text() {
  const turns = document.querySelectorAll('[data-message-author-role="assistant"], .markdown');
  const last = turns[turns.length - 1];
  if (!last) throw new Error("no assistant reply found");
  return { text: (last.innerText ?? "").trim().slice(0, 15000) };
}

export function get_generated_images() {
  const images = [...document.querySelectorAll('[data-message-author-role="assistant"] img, .markdown img')]
    .filter((img) => img.naturalWidth > 200)
    .slice(-8);
  return {
    images: images.map((img, i) => {
      img.setAttribute("data-agent-ref", String(9100 + i));
      return { ref: 9100 + i, src: img.currentSrc || img.src };
    }),
  };
}

export async function download_generated_image(args, api) {
  const { images } = get_generated_images();
  const target = images[args.index ?? images.length - 1];
  if (!target) throw new Error("no generated image on the page");
  await api.sleep(200);
  return { ref: target.ref, src: target.src };
}

export default {
  new_chat,
  send_prompt,
  wait_until_response_complete,
  get_last_response_text,
  get_generated_images,
  download_generated_image,
};

// Robust send: put the text in, wait until the Send button is enabled, click it,
// and fall back to a real Enter keypress. Verifies the box emptied afterwards.
async function fillAndSend(box, text, findSend, api) {
  box.focus();
  const res = await api.type({ ref: 9001, text, clear_first: true });
  const current = () => (box.isContentEditable ? box.innerText : box.value) ?? "";
  if (res?.needs_cdp || !current().includes(text.slice(0, 8))) {
    // Fallback: insert the whole text at once (works for ProseMirror / Quill).
    box.focus();
    if (box.isContentEditable) {
      document.execCommand("selectAll", false);
      document.execCommand("insertText", false, text);
      if (!current().includes(text.slice(0, 8))) {
        const dt = new DataTransfer();
        dt.setData("text/plain", text);
        box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      }
    } else {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")?.set;
      setter ? setter.call(box, text) : (box.value = text);
    }
    box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  }
  if (!current().trim()) throw new Error("could not type the prompt into the box");

  // Wait up to 8s for the send button to become clickable.
  let send = null;
  for (let i = 0; i < 40; i++) {
    send = findSend();
    if (send && !send.disabled && send.getAttribute("aria-disabled") !== "true") break;
    send = null;
    await api.sleep(200);
  }
  if (send) {
    send.scrollIntoView({ block: "center" });
    for (const kind of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
      send.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true, view: window }));
    }
    send.click();
  } else {
    box.focus();
    for (const kind of ["keydown", "keypress", "keyup"]) {
      box.dispatchEvent(
        new KeyboardEvent(kind, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }),
      );
    }
  }
  // Confirm it actually went: the box should clear.
  for (let i = 0; i < 25; i++) {
    await api.sleep(200);
    if (!current().trim()) return { sent: true, via: send ? "button" : "enter" };
  }
  if (send) send.click();
  await api.sleep(800);
  if (!current().trim()) return { sent: true, via: "button-retry" };
  throw new Error("prompt typed but Send did not go through — Send button not found or disabled");
}
