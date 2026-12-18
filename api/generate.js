// POST {jobToken, indices:[n,...]} -> {predictions:[{index, predictionId}]}
// GET  ?job=<jobToken>&prediction=<id> -> {status, outputs:[url]}
// Runs predictions on the customer's own fine-tuned model (job.dest).
// In demo mode it returns the pre-generated sample gallery instead.
const { PACKS, generationPlan, verifyToken, repFetch } = require("./_lib");

const DEMO_GALLERY = [
  { url: "/samples/after-woman-studio.webp", label: "Studio Grey" },
  { url: "/samples/after-man-studio.webp", label: "Studio Grey" },
  { url: "/samples/after-woman-outdoor.webp", label: "Outdoor City" },
  { url: "/samples/after-man-office.webp", label: "Bright Office" },
];

module.exports = async (req, res) => {
  if (req.method === "GET") {
    const job = verifyToken(req.query.job || "");
    if (!job || job.kind !== "job") return res.status(401).json({ error: "Invalid job token" });
    if (job.demo) return res.status(200).json({ status: "succeeded", outputs: [] });
    try {
      const p = await repFetch("/predictions/" + encodeURIComponent(req.query.prediction || ""));
      const outputs = p.status === "succeeded" ? (Array.isArray(p.output) ? p.output : [p.output]).filter(Boolean) : [];
      return res.status(200).json({ status: p.status, outputs });
    } catch (e) { return res.status(502).json({ error: e.message }); }
  }
  if (req.method !== "POST") return res.status(405).json({ error: "POST or GET" });
  const { jobToken, indices } = req.body || {};
  const job = verifyToken(jobToken || "");
  if (!job || job.kind !== "job") return res.status(401).json({ error: "Invalid job token" });
  const pack = PACKS[job.pack];
  const plan = generationPlan(pack);
  const wanted = (Array.isArray(indices) ? indices : []).filter((i) => Number.isInteger(i) && i >= 0 && i < plan.length).slice(0, 8);
  if (!wanted.length) return res.status(400).json({ error: "No valid indices" });

  if (job.demo) {
    return res.status(200).json({ demo: true, predictions: wanted.map((i) => ({ index: i, predictionId: "demo", output: DEMO_GALLERY[i % DEMO_GALLERY.length] })) });
  }
  try {
    const predictions = [];
    for (const i of wanted) {
      const item = plan[i];
      const p = await repFetch("/models/" + job.dest + "/predictions", {
        method: "POST",
        body: JSON.stringify({ input: { prompt: item.prompt, negative_prompt: item.negative, width: 896, height: 1152, num_outputs: 1, guidance: 3.5, num_inference_steps: 28, seed: item.seed, output_format: "jpg", output_quality: 90 } }),
      });
      predictions.push({ index: i, predictionId: p.id, label: item.label });
    }
    return res.status(200).json({ demo: false, predictions });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
