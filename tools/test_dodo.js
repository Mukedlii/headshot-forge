// Dodo Payments tests: checkout URL building + server-side payment
// verification with mocked API responses (no network, no real keys).
// Run: node tools/test_dodo.js
process.env.ORDER_SECRET = "test-secret";
const assert = require("assert");
const lib = require("../api/_lib");

let pass = 0;
function check(name, fn) { fn(); pass++; console.log("PASS", name); }
async function acheck(name, fn) { await fn(); pass++; console.log("PASS", name); }

const TEST_LINK = "https://test.checkout.dodopayments.com/buy/pdt_teststarter";
function setEnv(vars) {
  for (const k of ["DODO_CHECKOUT_STARTER", "DODO_CHECKOUT_PRO", "DODO_CHECKOUT_EXECUTIVE",
    "DODO_API_KEY", "DODO_PAYMENTS_API_KEY", "DODO_MODE", "DODO_REQUIRE_METADATA",
    "DODO_PRODUCT_STARTER", "PUBLIC_BASE_URL", "REPLICATE_API_TOKEN"]) delete process.env[k];
  Object.assign(process.env, vars);
}
function paidPayment(order, overrides = {}) {
  return {
    payment_id: "pay_test123",
    status: "succeeded",
    total_amount: 1900,
    currency: "USD",
    refund_status: null,
    created_at: new Date(order.iat + 60 * 1000).toISOString(),
    metadata: { orderId: order.jti, pack: "starter" },
    product_cart: [{ product_id: "pdt_teststarter", quantity: 1 }],
    ...overrides,
  };
}
function mockFetch(payment, capture) {
  return async (url, opts) => {
    if (capture) { capture.url = url; capture.opts = opts; }
    if (payment instanceof Error) throw payment;
    return { ok: payment !== null, status: payment === null ? 404 : 200, json: async () => payment };
  };
}

