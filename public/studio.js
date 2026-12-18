// HeadshotForge studio flow: pack -> payment -> upload -> train -> generate -> gallery.
// Photos are resized on-device to <=1024px JPEG before upload.
const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const state = { pack: qs.get("pack") || "pro", photos: [], orderToken: qs.get("order") || null, paymentId: qs.get("payment_id") || null, paymentStatus: qs.get("status") || null, jobToken: null, results: [] };

function show(step) {
  document.querySelectorAll(".studio-step").forEach((s) => s.classList.remove("active"));
  $("step-" + step).classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ---------- pack step ----------
const packsEl = $("packs");
window.HF_CONFIG.packs.forEach((p) => {
  const d = document.createElement("div");
  d.className = "pack" + (p.popular ? " popular" : "");
  d.innerHTML = `<h3>${p.name}</h3><div class="price">$${p.price}<small> one-time</small></div><div class="note">${p.note}</div>
    <ul><li>${p.photos} professional headshots</li><li>${p.styles} different looks</li><li>Ready in ~15 minutes</li><li>Full-resolution downloads</li></ul>
    <button class="btn">Get ${p.name} — $${p.price}</button>`;
  d.querySelector("button").onclick = () => startOrder(p.id);
  packsEl.appendChild(d);
});

async function startOrder(packId) {
  state.pack = packId;
  const r = await fetch("/api/create-order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pack: packId }) });
  const j = await r.json();
  if (!r.ok) { alert(j.error || "Something went wrong"); return; }
  state.orderToken = j.orderToken;
  if (j.demo) { $("demo-note").style.display = "block"; show("upload"); return; }
  location.href = j.checkoutUrl; // to secure checkout; returns to /studio.html?order=...&payment_id=...&status=...
}

// Returning from payment: skip straight to upload. A failed/cancelled
// payment goes back to pack choice instead (the server re-verifies the
// payment before generation either way).
if (state.orderToken && state.paymentStatus && state.paymentStatus !== "succeeded") {
  show("pack");
  alert("That payment did not go through — you have not been charged. Please try again.");
} else if (state.orderToken) show("upload"); else show("pack");

// ---------- upload step ----------
const drop = $("drop"), fileInput = $("file");
drop.addEventListener("click", (e) => { if (e.target !== fileInput) fileInput.click(); });
["dragover", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); if (ev === "drop") addFiles(e.dataTransfer.files); }));
fileInput.addEventListener("change", () => addFiles(fileInput.files));

function resizeToDataURL(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const max = 1024, scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

async function addFiles(list) {
  $("upload-err").textContent = "";
  for (const f of list) {
    if (!f.type.startsWith("image/")) continue;
    if (state.photos.length >= 20) break;
    try {
      const url = await resizeToDataURL(f);
      state.photos.push(url);
      const t = document.createElement("img"); t.src = url; $("thumbs").appendChild(t);
    } catch { /* skip unreadable file */ }
  }
  $("count").textContent = state.photos.length;
  $("generate-btn").disabled = !(state.photos.length >= 6 && state.orderToken);
  if (state.photos.length > 0 && state.photos.length < 6) $("upload-err").textContent = "Add a few more — we need at least 6 photos (8–15 works best).";
}

// ---------- generation ----------
$("generate-btn").onclick = async () => {
  $("generate-btn").disabled = true;
  show("progress");
  const r = await fetch("/api/start-job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderToken: state.orderToken, paymentId: state.paymentId, photos: state.photos, demo: qs.get("demo") === "1" }) });
  const j = await r.json();
  if (!r.ok) { $("progress-title").textContent = "Something went wrong"; $("progress-sub").textContent = j.error || "Please try again."; return; }
  state.jobToken = j.jobToken;
  pollTraining();
};

async function pollTraining() {
  const pack = window.HF_CONFIG.packs.find((p) => p.id === state.pack);
  for (let i = 0; i < 120; i++) {
    const r = await fetch("/api/job-status?job=" + encodeURIComponent(state.jobToken));
    const j = await r.json();
    if (j.stage === "ready") { $("bar").style.width = "25%"; return generateAll(pack); }
    if (j.stage === "failed") { $("progress-title").textContent = "Training failed"; $("progress-sub").textContent = "No charge was lost — email us and we will re-run or refund you."; return; }
    $("bar").style.width = Math.min(24, 4 + i) + "%";
    $("progress-note").textContent = "Learning your face from " + state.photos.length + " photos…";
    await new Promise((res) => setTimeout(res, 5000));
  }
  $("progress-sub").textContent = "Still training — this page will keep checking.";
  pollTraining();
}

async function generateAll(pack) {
  $("progress-title").textContent = "Creating your headshots…";
  const total = pack.photos, batch = 8;
  let done = 0;
  for (let start = 0; start < total; start += batch) {
    const indices = Array.from({ length: Math.min(batch, total - start) }, (_, k) => start + k);
    const r = await fetch("/api/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobToken: state.jobToken, indices }) });
    const j = await r.json();
    if (!r.ok) { $("progress-note").textContent = j.error || "Generation hiccup — retrying keeps your place."; continue; }
    for (const pred of j.predictions) {
      if (pred.output) { addResult(pred.output.url, pred.output.label); done++; }
      else pollPrediction(pred, () => { done++; updateBar(); });
    }
    updateBar();
  }
  function updateBar() { $("bar").style.width = (25 + Math.round((done / total) * 75)) + "%"; $("progress-note").textContent = done + " of " + total + " headshots ready…"; if (done >= total) finish(); }
  if (done >= total) finish();
}

function pollPrediction(pred, cb) {
  const iv = setInterval(async () => {
    const r = await fetch("/api/generate?job=" + encodeURIComponent(state.jobToken) + "&prediction=" + encodeURIComponent(pred.predictionId));
    const j = await r.json();
    if (j.status === "succeeded" && j.outputs.length) { clearInterval(iv); addResult(j.outputs[0], pred.label); cb(); }
    if (j.status === "failed" || j.status === "canceled") { clearInterval(iv); cb(); }
  }, 4000);
}

function addResult(url, label) {
  state.results.push({ url, label });
  const img = document.createElement("img"); img.src = url; img.alt = label || "AI headshot";
  $("results").appendChild(img);
}

function finish() {
  const fin = $("final-results");
  fin.innerHTML = "";
  state.results.forEach(({ url, label }) => {
    const a = document.createElement("a"); a.href = url; a.download = ""; a.target = "_blank";
    const img = document.createElement("img"); img.src = url; img.alt = label || "AI headshot";
    a.appendChild(img); fin.appendChild(a);
  });
  show("done");
}

// ---------- zip download (store-only, same format as the API) ----------
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(bytes) { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zipStore(files) {
  const chunks = [], central = []; let offset = 0;
  const enc = new TextEncoder();
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint32(14, crc, true); local.setUint32(18, f.data.length, true); local.setUint32(22, f.data.length, true); local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, f.data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, f.data.length, true); cen.setUint32(24, f.data.length, true); cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cenLen = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cenLen, true); end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: "application/zip" });
}
$("zip-btn").onclick = async () => {
  const files = [];
  for (let i = 0; i < state.results.length; i++) {
    try {
      const r = await fetch(state.results[i].url);
      files.push({ name: "headshot-" + String(i + 1).padStart(2, "0") + ".jpg", data: new Uint8Array(await r.arrayBuffer()) });
    } catch { /* cross-origin blocked: user can still click individual photos */ }
  }
  if (!files.length) { alert("Your browser blocked the bundle download — click any photo to save it individually."); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(zipStore(files)); a.download = "headshotforge-photos.zip"; a.click();
};
