// HeadshotForge shared library: packs, prompts, order tokens, ZIP writer,
// cost model and the Replicate generation client. No dependencies.
const crypto = require("crypto");

// ---------------------------------------------------------------- packs
const PACKS = {
  starter:   { id: "starter",   name: "Starter",   priceUSD: 19, photos: 40,  styles: 5,  blurb: "40 headshots · 5 looks" },
  pro:       { id: "pro",       name: "Pro",       priceUSD: 29, photos: 80,  styles: 8,  blurb: "80 headshots · 8 looks" },
  executive: { id: "executive", name: "Executive", priceUSD: 49, photos: 120, styles: 10, blurb: "120 headshots · 10 looks" },
};

// Unit economics, checked 2026-12-18 (see research report):
//  - Replicate fast FLUX LoRA training run: ~$1.46 (ostris trainer ~$1.83 fallback)
//  - FLUX.1 dev + LoRA inference: ~$0.03 / image
//  - Dodo Payments fee: 4% + $0.40 base (US domestic cards/wallets;
//    +1.5% for non-US cards/APMs, so real fees can be higher — see README)
const COSTS = { trainingUSD: 1.46, trainingFallbackUSD: 1.83, perImageUSD: 0.03, dodoPct: 0.04, dodoFixedUSD: 0.40 };

function packEconomics(pack) {
  const compute = COSTS.trainingUSD + pack.photos * COSTS.perImageUSD;
  const fee = pack.priceUSD * COSTS.dodoPct + COSTS.dodoFixedUSD;
  return { computeUSD: +compute.toFixed(2), feeUSD: +fee.toFixed(2), netUSD: +(pack.priceUSD - compute - fee).toFixed(2) };
}

// ---------------------------------------------------------------- prompts
// Trigger word is inserted at training time; every generation prompt uses it.
const TRIGGER = "HFUSER";
const STYLES = [
  { id: "studio-grey",   label: "Studio Grey",    prompt: `professional corporate headshot of ${TRIGGER}, wearing a tailored dark blazer and white shirt, smooth dark grey studio background, soft studio lighting, confident expression, ultra detailed, photorealistic, head and shoulders` },
  { id: "office-bright", label: "Bright Office",  prompt: `professional headshot of ${TRIGGER}, business casual outfit, bright modern office interior softly blurred in the background, natural window light, friendly confident smile, photorealistic, head and shoulders` },
  { id: "outdoor-city",  label: "Outdoor City",   prompt: `professional headshot of ${TRIGGER}, smart navy outfit, outdoors in front of a softly blurred modern glass office building, daylight, confident slight smile, photorealistic, head and shoulders` },
  { id: "editorial-bw",  label: "Editorial B&W",  prompt: `black and white editorial portrait of ${TRIGGER}, wearing a dark turtleneck, dramatic soft side light, plain dark background, magazine quality, photorealistic, head and shoulders` },
  { id: "linkedin-blue", label: "LinkedIn Blue",  prompt: `professional LinkedIn profile photo of ${TRIGGER}, wearing a blue suit and open-collar shirt, clean light blue-grey gradient background, studio lighting, warm confident expression, photorealistic, head and shoulders` },
  { id: "creative",      label: "Creative Studio", prompt: `portrait of ${TRIGGER}, smart casual clothing, warm terracotta studio background, soft directional light, relaxed confident expression, photorealistic, head and shoulders` },
  { id: "boardroom",     label: "Boardroom",      prompt: `executive headshot of ${TRIGGER}, wearing a formal suit and tie or elegant blouse, luxury boardroom softly blurred in the background, premium corporate photography, photorealistic, head and shoulders` },
  { id: "golden-hour",   label: "Golden Hour",    prompt: `professional headshot of ${TRIGGER}, smart casual outfit, outdoors at golden hour with warm blurred city lights in the background, natural warm light, photorealistic, head and shoulders` },
  { id: "white-bg",      label: "Clean White",    prompt: `professional headshot of ${TRIGGER}, wearing a crisp white shirt and dark jacket, pure white background, bright even studio lighting, friendly expression, photorealistic, head and shoulders` },
  { id: "tech-casual",   label: "Tech Casual",    prompt: `portrait of ${TRIGGER}, wearing a plain dark crew-neck sweater, modern startup office softly blurred in the background, natural light, approachable confident expression, photorealistic, head and shoulders` },
];
const NEGATIVE = "deformed, distorted face, extra fingers, bad anatomy, blurry, low quality, cartoon, illustration, watermark, text";

// Deterministic generation plan for a pack: array of {styleId, prompt, seed}.
function generationPlan(pack) {
  const styles = STYLES.slice(0, pack.styles);
  const plan = [];
  let i = 0;
  while (plan.length < pack.photos) {
    const s = styles[i % styles.length];
    plan.push({ styleId: s.id, label: s.label, prompt: s.prompt, negative: NEGATIVE, seed: 1000 + i * 37 });
    i++;
  }
  return plan;
}

