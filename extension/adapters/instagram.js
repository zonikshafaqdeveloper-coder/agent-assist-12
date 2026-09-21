// instagram.com helpers. Fallback path only — the Instagram Graph API is the
// primary publishing route. "share" is irreversible, so the agent must have
// your approval before it runs.

function findByText(texts) {
  const nodes = [...document.querySelectorAll('button, [role="button"], div[tabindex="0"], a')];
  for (const node of nodes) {
    const label = (node.innerText || node.getAttribute("aria-label") || "").trim().toLowerCase();
    if (texts.some((t) => label === t || label.startsWith(t))) return node;
  }
  return null;
}

export async function open_create_dialog(_args, api) {
  const create =
    document.querySelector('[aria-label="New post"], svg[aria-label="New post"]')?.closest("a, div, button") ??
    findByText(["create", "new post"]);
  if (!create) throw new Error("Create button not found — open Instagram on the web and try again");
  create.click();
  await api.sleep(1500);
  const post = findByText(["post"]);
  if (post) {
    post.click();
    await api.sleep(1200);
  }
  return { ok: true };
}

export function select_file() {
  const input = document.querySelector('input[type="file"]');
  if (!input) throw new Error("file input not found — open the create dialog first");
  input.setAttribute("data-agent-ref", "9200");
  return { ref: 9200 };
}

export async function next(_args, api) {
  const button = findByText(["next"]);
  if (!button) throw new Error('"Next" button not found');
  button.click();
  await api.sleep(1500);
  return { ok: true };
}

export async function write_caption(args, api) {
  const box =
    document.querySelector('textarea[aria-label*="caption" i]') ??
    document.querySelector('div[contenteditable="true"][aria-label*="caption" i]') ??
    document.querySelector('div[contenteditable="true"]');
  if (!box) throw new Error("caption box not found");
  box.setAttribute("data-agent-ref", "9201");
  await api.type({ ref: 9201, text: args.text ?? "", clear_first: true });
  return { ok: true };
}

export async function share(_args, api) {
  const button = findByText(["share", "post"]);
  if (!button) throw new Error('"Share" button not found');
  button.click();
  await api.sleep(3000);
  return { shared: true };
}

export async function confirm_posted(_args, api) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const text = (document.body.innerText ?? "").toLowerCase();
    if (text.includes("your post has been shared") || text.includes("post shared")) return { confirmed: true };
    await api.sleep(1000);
  }
  return { confirmed: false, error: "could not confirm the post — check Instagram yourself" };
}

export default { open_create_dialog, select_file, next, write_caption, share, confirm_posted };
