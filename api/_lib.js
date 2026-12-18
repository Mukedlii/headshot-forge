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
//  - Polar fee: 5% + $0.50
const COSTS = { trainingUSD: 1.46, trainingFallbackUSD: 1.83, perImageUSD: 0.03, polarPct: 0.05, polarFixedUSD: 0.50 };

function packEconomics(pack) {
  const compute = COSTS.trainingUSD + pack.photos * COSTS.perImageUSD;
  const fee = pack.priceUSD * COSTS.polarPct + COSTS.polarFixedUSD;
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
function newOrderToken(packId) {
  return signToken({ kind: "order", pack: packId, jti: crypto.randomBytes(8).toString("hex"), iat: Date.now(), exp: Date.now() + 24 * 3600 * 1000 });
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

module.exports = { PACKS, COSTS, STYLES, TRIGGER, generationPlan, packEconomics, signToken, verifyToken, newOrderToken, newJobToken, crc32, zipStore, repFetch, replicateUploadFile, replicateToken };
