// mail.google.com helpers. "send" is irreversible and only runs after your
// approval in the app.

export async function compose(_args, api) {
  const button =
    document.querySelector('[gh="cm"], div[role="button"][aria-label*="Compose" i]') ??
    [...document.querySelectorAll('div[role="button"]')].find((b) =>
      (b.innerText ?? "").trim().toLowerCase().startsWith("compose"),
    );
  if (!button) throw new Error("Compose button not found — open Gmail in this tab first");
  button.click();
  await api.sleep(1500);
  return { ok: true };
}

export async function fill_to_subject_body(args, api) {
  const to = document.querySelector('textarea[name="to"], input[aria-label*="To" i]');
  const subject = document.querySelector('input[name="subjectbox"], input[aria-label*="Subject" i]');
  const body = document.querySelector('div[aria-label*="Message Body" i], div[role="textbox"][contenteditable="true"]');
  if (!to || !subject || !body) throw new Error("compose fields not found — is the compose window open?");

  to.setAttribute("data-agent-ref", "9300");
  subject.setAttribute("data-agent-ref", "9301");
  body.setAttribute("data-agent-ref", "9302");

  if (args.to) await api.type({ ref: 9300, text: args.to, clear_first: true });
  if (args.subject) await api.type({ ref: 9301, text: args.subject, clear_first: true });
  if (args.body) await api.type({ ref: 9302, text: args.body, clear_first: true });
  return { ok: true };
}

export function attach_file() {
  const input = document.querySelector('input[type="file"][name="Filedata"], input[type="file"]');
  if (!input) throw new Error("attachment input not found");
  input.setAttribute("data-agent-ref", "9303");
  return { ref: 9303 };
}

export async function save_draft(_args, api) {
  const close = document.querySelector('img[aria-label*="Save & close" i], [aria-label*="Save & close" i]');
  if (close) close.click();
  else api.pressKey({ key: "Escape" });
  await api.sleep(1200);
  return { saved: true };
}

export async function send(_args, api) {
  const button =
    document.querySelector('div[role="button"][aria-label*="Send" i], div[data-tooltip*="Send" i]') ?? null;
  if (!button) throw new Error("Send button not found");
  button.click();
  await api.sleep(2000);
  return { sent: true };
}

export default { compose, fill_to_subject_body, attach_file, save_draft, send };
