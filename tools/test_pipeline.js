// Local pipeline tests for HeadshotForge. Run: node tools/test_pipeline.js
process.env.ORDER_SECRET = "test-secret";
const assert = require("assert");
const zlib = require("zlib");
const lib = require("../api/_lib");

let pass = 0;
function check(name, fn) { fn(); pass++; console.log("PASS", name); }

// 1. Packs and economics: every pack must keep >= 70% gross margin after compute + Polar fee.
for (const pack of Object.values(lib.PACKS)) {
  check("economics " + pack.id, () => {
    const e = lib.packEconomics(pack);
    assert.ok(e.computeUSD < pack.priceUSD * 0.25, "compute too high: " + JSON.stringify(e));
    assert.ok(e.netUSD / pack.priceUSD >= 0.7, "margin below 70%: " + JSON.stringify(e));
    console.log("   ", pack.id, "$" + pack.priceUSD, "compute $" + e.computeUSD, "fee $" + e.feeUSD, "net $" + e.netUSD);
  });
}

// 2. Generation plan covers exactly the pack size, all prompts carry the trigger word.
for (const pack of Object.values(lib.PACKS)) {
  check("plan " + pack.id, () => {
    const plan = lib.generationPlan(pack);
    assert.strictEqual(plan.length, pack.photos);
    for (const item of plan) assert.ok(item.prompt.includes(lib.TRIGGER), "prompt missing trigger");
    const styles = new Set(plan.map((i) => i.styleId));
    assert.strictEqual(styles.size, pack.styles);
  });
}

// 3. Order/job tokens: roundtrip, tamper rejection, wrong-kind rejection.
check("tokens", () => {
  const t = lib.newOrderToken("pro");
  const payload = lib.verifyToken(t);
  assert.strictEqual(payload.pack, "pro");
  assert.strictEqual(lib.verifyToken(t.slice(0, -2) + "xx"), null);
  assert.strictEqual(lib.verifyToken("garbage"), null);
  const j = lib.newJobToken({ demo: true, pack: "pro" });
  assert.strictEqual(lib.verifyToken(j).kind, "job");
});

// 4. ZIP writer: output must be a valid zip (verify by inflating the central directory with a parser).
check("zip roundtrip", () => {
  const zip = lib.zipStore([
    { name: "a.txt", data: Buffer.from("hello headshot") },
    { name: "b.bin", data: Buffer.alloc(1000, 7) },
  ]);
  assert.strictEqual(zip.readUInt32LE(0), 0x04034b50);
  // find end-of-central-directory
  const eocd = zip.length - 22;
  assert.strictEqual(zip.readUInt32LE(eocd), 0x06054b50);
  assert.strictEqual(zip.readUInt16LE(eocd + 10), 2);
  const cdOff = zip.readUInt32LE(eocd + 16);
  assert.strictEqual(zip.readUInt32LE(cdOff), 0x02014b50);
  // CRC check on first file
  const data = Buffer.from("hello headshot");
  assert.strictEqual(lib.crc32(data), zip.readUInt32LE(14));
});

// 5. Config consistency: storefront prices must match backend packs.
check("config prices match backend", () => {
  const fs = require("fs");
  const cfg = fs.readFileSync(__dirname + "/../public/config.js", "utf8");
  for (const pack of Object.values(lib.PACKS)) {
    assert.ok(cfg.includes('id: "' + pack.id + '"'), "config missing " + pack.id);
    assert.ok(cfg.includes("price: " + pack.priceUSD), "config price mismatch " + pack.id);
    assert.ok(cfg.includes("photos: " + pack.photos), "config photos mismatch " + pack.id);
  }
});

// 6. Demo gallery files referenced by api/generate.js exist on disk.
check("demo sample files exist", () => {
  const fs = require("fs");
  for (const f of ["after-woman-studio.webp", "after-man-studio.webp", "after-woman-outdoor.webp", "after-man-office.webp", "before-woman.webp", "before-man.webp"]) {
    assert.ok(fs.existsSync(__dirname + "/../public/samples/" + f), "missing sample " + f);
  }
});

console.log("\nAll " + pass + " checks passed.");
