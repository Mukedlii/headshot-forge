// POST {pack} -> {orderToken, checkoutUrl, demo}
// Creates a signed order token and returns the Dodo Payments checkout link
// for the pack, carrying redirect_url (back to the studio with the order
// token) and metadata_orderId/metadata_pack so the payment can be tied back
// to this order in start-job. Dodo appends payment_id/status/email to the
// redirect after payment.
const { PACKS, newOrder, dodoCheckoutLink, buildDodoCheckoutUrl } = require("./_lib");

function publicBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL;
  const host = (req.headers && (req.headers["x-forwarded-host"] || req.headers.host)) || "";
  if (!host) return "";
  const proto = (req.headers && req.headers["x-forwarded-proto"]) || "https";
  return proto + "://" + host;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const pack = PACKS[(req.body || {}).pack];
  if (!pack) return res.status(400).json({ error: "Unknown pack" });

  const order = newOrder(pack.id);
  if (!dodoCheckoutLink(pack.id)) {
    // Checkout not wired yet (no Dodo payment link configured):
    // the studio runs the full flow in demo mode instead of failing.
    return res.status(200).json({ orderToken: order.token, checkoutUrl: null, demo: true, pack: pack.id });
  }
  const checkoutUrl = buildDodoCheckoutUrl(pack, order, publicBaseUrl(req));
  if (!checkoutUrl) return res.status(500).json({ error: "Checkout is not configured correctly" });
  return res.status(200).json({ orderToken: order.token, checkoutUrl, demo: false, pack: pack.id });
};
