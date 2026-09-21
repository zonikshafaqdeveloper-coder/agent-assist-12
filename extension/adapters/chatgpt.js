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
  await api.type({ ref: 9001, text: args.text ?? "", clear_first: true });
  const send =
    document.querySelector('[data-testid="send-button"]') ??
    document.querySelector('button[aria-label*="Send" i]');
  if (send) send.click();
  else api.pressKey({ ref: 9001, key: "Enter" });
  return { sent: true };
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
