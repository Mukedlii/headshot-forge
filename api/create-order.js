// POST {pack} -> {orderToken, checkoutUrl, demo}
// Creates a signed order token and returns the Polar checkout link for the pack.
// The success URL carries the order token (and Polar's {checkout_id} placeholder
// when the link is created in the Polar dashboard), so payment can be tied back
// to the order in start-job.
const { PACKS, newOrderToken } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const pack = PACKS[(req.body || {}).pack];
  if (!pack) return res.status(400).json({ error: "Unknown pack" });

  const orderToken = newOrderToken(pack.id);
  const links = {
    starter: process.env.POLAR_CHECKOUT_STARTER || "",
    pro: process.env.POLAR_CHECKOUT_PRO || "",
    executive: process.env.POLAR_CHECKOUT_EXECUTIVE || "",
  };
  const base = links[pack.id];
  if (!base) {
    // Checkout not wired yet (owner has not created the Polar products):
    // the studio runs the full flow in demo mode instead of failing.
    return res.status(200).json({ orderToken, checkoutUrl: null, demo: true, pack: pack.id });
  }
  const sep = base.includes("?") ? "&" : "?";
  const checkoutUrl = base + sep + "success_url=" + encodeURIComponent(
    (process.env.PUBLIC_BASE_URL || "") + "/studio.html?order=" + orderToken + "&checkout_id={checkout_id}"
  );
  return res.status(200).json({ orderToken, checkoutUrl, demo: false, pack: pack.id });
};