// ---------------------------------------------------------------- tokens
function secret() {
  return process.env.ORDER_SECRET || "dev-only-secret-change-me";
}
function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return body + "." + sig;
}
function verifyToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
  if (payload.exp && Date.now() > payload.exp) return null;
  return payload;
}
function newOrder(packId) {
  const payload = { kind: "order", pack: packId, jti: crypto.randomBytes(8).toString("hex"), iat: Date.now(), exp: Date.now() + 24 * 3600 * 1000 };
  return { token: signToken(payload), ...payload };
}
function newOrderToken(packId) {
  return newOrder(packId).token;
}
function newJobToken(data) {
  return signToken({ kind: "job", ...data, iat: Date.now(), exp: Date.now() + 7 * 24 * 3600 * 1000 });
}

// ---------------------------------------------------------------- zip (store-only)
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zipStore(files) { // files: [{name, data:Buffer}] -> Buffer (no compression)
  const chunks = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(f.data.length, 18); local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, f.data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(f.data.length, 20); cen.writeUInt32LE(f.data.length, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += 30 + name.length + f.data.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}

// ---------------------------------------------------------------- replicate client
const REPLICATE_API = "https://api.replicate.com/v1";
function replicateToken() { return process.env.REPLICATE_API_TOKEN || ""; }
async function repFetch(path, opts = {}) {
  const res = await fetch(REPLICATE_API + path, {
    ...opts,
    headers: { Authorization: "Bearer " + replicateToken(), "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!res.ok) throw new Error("Replicate " + res.status + ": " + (json.detail || text.slice(0, 200)));
  return json;
}
// Upload one file to Replicate Files, returns its serving URL.
async function replicateUploadFile(buffer, filename, contentType) {
  const form = new FormData();
  form.append("content", new Blob([buffer], { type: contentType }), filename);
  const res = await fetch(REPLICATE_API + "/files", { method: "POST", headers: { Authorization: "Bearer " + replicateToken() }, body: form });
  const json = await res.json();
  if (!res.ok) throw new Error("Replicate file upload " + res.status + ": " + JSON.stringify(json).slice(0, 200));
  return json.urls.get;
}

// ---------------------------------------------------------------- dodo payments
// Static payment links (one per pack) + server-side verification via
// GET /payments/{payment_id}. Docs: https://docs.dodopayments.com/developer-resources/integration-guide
// and https://docs.dodopayments.com/api-reference/introduction
// Env: DODO_CHECKOUT_STARTER/PRO/EXECUTIVE (full payment links),
//      DODO_API_KEY (DODO_PAYMENTS_API_KEY also accepted, the docs' name),
//      DODO_MODE=test|live (optional; inferred from the key prefix),
//      DODO_PRODUCT_STARTER/PRO/EXECUTIVE (optional override; normally the
//      product id is read from the /buy/<id> checkout link itself),
//      DODO_REQUIRE_METADATA=1 (optional strict mode, see verifyDodoPayment).
function dodoCheckoutLink(packId) {
  const links = {
    starter: process.env.DODO_CHECKOUT_STARTER || "",
    pro: process.env.DODO_CHECKOUT_PRO || "",
    executive: process.env.DODO_CHECKOUT_EXECUTIVE || "",
  };
  return links[packId] || "";
}
function dodoApiKey() {
  return process.env.DODO_API_KEY || process.env.DODO_PAYMENTS_API_KEY || "";
}
function dodoMode() {
  const m = String(process.env.DODO_MODE || "").toLowerCase();
  if (m === "test" || m === "test_mode") return "test";
  if (m === "live" || m === "live_mode") return "live";
  const key = dodoApiKey();
  if (key.startsWith("dodo_test_")) return "test";
  if (key.startsWith("dodo_live_")) return "live";
  return "live"; // SDK default; explicit DODO_MODE recommended in .env.example
}
function dodoApiBase() {
  return dodoMode() === "test" ? "https://test.dodopayments.com" : "https://live.dodopayments.com";
}
function dodoProductId(packId) {
  const override = {
    starter: process.env.DODO_PRODUCT_STARTER || "",
    pro: process.env.DODO_PRODUCT_PRO || "",
    executive: process.env.DODO_PRODUCT_EXECUTIVE || "",
  }[packId];
  if (override) return override;
  const m = dodoCheckoutLink(packId).match(/\/buy\/([A-Za-z0-9_-]+)/);
  return m ? m[1] : "";
}
// Build the customer-facing checkout URL for one order. Payment links accept
// redirect_url, metadata_<key>, quantity and showDiscounts query params;
// after payment Dodo redirects to redirect_url with payment_id, status and
// email appended. The redirect is only a hint — start-job re-verifies the
// payment server-side before any generation starts.
function buildDodoCheckoutUrl(pack, order, publicBaseUrl) {
  const base = dodoCheckoutLink(pack.id);
  if (!base) return null;
  let url;
  try { url = new URL(base); } catch { return null; }
  url.searchParams.set("quantity", "1");
  url.searchParams.set("showDiscounts", "false");
  url.searchParams.set("metadata_orderId", order.jti);
  url.searchParams.set("metadata_pack", pack.id);
  if (publicBaseUrl) {
    const ret = publicBaseUrl.replace(/\/+$/, "") + "/studio.html?order=" + encodeURIComponent(order.token) + "&pack=" + pack.id;
    url.searchParams.set("redirect_url", ret);
  }
  return url.toString();
}
// Verify a payment before generation. Returns {checked, ok, reason}.
// - No checkout link configured for the pack -> demo mode, unchecked (exactly
//   the previous behaviour when payment was not wired).
// - Checkout configured -> fail closed: payment id + API key required, then
//   GET /payments/{payment_id} must show status "succeeded", no full refund,
//   the pack's product in product_cart (when the expected product id is
//   known), and — for USD payments — total_amount (tax-inclusive, smallest
//   unit) at least the pack price. Non-USD (adaptive currency) totals are
//   not compared numerically; the product match carries those.
// - metadata: if the payment carries our orderId/pack metadata it must match
//   this order. The docs establish metadata_<key> on payment links and
//   metadata on the payment object, but do not explicitly promise the former
//   lands on the latter, so absence is tolerated unless
//   DODO_REQUIRE_METADATA=1 (flip that on after a test-mode payment confirms
//   metadata round-trips). Without metadata, a payment created before this
//   order was issued is rejected, so an old payment id cannot be replayed
//   against a fresh order.
async function verifyDodoPayment(paymentId, pack, order, fetchImpl) {
  if (!dodoCheckoutLink(pack.id)) return { checked: false, ok: true };
  const key = dodoApiKey();
  if (!key) return { checked: true, ok: false, reason: "payment verification is not configured" };
  if (!paymentId || typeof paymentId !== "string" || paymentId.length > 128 || !/^[A-Za-z0-9_-]+$/.test(paymentId)) {
    return { checked: true, ok: false, reason: "missing payment id" };
  }
  const doFetch = fetchImpl || fetch;
  let res;
  try {
    res = await doFetch(dodoApiBase() + "/payments/" + encodeURIComponent(paymentId), {
      headers: { Authorization: "Bearer " + key },
    });
  } catch {
    return { checked: true, ok: false, reason: "payment lookup failed" };
  }
  if (!res.ok) return { checked: true, ok: false, reason: "payment lookup failed" };
  let pay;
  try { pay = await res.json(); } catch { return { checked: true, ok: false, reason: "payment lookup failed" }; }

  if (String(pay.status || "").toLowerCase() !== "succeeded") {
    return { checked: true, ok: false, reason: "payment status " + (pay.status || "unknown") };
  }
  if (pay.refund_status === "full") return { checked: true, ok: false, reason: "payment refunded" };

  const meta = pay.metadata && typeof pay.metadata === "object" ? pay.metadata : {};
  const hasMeta = meta.orderId != null || meta.pack != null;
  if (hasMeta) {
    if (String(meta.orderId || "") !== order.jti || (meta.pack != null && String(meta.pack) !== pack.id)) {
      return { checked: true, ok: false, reason: "payment belongs to a different order" };
    }
  } else {
    if (process.env.DODO_REQUIRE_METADATA === "1") {
      return { checked: true, ok: false, reason: "payment is missing order metadata" };
    }
    const created = Date.parse(pay.created_at || "");
    if (Number.isFinite(created) && order.iat && created < order.iat - 10 * 60 * 1000) {
      return { checked: true, ok: false, reason: "payment predates this order" };
    }
  }

  const expectedProduct = dodoProductId(pack.id);
  const cart = Array.isArray(pay.product_cart) ? pay.product_cart : null;
  let productOk = null; // null = cannot tell from the response
  if (expectedProduct && cart) {
    productOk = cart.some((item) => item && String(item.product_id || "") === expectedProduct && Number(item.quantity || 1) >= 1);
    if (!productOk) return { checked: true, ok: false, reason: "product mismatch" };
  }

  const currency = String(pay.currency || "").toUpperCase();
  if (currency === "USD" && Number.isFinite(Number(pay.total_amount))) {
    // total_amount includes tax, so it may exceed the pack price; it must
    // never be below it (discounts are disabled on our checkout links).
    if (Number(pay.total_amount) < Math.round(pack.priceUSD * 100)) {
      return { checked: true, ok: false, reason: "amount mismatch" };
    }
  } else if (!productOk) {
    // Neither a USD amount nor a product match could be established.
    return { checked: true, ok: false, reason: "payment could not be matched to this pack" };
  }
  return { checked: true, ok: true, reason: "" };
}

module.exports = { PACKS, COSTS, STYLES, TRIGGER, generationPlan, packEconomics, signToken, verifyToken, newOrder, newOrderToken, newJobToken, crc32, zipStore, repFetch, replicateUploadFile, replicateToken, dodoCheckoutLink, dodoApiKey, dodoMode, dodoApiBase, dodoProductId, buildDodoCheckoutUrl, verifyDodoPayment };
