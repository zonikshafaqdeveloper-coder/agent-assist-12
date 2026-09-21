// google.com/maps helpers used by the lead finder. Deduped, capped per run.

const seen = new Set();

export async function search(args, api) {
  const box = document.querySelector("#searchboxinput, input[aria-label*='Search' i]");
  if (!box) throw new Error("Maps search box not found");
  box.setAttribute("data-agent-ref", "9400");
  await api.type({ ref: 9400, text: args.query ?? "", clear_first: true, press_enter: true });
  await api.sleep(3000);
  return { ok: true };
}

const feed = () => document.querySelector('div[role="feed"], .m6QErb[aria-label]');

export async function scroll_results_feed(args, api) {
  const panel = feed();
  if (!panel) throw new Error("results list not found");
  for (let i = 0; i < (args.times ?? 3); i++) {
    panel.scrollBy(0, panel.clientHeight * 0.9);
    await api.sleep(1200 + Math.random() * 600);
  }
  return { ok: true };
}

export function next_results() {
  const cards = [...(feed()?.querySelectorAll("a[href*='/maps/place/']") ?? [])];
  const fresh = cards
    .map((a) => ({ name: a.getAttribute("aria-label") ?? "", url: a.href, el: a }))
    .filter((c) => c.url && !seen.has(c.url));
  return {
    results: fresh.slice(0, 20).map((c, i) => {
      seen.add(c.url);
      c.el.setAttribute("data-agent-ref", String(9500 + i));
      return { ref: 9500 + i, name: c.name, maps_url: c.url };
    }),
  };
}

export async function open_result(args, api) {
  const link = args.ref
    ? document.querySelector(`[data-agent-ref="${args.ref}"]`)
    : feed()?.querySelector("a[href*='/maps/place/']");
  if (!link) throw new Error("no result to open");
  link.click();
  await api.sleep(2500);
  return { ok: true };
}

export function extract_place_details() {
  const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? null;
  const byAria = (needle) =>
    document.querySelector(`button[aria-label*="${needle}" i], a[aria-label*="${needle}" i]`)?.getAttribute("aria-label") ??
    null;

  const rating = text("div.F7nice span[aria-hidden='true']");
  const reviews = (byAria("reviews") ?? text("div.F7nice span[aria-label]") ?? "").replace(/[^\d]/g, "");
  const website = document.querySelector('a[data-item-id="authority"]')?.href ?? null;
  const phoneLabel = byAria("Phone:");

  return {
    place: {
      name: text("h1.DUwDvf, h1"),
      category: text("button[jsaction*='category'], .DkEaL"),
      address: (byAria("Address:") ?? "").replace(/^Address:\s*/i, "") || null,
      phone: (phoneLabel ?? "").replace(/^Phone:\s*/i, "") || null,
      website,
      has_website: Boolean(website),
      rating: rating ? Number(rating.replace(",", ".")) : null,
      review_count: reviews ? Number(reviews) : null,
      hours: text('div[aria-label*="Hours" i]'),
      maps_url: location.href,
    },
  };
}

export default { search, scroll_results_feed, next_results, open_result, extract_place_details };