(async () => {
  // ---- mode / base URL / product id derivation
  check("mode inference from key prefix + explicit override", () => {
    setEnv({ DODO_API_KEY: "dodo_test_abc" });
    assert.strictEqual(lib.dodoMode(), "test");
    assert.strictEqual(lib.dodoApiBase(), "https://test.dodopayments.com");
    setEnv({ DODO_API_KEY: "dodo_live_abc" });
    assert.strictEqual(lib.dodoMode(), "live");
    assert.strictEqual(lib.dodoApiBase(), "https://live.dodopayments.com");
    setEnv({ DODO_API_KEY: "dodo_live_abc", DODO_MODE: "test" });
    assert.strictEqual(lib.dodoMode(), "test");
    setEnv({ DODO_PAYMENTS_API_KEY: "dodo_test_xyz" }); // docs' env name also accepted
    assert.strictEqual(lib.dodoApiKey(), "dodo_test_xyz");
  });

  check("product id read from checkout link, env override wins", () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK });
    assert.strictEqual(lib.dodoProductId("starter"), "pdt_teststarter");
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_PRODUCT_STARTER: "pdt_override" });
    assert.strictEqual(lib.dodoProductId("starter"), "pdt_override");
    setEnv({});
    assert.strictEqual(lib.dodoProductId("starter"), "");
  });

  // ---- checkout URL building
  check("checkout URL carries redirect_url + metadata, keeps existing params", () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK + "?utm_source=x" });
    const order = lib.newOrder("starter");
    const url = new URL(lib.buildDodoCheckoutUrl(lib.PACKS.starter, order, "https://example.com/"));
    assert.strictEqual(url.origin + url.pathname, TEST_LINK);
    assert.strictEqual(url.searchParams.get("quantity"), "1");
    assert.strictEqual(url.searchParams.get("showDiscounts"), "false");
    assert.strictEqual(url.searchParams.get("metadata_orderId"), order.jti);
    assert.strictEqual(url.searchParams.get("metadata_pack"), "starter");
    assert.strictEqual(url.searchParams.get("utm_source"), "x");
    const ret = new URL(url.searchParams.get("redirect_url"));
    assert.strictEqual(ret.pathname, "/studio.html");
    assert.strictEqual(ret.searchParams.get("order"), order.token);
    assert.strictEqual(ret.searchParams.get("pack"), "starter");
  });

  check("no checkout link -> null URL (demo mode)", () => {
    setEnv({});
    assert.strictEqual(lib.buildDodoCheckoutUrl(lib.PACKS.starter, lib.newOrder("starter"), "https://example.com"), null);
  });

  // ---- verification
  await acheck("demo mode: no link configured -> unchecked ok", async () => {
    setEnv({});
    const order = lib.newOrder("starter");
    const r = await lib.verifyDodoPayment(null, lib.PACKS.starter, order, mockFetch(null));
    assert.deepStrictEqual(r, { checked: false, ok: true });
  });

  await acheck("fail closed: link set but no API key", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK });
    const order = lib.newOrder("starter");
    const r = await lib.verifyDodoPayment("pay_test123", lib.PACKS.starter, order, mockFetch(paidPayment(order)));
    assert.strictEqual(r.ok, false);
  });

  await acheck("fail closed: missing/invalid payment id", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_API_KEY: "dodo_test_abc" });
    const order = lib.newOrder("starter");
    for (const bad of [null, "", "pay/../etc", "a".repeat(200)]) {
      const r = await lib.verifyDodoPayment(bad, lib.PACKS.starter, order, mockFetch(paidPayment(order)));
      assert.strictEqual(r.ok, false, String(bad));
    }
  });

  await acheck("happy path: succeeded + product + amount + metadata", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_API_KEY: "dodo_test_abc", DODO_MODE: "test" });
    const order = lib.newOrder("starter");
    const cap = {};
    const r = await lib.verifyDodoPayment("pay_test123", lib.PACKS.starter, order, mockFetch(paidPayment(order), cap));
    assert.strictEqual(r.ok, true, r.reason);
    assert.strictEqual(cap.url, "https://test.dodopayments.com/payments/pay_test123");
    assert.strictEqual(cap.opts.headers.Authorization, "Bearer dodo_test_abc");
  });

  await acheck("tax-inclusive total above pack price still passes", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_API_KEY: "dodo_test_abc" });
    const order = lib.newOrder("starter");
    const r = await lib.verifyDodoPayment("pay_test123", lib.PACKS.starter, order,
      mockFetch(paidPayment(order, { total_amount: 2413, tax: 513 }))); // $19 + 27% VAT
    assert.strictEqual(r.ok, true, r.reason);
  });

  await acheck("non-USD total passes on product match alone", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_API_KEY: "dodo_test_abc" });
    const order = lib.newOrder("starter");
    const r = await lib.verifyDodoPayment("pay_test123", lib.PACKS.starter, order,
      mockFetch(paidPayment(order, { total_amount: 175000, currency: "HUF" })));
    assert.strictEqual(r.ok, true, r.reason);
  });

  await acheck("rejects non-succeeded statuses", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_API_KEY: "dodo_test_abc" });
    const order = lib.newOrder("starter");
    for (const status of ["failed", "cancelled", "processing", "requires_customer_action", null]) {
      const r = await lib.verifyDodoPayment("pay_test123", lib.PACKS.starter, order,
        mockFetch(paidPayment(order, { status })));
      assert.strictEqual(r.ok, false, String(status));
    }
  });

  await acheck("rejects wrong product, low amount, full refund, other order's metadata", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_API_KEY: "dodo_test_abc" });
    const order = lib.newOrder("starter");
    const cases = [
      paidPayment(order, { product_cart: [{ product_id: "pdt_other", quantity: 1 }] }),
      paidPayment(order, { total_amount: 100 }),
      paidPayment(order, { refund_status: "full" }),
      paidPayment(order, { metadata: { orderId: "someoneelse", pack: "starter" } }),
      paidPayment(order, { metadata: { orderId: order.jti, pack: "executive" } }),
    ];
    for (const c of cases) {
      const r = await lib.verifyDodoPayment("pay_test123", lib.PACKS.starter, order, mockFetch(c));
      assert.strictEqual(r.ok, false, JSON.stringify(c));
    }
  });

  await acheck("metadata absent: fresh payment passes, pre-order payment rejected", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_API_KEY: "dodo_test_abc" });
    const order = lib.newOrder("starter");
    let r = await lib.verifyDodoPayment("pay_test123", lib.PACKS.starter, order,
      mockFetch(paidPayment(order, { metadata: {} })));
    assert.strictEqual(r.ok, true, r.reason);
    r = await lib.verifyDodoPayment("pay_test123", lib.PACKS.starter, order,
      mockFetch(paidPayment(order, { metadata: {}, created_at: new Date(order.iat - 3600 * 1000).toISOString() })));
    assert.strictEqual(r.ok, false);
  });

  await acheck("DODO_REQUIRE_METADATA=1 rejects metadata-less payment", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_API_KEY: "dodo_test_abc", DODO_REQUIRE_METADATA: "1" });
    const order = lib.newOrder("starter");
    const r = await lib.verifyDodoPayment("pay_test123", lib.PACKS.starter, order,
      mockFetch(paidPayment(order, { metadata: {} })));
    assert.strictEqual(r.ok, false);
  });

  await acheck("lookup failure / network error rejected", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_API_KEY: "dodo_test_abc" });
    const order = lib.newOrder("starter");
    assert.strictEqual((await lib.verifyDodoPayment("pay_nope", lib.PACKS.starter, order, mockFetch(null))).ok, false);
    assert.strictEqual((await lib.verifyDodoPayment("pay_nope", lib.PACKS.starter, order, mockFetch(new Error("down")))).ok, false);
  });

  // ---- handler integration (mocked global fetch for the Dodo API)
  const createOrder = require("../api/create-order");
  const startJob = require("../api/start-job");
  function mockRes() {
    return { code: 200, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
  }
  async function call(handler, req) { const res = mockRes(); await handler(req, res); return res; }
  const tiny = "data:image/jpeg;base64," + Buffer.from("fakejpeg").toString("base64");

  await acheck("handlers: paid order flows create-order -> start-job (demo generation)", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_API_KEY: "dodo_test_abc", DODO_MODE: "test", PUBLIC_BASE_URL: "https://example.com" });
    let res = await call(createOrder, { method: "POST", headers: {}, body: { pack: "starter" } });
    assert.strictEqual(res.code, 200);
    assert.strictEqual(res.body.demo, false);
    assert.ok(res.body.checkoutUrl.startsWith(TEST_LINK + "?"), res.body.checkoutUrl);
    const order = lib.verifyToken(res.body.orderToken);
    const realFetch = global.fetch;
    global.fetch = mockFetch(paidPayment(order));
    try {
      res = await call(startJob, { method: "POST", body: { orderToken: res.body.orderToken, paymentId: "pay_test123", photos: Array(8).fill(tiny) } });
    } finally { global.fetch = realFetch; }
    assert.strictEqual(res.code, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.demo, true); // no REPLICATE_API_TOKEN -> demo generation, payment still verified
    assert.ok(res.body.jobToken);
  });

  await acheck("handlers: unpaid order is refused with 402", async () => {
    setEnv({ DODO_CHECKOUT_STARTER: TEST_LINK, DODO_API_KEY: "dodo_test_abc", DODO_MODE: "test", PUBLIC_BASE_URL: "https://example.com" });
    let res = await call(createOrder, { method: "POST", headers: {}, body: { pack: "starter" } });
    const order = lib.verifyToken(res.body.orderToken);
    const realFetch = global.fetch;
    global.fetch = mockFetch(paidPayment(order, { status: "failed" }));
    try {
      res = await call(startJob, { method: "POST", body: { orderToken: res.body.orderToken, paymentId: "pay_test123", photos: Array(8).fill(tiny) } });
    } finally { global.fetch = realFetch; }
    assert.strictEqual(res.code, 402, JSON.stringify(res.body));
  });

  await acheck("handlers: demo mode unchanged with no Dodo env at all", async () => {
    setEnv({});
    let res = await call(createOrder, { method: "POST", headers: {}, body: { pack: "pro" } });
    assert.strictEqual(res.body.demo, true);
    assert.strictEqual(res.body.checkoutUrl, null);
    res = await call(startJob, { method: "POST", body: { orderToken: res.body.orderToken, photos: Array(8).fill(tiny) } });
    assert.strictEqual(res.code, 200);
    assert.strictEqual(res.body.demo, true);
  });

  console.log("\nAll " + pass + " Dodo checks passed.");
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
