// POST {orderToken, paymentId?, photos: [dataURL, ...]} -> {jobToken, demo}
// Verifies the order token, then — when a Dodo checkout link is configured
// for the pack — verifies the payment server-side via the Dodo Payments API
// (see verifyDodoPayment in _lib.js; demo mode with no checkout link is
// unchecked, exactly as before). Then either returns a demo job or starts a
// private per-customer LoRA training on Replicate.
const { PACKS, TRIGGER, verifyToken, newJobToken, zipStore, repFetch, replicateUploadFile, replicateToken, verifyDodoPayment } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const { orderToken, paymentId, photos } = req.body || {};
  const order = verifyToken(orderToken);
  if (!order || order.kind !== "order") return res.status(401).json({ error: "Invalid or expired order token" });
  const pack = PACKS[order.pack];
  if (!pack) return res.status(400).json({ error: "Unknown pack" });
  if (!Array.isArray(photos) || photos.length < 6 || photos.length > 20) {
    return res.status(400).json({ error: "Upload between 6 and 20 selfies" });
  }

  const pay = await verifyDodoPayment(paymentId, pack, order);
  if (!pay.ok) return res.status(402).json({ error: "Payment could not be verified: " + pay.reason });

  const demo = !replicateToken() || (req.body && req.body.demo === true);
  if (demo) {
    return res.status(200).json({ jobToken: newJobToken({ demo: true, pack: pack.id }), demo: true });
  }

  try {
    // Decode photos (client already resized them to <=1024px JPEG data URLs).
    const files = photos.map((p, i) => {
      const b64 = String(p).split(",")[1] || "";
      return { name: "photo" + String(i + 1).padStart(2, "0") + ".jpg", data: Buffer.from(b64, "base64") };
    });
    const zip = zipStore(files);
    const zipUrl = await replicateUploadFile(zip, "selfies.zip", "application/zip");

    const owner = process.env.REPLICATE_OWNER;
    if (!owner) return res.status(500).json({ error: "REPLICATE_OWNER is not configured" });
    const modelName = "hf-" + order.jti;
    await repFetch("/models", { method: "POST", body: JSON.stringify({ owner, name: modelName, visibility: "private", hardware: "gpu-h100", description: "HeadshotForge private customer model" }) }).catch(() => {});
    const trainer = process.env.REPLICATE_TRAINER || "ostris/flux-dev-lora-trainer";
    const training = await repFetch("/models/" + trainer + "/trainings", {
      method: "POST",
      body: JSON.stringify({
        destination: owner + "/" + modelName,
        input: {
          input_images: zipUrl,
          trigger_word: TRIGGER,
          steps: 1000,
          lora_rank: 16,
          learning_rate: 0.0004,
          batch_size: 1,
          resolution: "512,768,1024",
          autocaption: true,
        },
      }),
    });
    // After training succeeds, the destination model itself is runnable:
    // job-status polls the training, generate.js runs predictions on it.
    return res.status(200).json({ jobToken: newJobToken({ demo: false, pack: pack.id, trainingId: training.id, dest: owner + "/" + modelName }), demo: false });
  } catch (e) {
    return res.status(502).json({ error: "Generation provider error: " + e.message });
  }
};
