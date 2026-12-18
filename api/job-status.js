// GET ?job=<jobToken> -> {stage, demo}
// stage: "training" | "ready" | "failed"
const { verifyToken, repFetch } = require("./_lib");

module.exports = async (req, res) => {
  const job = verifyToken(req.query.job || "");
  if (!job || job.kind !== "job") return res.status(401).json({ error: "Invalid job token" });
  if (job.demo) {
    // Demo jobs "train" for ~20 seconds so the progress UI is exercised.
    const age = Date.now() - (job.iat || 0);
    return res.status(200).json({ stage: age < 20000 ? "training" : "ready", demo: true });
  }
  try {
    const t = await repFetch("/trainings/" + encodeURIComponent(job.trainingId));
    if (t.status === "succeeded") return res.status(200).json({ stage: "ready", demo: false });
    if (t.status === "failed" || t.status === "canceled") return res.status(200).json({ stage: "failed", demo: false, error: t.error || "training failed" });
    return res.status(200).json({ stage: "training", demo: false });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
