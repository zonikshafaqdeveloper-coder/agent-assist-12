// AutoPilot Browser Bridge — content script.
// Everything that needs the DOM lives here: page snapshots with numbered refs,
// human-like clicking and typing, the control banner, and the site adapters.

(() => {
  if (window.__autopilotContentReady) return;
  window.__autopilotContentReady = true;

  const MAX_TEXT = 15000;
  let refs = new Map(); // ref number -> element
  let adapter = null;

  /* ------------------------------------------------------------ */
  /* Safety inside the page                                        */
  /* ------------------------------------------------------------ */

  const isPasswordField = (el) =>
    el instanceof HTMLInputElement &&
    (el.type === "password" || /pass(word)?|otp|cvv|card/i.test(`${el.name} ${el.id} ${el.autocomplete}`));

  /** Detects CAPTCHA / login / 2FA / suspicious-activity screens. */
  function interruptReason() {
    const text = (document.body?.innerText ?? "").slice(0, 4000).toLowerCase();
    if (document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], .g-recaptcha, #captcha')) {
      return "captcha_detected";
    }
    if (document.querySelector('input[type="password"]')) return "login_page_detected";
    if (/two-factor|2-step|verification code|one-time code|otp/.test(text)) return "two_factor_detected";
    if (/suspicious (login|activity)|unusual activity|we've detected/.test(text)) return "suspicious_activity_detected";
    return null;
  }

  /* ------------------------------------------------------------ */
  /* Banner                                                        */
  /* ------------------------------------------------------------ */

  function showBanner() {
    if (document.getElementById("autopilot-banner")) return;
    const bar = document.createElement("div");
    bar.id = "autopilot-banner";
    bar.innerHTML = `
      <span>🤖 AutoPilot Agent is controlling this tab</span>
      <span class="ap-spacer"></span>
      <button class="ap-takeover" type="button">Take over</button>
      <button class="ap-stop" type="button">STOP</button>`;
    bar.querySelector(".ap-stop").addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "agent-stop" });
      bar.remove();
    });
    bar.querySelector(".ap-takeover").addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "agent-takeover" });
      bar.remove();
    });
    (document.body ?? document.documentElement).prepend(bar);
    document.documentElement.style.scrollPaddingTop = "52px";
  }

  const hideBanner = () => document.getElementById("autopilot-banner")?.remove();

  /* ------------------------------------------------------------ */
  /* Snapshot                                                      */
  /* ------------------------------------------------------------ */

  const INTERACTIVE =
    'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="textbox"], [role="combobox"], [role="tab"], [contenteditable=""], [contenteditable="true"], [onclick], summary';

  function visible(el) {
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) return false;
    const box = el.getBoundingClientRect();
    return box.width > 1 && box.height > 1;
  }

  function collectRoots(root, out = []) {
    out.push(root);
    const walker = root.querySelectorAll?.("*") ?? [];
    for (const el of walker) {
      if (el.shadowRoot) collectRoots(el.shadowRoot, out);
    }
    // Same-origin iframes only.
    for (const frame of root.querySelectorAll?.("iframe") ?? []) {
      try {
        if (frame.contentDocument) collectRoots(frame.contentDocument, out);
      } catch {
        /* cross-origin, skip */
      }
    }
    return out;
  }

  function label(el) {
    return (
      el.getAttribute?.("aria-label") ||
      el.getAttribute?.("alt") ||
      el.getAttribute?.("title") ||
      (el.innerText ?? el.textContent ?? "").trim().slice(0, 120) ||
      el.getAttribute?.("placeholder") ||
      el.value ||
      ""
    );
  }

  function snapshot() {
    refs = new Map();
    const elements = [];
    let ref = 1;
    for (const root of collectRoots(document)) {
      for (const el of root.querySelectorAll?.(`${INTERACTIVE}, img, input[type="file"]`) ?? []) {
        if (isPasswordField(el)) continue;
        const isFile = el instanceof HTMLInputElement && el.type === "file";
        const isImg = el instanceof HTMLImageElement;
        // File inputs are usually hidden — the agent still needs them for uploads.
        if (!isFile && !visible(el)) continue;
        if (isImg) {
          const b = el.getBoundingClientRect();
          if (b.width < 120 || b.height < 120) continue;
        }
        const box = el.getBoundingClientRect();
        el.setAttribute("data-agent-ref", String(ref));
        refs.set(ref, el);
        elements.push({
          ref,
          role: isFile ? "file-input" : isImg ? "image" : el.getAttribute("role") ?? el.tagName.toLowerCase(),
          text: label(el),
          placeholder: el.getAttribute?.("placeholder") ?? null,
          type: el.getAttribute?.("type") ?? null,
          box: {
            x: Math.round(box.x),
            y: Math.round(box.y),
            w: Math.round(box.width),
            h: Math.round(box.height),
          },
          in_viewport: box.top >= 0 && box.top < innerHeight && box.left >= 0 && box.left < innerWidth,
        });
        ref++;
        if (ref > 250) break;
      }
    }
    return {
      url: location.href,
      title: document.title,
      interrupt: interruptReason(),
      elements,
    };
  }

  function markRefs() {
    snapshot();
    for (const [ref, el] of refs) {
      const box = el.getBoundingClientRect();
      const tag = document.createElement("div");
      tag.className = "autopilot-ref-tag";
      tag.textContent = String(ref);
      Object.assign(tag.style, {
        position: "fixed",
        left: `${Math.max(0, box.x)}px`,
        top: `${Math.max(0, box.y)}px`,
        zIndex: "2147483646",
        background: "#e5484d",
        color: "#fff",
        font: "700 11px/1 system-ui, sans-serif",
        padding: "2px 4px",
        borderRadius: "4px",
        pointerEvents: "none",
      });
      document.body.append(tag);
    }
    return { marked: refs.size };
  }

  const unmarkRefs = () => {
    document.querySelectorAll(".autopilot-ref-tag").forEach((n) => n.remove());
    return { ok: true };
  };

  /* ------------------------------------------------------------ */
  /* Element resolution and acting                                 */
  /* ------------------------------------------------------------ */

  function byText(text) {
    if (!refs.size) snapshot();
    const needle = text.toLowerCase();
    for (const [, el] of refs) {
      if (label(el).toLowerCase().includes(needle)) return el;
    }
    return null;
  }

  function resolve(params) {
    if (params.ref != null) {
      if (!refs.size) snapshot();
      const el = refs.get(Number(params.ref)) ?? document.querySelector(`[data-agent-ref="${params.ref}"]`);
      if (el) return el;
    }
    if (params.selector) {
      const el = document.querySelector(params.selector);
      if (el) return el;
    }
    if (params.text) {
      const el = byText(params.text);
      if (el) return el;
    }
    if (params.x != null && params.y != null) {
      const el = document.elementFromPoint(params.x, params.y);
      if (el) return el;
    }
    return null;
  }

  async function prepare(el) {
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    await new Promise((r) => setTimeout(r, 120));
    if (!visible(el)) throw new Error("element_not_visible");
    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (top && top !== el && !el.contains(top) && !top.contains(el)) {
      throw new Error("element_covered: something is on top of it");
    }
  }

  async function click(params) {
    const el = resolve(params);
    if (!el) {
      if (params.x != null && params.y != null) {
        document.elementFromPoint(params.x, params.y)?.click();
        return { clicked: "coordinates" };
      }
      return { error: "element_not_found" };
    }
    if (isPasswordField(el)) return { error: "password_field_refused" };
    await prepare(el);
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    el.click();
    return { clicked: label(el).slice(0, 80) || el.tagName };
  }

  function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(proto.prototype, "value")?.set;
    setter ? setter.call(el, value) : (el.value = value);
  }

  async function type(params) {
    const el = resolve(params);
    if (!el) return { error: "element_not_found" };
    if (isPasswordField(el)) return { error: "password_field_refused" };
    await prepare(el);
    el.focus();

    const editable = el.isContentEditable;
    if (params.clear_first) {
      if (editable) el.textContent = "";
      else setNativeValue(el, "");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }

    const text = String(params.text ?? "");
    for (const char of text) {
      el.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, data: char, inputType: "insertText" }));
      if (editable) {
        document.execCommand("insertText", false, char);
      } else {
        setNativeValue(el, (el.value ?? "") + char);
      }
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: char, inputType: "insertText" }));
      await new Promise((r) => setTimeout(r, 30 + Math.random() * 90));
    }
    el.dispatchEvent(new Event("change", { bubbles: true }));

    const written = editable ? el.textContent : el.value;
    if (text && !String(written ?? "").includes(text.slice(0, 8))) {
      // React sometimes rejects synthetic input; ask for the debugger fallback.
      return { needs_cdp: true, typed_into: label(el).slice(0, 60) };
    }

    if (params.press_enter) {
      for (const kind of ["keydown", "keypress", "keyup"]) {
        el.dispatchEvent(new KeyboardEvent(kind, { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
      }
    }
    return { typed_into: label(el).slice(0, 60) || el.tagName };
  }

  function pressKey(params) {
    const target = resolve(params) ?? document.activeElement ?? document.body;
    const mods = params.modifiers ?? [];
    const init = {
      key: params.key,
      code: params.key,
      bubbles: true,
      ctrlKey: mods.includes("ctrl"),
      shiftKey: mods.includes("shift"),
      altKey: mods.includes("alt"),
      metaKey: mods.includes("meta"),
    };
    for (const kind of ["keydown", "keypress", "keyup"]) {
      target.dispatchEvent(new KeyboardEvent(kind, init));
    }
    return { pressed: params.key };
  }

  async function hover(params) {
    const el = resolve(params);
    if (!el) return { error: "element_not_found" };
    await prepare(el);
    el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    return { hovered: label(el).slice(0, 60) };
  }

  async function selectOption(params) {
    const el = resolve(params);
    if (!(el instanceof HTMLSelectElement)) return { error: "not_a_select" };
    await prepare(el);
    const option = [...el.options].find(
      (o) => o.value === params.value || o.text.trim() === String(params.label ?? params.value).trim(),
    );
    if (!option) return { error: "option_not_found" };
    el.value = option.value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { selected: option.text };
  }

  async function scroll(params) {
    if (params.to_ref != null) {
      const el = refs.get(Number(params.to_ref));
      if (!el) return { error: "element_not_found" };
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      return { scrolled_to: params.to_ref };
    }
    const amount = params.amount ?? Math.round(innerHeight * 0.8);
    const map = { down: [0, amount], up: [0, -amount], right: [amount, 0], left: [-amount, 0] };
    const [x, y] = map[params.direction ?? "down"] ?? [0, amount];
    const container = params.selector ? document.querySelector(params.selector) : window;
    (container ?? window).scrollBy(x, y);
    await new Promise((r) => setTimeout(r, 400));
    return { scrolled: params.direction ?? "down" };
  }

  async function dragDrop(params) {
    const from = resolve({ ref: params.from_ref, selector: params.from_selector });
    const to = resolve({ ref: params.to_ref, selector: params.to_selector });
    if (!from || !to) return { error: "element_not_found" };
    const dt = new DataTransfer();
    from.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent("dragover", { bubbles: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: dt }));
    from.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
    return { dropped: true };
  }

  async function waitFor(params) {
    const deadline = Date.now() + (params.timeout_ms ?? 15000);
    if (params.ms) {
      await new Promise((r) => setTimeout(r, Math.min(params.ms, 25000)));
      return { waited_ms: params.ms };
    }
    for (;;) {
      if (params.selector && document.querySelector(params.selector)) return { found: params.selector };
      if (params.text && (document.body.innerText ?? "").includes(params.text)) return { found: params.text };
      if (params.url_contains && location.href.includes(params.url_contains)) return { found: location.href };
      if (Date.now() > deadline) return { error: "wait_for_timeout" };
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  function readText(params) {
    const root = params.selector ? document.querySelector(params.selector) : document.body;
    if (!root) return { error: "selector_not_found" };
    const text = (root.innerText ?? "").replace(/\n{3,}/g, "\n\n").trim();
    return { text: text.slice(0, params.max_length ?? MAX_TEXT), truncated: text.length > MAX_TEXT };
  }

  function extract(params) {
    const nodes = [...document.querySelectorAll(params.selector ?? "a[href]")].slice(0, params.limit ?? 100);
    const fields = params.fields ?? ["text", "href"];
    return {
      items: nodes.map((el) => {
        const item = {};
        for (const field of fields) {
          if (field === "text") item.text = (el.innerText ?? "").trim().slice(0, 300);
          else if (field === "href") item.href = el.getAttribute("href");
          else if (field === "src") item.src = el.getAttribute("src") ?? el.querySelector("img")?.src ?? null;
          else if (field === "html") item.html = el.innerHTML.slice(0, 1000);
          else item[field] = el.getAttribute(field);
        }
        return item;
      }),
    };
  }

  function findText(params) {
    snapshot();
    const needle = String(params.text ?? "").toLowerCase();
    const matches = [];
    for (const [ref, el] of refs) {
      if (label(el).toLowerCase().includes(needle)) {
        matches.push({ ref, text: label(el).slice(0, 120), role: el.getAttribute("role") ?? el.tagName.toLowerCase() });
      }
    }
    return { matches: matches.slice(0, 25) };
  }

  /* ------------------------------------------------------------ */
  /* Files and clipboard                                           */
  /* ------------------------------------------------------------ */

  async function setFileInput(params) {
    const el = params.selector ? document.querySelector(params.selector) ?? resolve(params) : resolve(params);
    if (!(el instanceof HTMLInputElement) || el.type !== "file") return { ok: false, error: "not_a_file_input" };
    const list = params.files ?? [{ dataUrl: params.dataUrl, filename: params.filename, type: params.type }];
    const dt = new DataTransfer();
    for (const f of el.multiple ? list : list.slice(0, 1)) {
      const blob = await (await fetch(f.dataUrl)).blob();
      dt.items.add(new File([blob], f.filename ?? "upload.jpg", { type: f.type ?? blob.type }));
    }
    el.files = dt.files;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: el.files.length > 0, count: el.files.length, multiple: el.multiple };
  }

  async function pasteImage(params) {
    const el = resolve(params) ?? document.activeElement ?? document.body;
    const blob = await (await fetch(params.dataUrl)).blob();
    const file = new File([blob], params.filename ?? "image.png", { type: params.type ?? blob.type });
    const dt = new DataTransfer();
    dt.items.add(file);
    el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: dt }));
    return { ok: true };
  }

  const resolveSrc = (params) => {
    const el = resolve(params);
    return { src: el?.currentSrc || el?.src || el?.querySelector?.("img")?.src || el?.getAttribute?.("href") || null };
  };

  /* ------------------------------------------------------------ */
  /* Adapters                                                      */
  /* ------------------------------------------------------------ */

  const ADAPTERS = {
    "chatgpt.com": "chatgpt.js",
    "gemini.google.com": "gemini.js",
    "claude.ai": "claude.js",
    "instagram.com": "instagram.js",
    "mail.google.com": "gmail.js",
    "www.google.com": "maps.js",
    "google.com": "maps.js",
  };

  async function loadAdapter() {
    if (adapter !== null) return adapter;
    const file = ADAPTERS[location.hostname.replace(/^www\./, "")] ?? ADAPTERS[location.hostname];
    if (!file) return (adapter = false);
    try {
      const mod = await import(chrome.runtime.getURL(`adapters/${file}`));
      adapter = mod.default ?? mod;
    } catch {
      adapter = false;
    }
    return adapter;
  }

  async function runMacro(params) {
    const mod = await loadAdapter();
    if (!mod || typeof mod[params.name] !== "function") {
      return {
        error: `macro_unavailable: no "${params.name}" helper for ${location.hostname} — fall back to snapshot + click + type`,
      };
    }
    try {
      const out = await mod[params.name](params.args ?? {}, {
        resolve,
        click,
        type,
        waitFor,
        snapshot,
        readText,
        extract,
        scroll,
        pressKey,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      });
      return { macro: params.name, ...(out ?? {}) };
    } catch (error) {
      return { error: `macro_failed: ${params.name}: ${String(error.message ?? error)}` };
    }
  }

  /* ------------------------------------------------------------ */
  /* Trusted-input support: the service worker clicks and types with */
  /* real (debugger) input events, so the page only has to tell it    */
  /* where the element is.                                            */
  /* ------------------------------------------------------------ */

  async function locate(params) {
    const el = resolve(params);
    if (!el) return { error: "element_not_found" };
    if (isPasswordField(el)) return { error: "password_field_refused" };
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    await new Promise((r) => setTimeout(r, 150));
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return { error: "element_not_visible" };
    // Aim a little inside the element; if something covers the centre, try other points.
    const points = [
      [box.x + box.width / 2, box.y + box.height / 2],
      [box.x + Math.min(12, box.width / 3), box.y + box.height / 2],
      [box.x + box.width - Math.min(12, box.width / 3), box.y + box.height / 2],
    ];
    let point = points[0];
    for (const p of points) {
      const top = document.elementFromPoint(p[0], p[1]);
      if (top && (top === el || el.contains(top) || top.contains(el))) {
        point = p;
        break;
      }
    }
    return {
      x: Math.round(point[0]),
      y: Math.round(point[1]),
      editable: Boolean(el.isContentEditable || el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement),
      label: label(el).slice(0, 80) || el.tagName,
    };
  }

  // Chat sites: where to type, what the Send button is, and whether it is still answering.
  const AI_SITES = {
    "chatgpt.com": {
      composer: ["#prompt-textarea", 'div[contenteditable="true"].ProseMirror', "textarea"],
      send: ['button[data-testid="send-button"]', "#composer-submit-button", 'button[aria-label*="Send" i]'],
      busy: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop" i]'],
      replies: ['[data-message-author-role="assistant"]'],
    },
    "gemini.google.com": {
      composer: ['rich-textarea div[contenteditable="true"]', ".ql-editor[contenteditable='true']", 'div[contenteditable="true"]'],
      send: ['button[aria-label*="Send" i]', "button.send-button", 'button[mattooltip*="Send" i]'],
      busy: ['button[aria-label*="Stop" i]', ".stop-icon", "mat-icon[fonticon='stop']"],
      replies: ["model-response", "message-content"],
    },
    "claude.ai": {
      composer: ['div[contenteditable="true"].ProseMirror', 'div[contenteditable="true"]', "textarea"],
      send: ['button[aria-label*="Send" i]', 'button[type="submit"]'],
      busy: ['button[aria-label*="Stop" i]', '[data-is-streaming="true"]'],
      replies: ['[data-is-streaming]', ".font-claude-message", ".font-claude-response"],
    },
  };
  const site = () => AI_SITES[location.hostname.replace(/^www\./, "")] ?? null;
  const first = (sels) => {
    for (const s of sels ?? []) {
      const nodes = [...document.querySelectorAll(s)].filter(visible);
      if (nodes.length) return nodes[nodes.length - 1];
    }
    return null;
  };

  function aiComposer() {
    let el = first(site()?.composer);
    if (!el) {
      // Generic: the biggest visible text box on the page.
      const boxes = [...document.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"]')].filter(visible);
      el = boxes.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0] ?? null;
    }
    if (!el) return { error: "composer_not_found: the chat box is not on the page (are you logged in?)" };
    el.setAttribute("data-agent-ref", "9001");
    refs.set(9001, el);
    return { ref: 9001 };
  }

  function aiSendButton() {
    const el = first(site()?.send);
    if (!el || el.disabled || el.getAttribute("aria-disabled") === "true") return { found: false };
    el.setAttribute("data-agent-ref", "9002");
    refs.set(9002, el);
    return { found: true, ref: 9002 };
  }

  function replyNodes() {
    for (const s of site()?.replies ?? []) {
      const nodes = [...document.querySelectorAll(s)];
      if (nodes.length) return nodes;
    }
    return [];
  }

  function bigImages(root) {
    return [...(root ?? document).querySelectorAll("img")]
      .filter((img) => img.complete && (img.naturalWidth >= 256 || img.getBoundingClientRect().width >= 200))
      .filter((img) => !/avatar|profile|logo|icon/i.test(`${img.alt} ${img.className}`));
  }

  function aiStatus() {
    const nodes = replyNodes();
    const last = nodes[nodes.length - 1];
    const busy = Boolean(first(site()?.busy));
    const imgs = last ? bigImages(last) : [];
    return {
      busy,
      reply_count: nodes.length,
      last_text: (last?.innerText ?? "").trim().slice(0, 6000),
      images: imgs.map((img) => img.currentSrc || img.src).filter(Boolean),
    };
  }

  function pageImages() {
    const imgs = bigImages(document).slice(-12);
    return {
      images: imgs.map((img) => img.currentSrc || img.src).filter(Boolean),
    };
  }

  async function imageData(params) {
    const src = params.src;
    if (!src) return { error: "no_src" };
    try {
      const res = await fetch(src, { credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      return { dataUrl, type: blob.type || "image/png" };
    } catch {
      // Last resort: draw the already-loaded image onto a canvas.
      const img = [...document.images].find((i) => (i.currentSrc || i.src) === src);
      if (!img) return { error: "image_not_readable" };
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext("2d").drawImage(img, 0, 0);
        return { dataUrl: canvas.toDataURL("image/png"), type: "image/png" };
      } catch {
        return { error: "image_not_readable" };
      }
    }
  }

  function findFileInput(params) {
    if (params.ref != null || params.selector) {
      const el = resolve(params);
      if (el instanceof HTMLInputElement && el.type === "file") {
        el.setAttribute("data-agent-file", "1");
        return { selector: '[data-agent-file="1"]', multiple: el.multiple };
      }
    }
    document.querySelectorAll("[data-agent-file]").forEach((n) => n.removeAttribute("data-agent-file"));
    const inputs = [];
    for (const root of collectRoots(document)) inputs.push(...(root.querySelectorAll?.('input[type="file"]') ?? []));
    const pick = inputs.find((i) => /image|video/.test(i.accept ?? "")) ?? inputs[inputs.length - 1];
    if (!pick) return { error: "file_input_not_found: open the upload dialog first (e.g. click Create / Add media)" };
    pick.setAttribute("data-agent-file", "1");
    return { selector: '[data-agent-file="1"]', multiple: pick.multiple };
  }

  /* ------------------------------------------------------------ */
  /* Instagram: find the parts of the Create-post flow             */
  /* ------------------------------------------------------------ */

  const lower = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

  function topDialog() {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(visible);
    return dialogs[dialogs.length - 1] ?? null;
  }

  /** Smallest visible clickable whose text or label exactly matches one of `texts`. */
  function exactClickable(texts, root) {
    const wanted = texts.map(lower);
    const nodes = [
      ...(root ?? document).querySelectorAll('button, [role="button"], a, [role="link"], [role="menuitem"], div[tabindex="0"], span, div'),
    ];
    const hits = nodes.filter((n) => {
      const raw = n.textContent ?? "";
      const a = lower(n.getAttribute("aria-label"));
      if (raw.length > 40 && !wanted.includes(a)) return false; // cheap pre-filter
      const t = lower(raw);
      if (!wanted.includes(t) && !wanted.includes(a)) return false;
      return visible(n);
    });
    if (!hits.length) return null;
    // Prefer real buttons, then the smallest box (the actual label, not a wrapper).
    hits.sort((x, y) => {
      const bx = x.matches('button, [role="button"], a, [role="link"], [role="menuitem"]') ? 0 : 1;
      const by = y.matches('button, [role="button"], a, [role="link"], [role="menuitem"]') ? 0 : 1;
      if (bx !== by) return bx - by;
      const ax = x.getBoundingClientRect();
      const ay = y.getBoundingClientRect();
      return ax.width * ax.height - ay.width * ay.height;
    });
    const el = hits[0];
    return el.closest('button, [role="button"], a, [role="link"], [role="menuitem"]') ?? el;
  }

  function mark(el, ref) {
    el.setAttribute("data-agent-ref", String(ref));
    refs.set(ref, el);
    return { found: true, ref };
  }

  function igFind(params) {
    const dialog = topDialog();
    let el = null;
    switch (params.what) {
      case "create": {
        const icon = document.querySelector('svg[aria-label="New post"], svg[aria-label="Create"], svg[aria-label="New Post"]');
        el = icon?.closest('a, [role="link"], [role="button"], button, div[tabindex="0"]') ?? null;
        if (!el || !visible(el)) el = exactClickable(["create", "new post"]);
        break;
      }
      case "post-menu": {
        // Small menu that appears after Create: "Post", "Live video", "Ad".
        const icon = document.querySelector('svg[aria-label="Post"]');
        el = icon?.closest('a, [role="link"], [role="button"], [role="menuitem"], div[tabindex="0"]') ?? null;
        if (!el || !visible(el)) el = exactClickable(["post"]);
        if (el && dialog && dialog.contains(el)) el = null; // never the dialog's own buttons
        break;
      }
      case "select-button":
        el = dialog ? exactClickable(["select from computer", "select from device"], dialog) : null;
        break;
      case "next":
        el = exactClickable(["next"], dialog ?? document);
        break;
      case "share":
        el = exactClickable(["share", "share post"], dialog ?? document);
        break;
      case "ok":
        el = dialog ? exactClickable(["ok", "got it", "not now"], dialog) : null;
        break;
      case "caption": {
        const root = dialog ?? document;
        el =
          root.querySelector('div[contenteditable="true"][aria-label*="caption" i]') ??
          root.querySelector('textarea[aria-label*="caption" i]') ??
          root.querySelector('div[contenteditable="true"][role="textbox"]') ??
          root.querySelector('div[contenteditable="true"]');
        if (el && !visible(el)) el = null;
        break;
      }
    }
    if (!el) return { found: false };
    if (el.getAttribute("aria-disabled") === "true" || el.disabled) return { found: false, disabled: true };
    return mark(el, 9500);
  }

  function igFileInput() {
    document.querySelectorAll("[data-agent-file]").forEach((n) => n.removeAttribute("data-agent-file"));
    const dialog = topDialog();
    const inDialog = dialog ? [...dialog.querySelectorAll('input[type="file"]')] : [];
    const pick = inDialog[0] ?? [...document.querySelectorAll('input[type="file"]')].find((i) => /image|video/.test(i.accept ?? ""));
    if (!pick) return { found: false };
    pick.setAttribute("data-agent-file", "1");
    return { found: true, selector: '[data-agent-file="1"]', multiple: pick.multiple, in_dialog: Boolean(inDialog[0]) };
  }

  function igState() {
    const text = lower(document.body?.innerText ?? "").slice(0, 20000);
    const dialog = topDialog();
    const dtext = lower(dialog?.innerText ?? "");
    return {
      logged_in: !document.querySelector('input[name="username"], input[type="password"]'),
      dialog_open: Boolean(dialog),
      dialog_text: dtext.slice(0, 300),
      sharing: /sharing/.test(dtext),
      shared: /your (post|reel) has been shared|post shared|reel shared/.test(text),
      failed: /couldn.t be shared|something went wrong|try again later/.test(dtext),
    };
  }

  /* LinkedIn helpers (same pattern as the Instagram ones). */
  function liFind(params) {
    const dialog = topDialog();
    let el = null;
    switch (params.what) {
      case "start": {
        el = exactClickable(["start a post"]);
        if (!el) el = document.querySelector('[aria-label*="start a post" i], button.share-box-feed-entry__trigger');
        if (el && !visible(el)) el = null;
        break;
      }
      case "media":
        el = dialog
          ? exactClickable(["add media", "add photo", "add a photo", "photo"], dialog)
          : exactClickable(["add media", "add photo"]);
        break;
      case "done":
        el = dialog ? exactClickable(["done"], dialog) : exactClickable(["done"]);
        break;
      case "post": {
        const root = dialog ?? document;
        el = root.querySelector('button[type="submit"]');
        if (el && (!visible(el) || !/post/i.test(lower(el.innerText ?? "")))) el = null;
        if (!el) el = dialog ? exactClickable(["post"], dialog) : null;
        break;
      }
      case "editor": {
        const root = dialog ?? document;
        el =
          root.querySelector('.ql-editor[contenteditable="true"]') ??
          root.querySelector('div[contenteditable="true"][role="textbox"]') ??
          root.querySelector('div[contenteditable="true"]');
        if (el && !visible(el)) el = null;
        break;
      }
    }
    if (!el) return { found: false };
    if (el.getAttribute("aria-disabled") === "true" || el.disabled) return { found: false, disabled: true };
    return mark(el, 9600);
  }

  function liState() {
    const text = lower(document.body?.innerText ?? "").slice(0, 20000);
    const dialog = topDialog();
    const dtext = lower(dialog?.innerText ?? "");
    return {
      logged_in: !document.querySelector('input[name="session_key"], input[type="password"]'),
      dialog_open: Boolean(dialog),
      dialog_text: dtext.slice(0, 300),
      uploading: /uploading|processing|sharing/.test(dtext),
      success: /post successful|your post is now live|post was shared|post shared|said something about/.test(text),
    };
  }

  /* A visible cursor so you can watch where the agent clicks. */
  function showCursor(params) {
    let dot = document.getElementById("autopilot-cursor");
    if (!dot) {
      dot = document.createElement("div");
      dot.id = "autopilot-cursor";
      dot.style.cssText =
        "position:fixed;z-index:2147483647;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;" +
        "border:3px solid #10b981;background:rgba(16,185,129,.25);pointer-events:none;" +
        "transition:left .18s ease-out,top .18s ease-out,transform .15s;left:50%;top:50%;";
      document.documentElement.appendChild(dot);
    }
    dot.style.left = `${params.x}px`;
    dot.style.top = `${params.y}px`;
    if (params.press) {
      dot.style.transform = "scale(.6)";
      setTimeout(() => (dot.style.transform = "scale(1)"), 160);
    }
    clearTimeout(showCursor.t);
    showCursor.t = setTimeout(() => dot.remove(), 4000);
    return { ok: true };
  }

  /* ------------------------------------------------------------ */
  /* Message router                                                */
  /* ------------------------------------------------------------ */

  const JOBS = {
    "ig-find": igFind,
    "ig-file-input": igFileInput,
    "ig-state": igState,
    "li-find": liFind,
    "li-file-input": igFileInput,
    "li-state": liState,
    cursor: showCursor,
    snapshot: () => snapshot(),
    "mark-refs": () => markRefs(),
    "unmark-refs": () => unmarkRefs(),
    "show-banner": () => (showBanner(), { ok: true }),
    "hide-banner": () => (hideBanner(), { ok: true }),
    "read-text": readText,
    extract,
    "find-text": findText,
    click,
    type,
    "press-key": pressKey,
    hover,
    "select-option": selectOption,
    scroll,
    "drag-drop": dragDrop,
    "wait-for": waitFor,
    "set-file-input": setFileInput,
    "paste-image": pasteImage,
    "resolve-src": resolveSrc,
    "run-macro": runMacro,
    locate,
    "active-text": () => {
      const el = document.activeElement;
      return { text: String((el?.isContentEditable ? el.innerText : el?.value) ?? "").slice(0, 2000) };
    },
    "ai-composer": aiComposer,
    "ai-status": aiStatus,
    "ai-send-button": aiSendButton,
    "image-data": imageData,
    "find-file-input": findFileInput,
    "page-images": pageImages,
    "clipboard-read": async () => ({ text: await navigator.clipboard.readText().catch(() => "") }),
    "clipboard-write": async (p) => {
      await navigator.clipboard.writeText(p.text ?? "");
      return { ok: true };
    },
  };

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (!msg?.__autopilot) return;
    const job = JOBS[msg.job];
    if (!job) {
      respond({ error: `unknown_job: ${msg.job}` });
      return true;
    }
    Promise.resolve(job(msg.payload ?? {}))
      .then((result) => {
        // Any action result carries a stop signal when the page needs a human.
        const interrupt = ["click", "type", "run-macro"].includes(msg.job) ? interruptReason() : null;
        respond(interrupt ? { ...result, interrupt } : result);
      })
      .catch((error) => respond({ error: String(error.message ?? error) }));
    return true;
  });
})();
