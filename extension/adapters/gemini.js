// gemini.google.com helpers — same shape as the ChatGPT adapter.

const promptBox = () =>
  document.querySelector('rich-textarea div[contenteditable="true"]') ??
  document.querySelector('div[contenteditable="true"]') ??
  document.querySelector("textarea");

export async function new_chat(_args, api) {
  const button =
    document.querySelector('[aria-label*="New chat" i]') ?? document.querySelector('button[data-test-id="new-chat"]');
  if (button) button.click();
  else location.assign("https://gemini.google.com/app");
  await api.sleep(1200);
  return { ok: true };
}

export async function send_prompt(args, api) {
  const box = promptBox();
  if (!box) throw new Error("prompt box not found — Gemini UI may have changed");
  box.setAttribute("data-agent-ref", "9001");
  await api.type({ ref: 9001, text: args.text ?? "", clear_first: true });
  const send =
    document.querySelector('[aria-label*="Send" i], button.send-button') ??
    document.querySelector('button[mattooltip*="Send" i]');
  if (send) send.click();
  else api.pressKey({ ref: 9001, key: "Enter" });
  return { sent: true };
}

export async function wait_until_response_complete(args, api) {
  const deadline = Date.now() + (args.timeout_ms ?? 120000);
  await api.sleep(1500);
  while (Date.now() < deadline) {
    const busy = document.querySelector('[aria-label*="Stop" i], .stop-icon, .loading-indicator');
    if (!busy) return { complete: true };
    await api.sleep(1000);
  }
  return { complete: false, error: "response did not finish in time" };
}

export function get_last_response_text() {
  const turns = document.querySelectorAll("message-content, .model-response-text, .markdown");
  const last = turns[turns.length - 1];
  if (!last) throw new Error("no Gemini reply found");
  return { text: (last.innerText ?? "").trim().slice(0, 15000) };
}

export function get_generated_images() {
  const images = [...document.querySelectorAll("message-content img, .generated-image img, img")]
    .filter((img) => img.naturalWidth > 200)
    .slice(-8);
  return {
    images: images.map((img, i) => {
      img.setAttribute("data-agent-ref", String(9100 + i));
      return { ref: 9100 + i, src: img.currentSrc || img.src };
    }),
  };
}

export async function download_generated_image(args) {
  const { images } = get_generated_images();
  const target = images[args.index ?? images.length - 1];
  if (!target) throw new Error("no generated image on the page");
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
