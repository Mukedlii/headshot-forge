// End-to-end local test: static pages over HTTP + full demo API flow with mocked Vercel req/res.
process.env.ORDER_SECRET = "test-secret";
delete process.env.REPLICATE_API_TOKEN; // force demo mode
delete process.env.DODO_CHECKOUT_STARTER; delete process.env.DODO_CHECKOUT_PRO; delete process.env.DODO_CHECKOUT_EXECUTIVE; delete process.env.DODO_API_KEY; delete process.env.DODO_PAYMENTS_API_KEY;

const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const PUB = path.join(__dirname, "..", "public");
const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".webp": "image/webp", ".svg": "image/svg+xml", ".txt": "text/plain", ".xml": "application/xml" };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  if (p.endsWith("/")) p += "index.html";
  const file = path.join(PUB, p);
  if (!file.startsWith(PUB) || !fs.existsSync(file)) { res.writeHead(404); return res.end("nf"); }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

function mockRes() {
  return { code: 200, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
}
async function call(handler, req) { const res = mockRes(); await handler(req, res); return res; }

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = "http://127.0.0.1:" + server.address().port;
  const pages = ["/", "/studio.html", "/ai-headshots-for-realtors/", "/linkedin-headshots/", "/ai-headshots-for-actors/", "/ai-headshots-for-nurses/", "/ai-headshots-for-lawyers/", "/llms.txt", "/robots.txt", "/sitemap.xml", "/styles.css", "/studio.js", "/config.js", "/samples/after-woman-studio.webp"];
  for (const p of pages) {
    const r = await fetch(base + p);
    assert.strictEqual(r.status, 200, p + " -> " + r.status);
    console.log("PASS http", p);
  }
  const idx = await (await fetch(base + "/")).text();
  assert.ok(idx.includes("HeadshotForge") && idx.includes("application/ld+json"), "landing content/json-ld");
  console.log("PASS landing content + JSON-LD");

  const createOrder = require("../api/create-order");
  const startJob = require("../api/start-job");
  const jobStatus = require("../api/job-status");
  const generate = require("../api/generate");

  let res = await call(createOrder, { method: "POST", body: { pack: "pro" } });
  assert.strictEqual(res.code, 200); assert.strictEqual(res.body.demo, true); assert.ok(res.body.orderToken);
  const orderToken = res.body.orderToken;
  console.log("PASS create-order (demo, checkout not wired)");

  res = await call(createOrder, { method: "POST", body: { pack: "nope" } });
  assert.strictEqual(res.code, 400);
  console.log("PASS create-order rejects bad pack");

  const tiny = "data:image/jpeg;base64," + Buffer.from("fakejpeg").toString("base64");
  res = await call(startJob, { method: "POST", body: { orderToken, photos: Array(8).fill(tiny) } });
  assert.strictEqual(res.code, 200); assert.strictEqual(res.body.demo, true);
  const jobToken = res.body.jobToken;
  console.log("PASS start-job (demo)");

  res = await call(startJob, { method: "POST", body: { orderToken, photos: [tiny] } });
  assert.strictEqual(res.code, 400);
  console.log("PASS start-job rejects too few photos");

  res = await call(startJob, { method: "POST", body: { orderToken: "bad.token", photos: Array(8).fill(tiny) } });
  assert.strictEqual(res.code, 401);
  console.log("PASS start-job rejects forged token");

  res = await call(jobStatus, { method: "GET", query: { job: jobToken } });
  assert.strictEqual(res.body.stage, "training");
  console.log("PASS job-status training (demo)");

  res = await call(generate, { method: "POST", body: { jobToken, indices: [0, 1, 2, 3] } });
  assert.strictEqual(res.body.demo, true); assert.strictEqual(res.body.predictions.length, 4);
  assert.ok(res.body.predictions[0].output.url.includes("/samples/"));
  console.log("PASS generate returns demo gallery");

  server.close();
  console.log("\nLocal end-to-end: ALL PASSED");
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
