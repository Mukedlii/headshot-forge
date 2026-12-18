#!/usr/bin/env python3
"""Generate the profession/use-case landing pages into public/."""
import json, os, html

ROOT = os.path.join(os.path.dirname(__file__), "..", "public")

PAGES = [
    {
        "slug": "ai-headshots-for-realtors",
        "title": "AI Headshots for Real Estate Agents",
        "h1": "Real estate headshots that sell you before the listing",
        "intro": "Buyers and sellers Google you before they call. A sharp, current headshot on your yard signs, listings and profile pages builds instant trust — and a studio session costs $200+ and half a day.",
        "points": ["Yard-sign and listing-ready resolution", "Outdoor and office looks that match your market", "Update your photo every season for less than one photoshoot"],
        "img": "/samples/after-woman-outdoor.webp",
    },
    {
        "slug": "linkedin-headshots",
        "title": "LinkedIn Headshots — Professional Profile Photos from Selfies",
        "h1": "A LinkedIn photo that gets you hired, not skipped",
        "intro": "Profiles with a professional photo get far more views and connection requests. If your current picture is a cropped wedding photo or a car selfie, this is the fastest upgrade your profile can get.",
        "points": ["The classic studio-grey LinkedIn look included in every pack", "Recruiter-friendly: sharp, well-lit, confident", "Ready before your next application — about 15 minutes"],
        "img": "/samples/after-man-studio.webp",
    },
    {
        "slug": "ai-headshots-for-actors",
        "title": "AI Headshots for Actors & Models",
        "h1": "Casting-ready headshots without the $300 session",
        "intro": "Casting directors scroll fast. Fresh headshots in several looks — commercial smile, editorial, dramatic B&W — keep your portfolio current between paid sessions.",
        "points": ["Editorial black & white look included", "Multiple expressions and outfits from one upload", "Full usage rights for casting platforms and your portfolio"],
        "img": "/samples/after-woman-studio.webp",
    },
    {
        "slug": "ai-headshots-for-nurses",
        "title": "AI Headshots for Healthcare Professionals",
        "h1": "A trustworthy photo for your badge, profile and practice page",
        "intro": "Patients choose people they trust. A clean, professional headshot for your clinic page, directory profile or conference bio — no studio visit between shifts.",
        "points": ["Clean white and bright office looks included", "Approachable, professional, current", "Done from your phone in about 15 minutes"],
        "img": "/samples/after-woman-outdoor.webp",
    },
    {
        "slug": "ai-headshots-for-lawyers",
        "title": "AI Headshots for Lawyers & Advisors",
        "h1": "Partner-level headshots, associate-level effort",
        "intro": "Your firm bio photo is often a client's first impression. Get the boardroom look — suit, studio light, gravitas — from selfies you already have.",
        "points": ["Boardroom and studio looks included in Pro and Executive packs", "Consistent style for the whole team, one upload each", "Full-resolution files for print and web"],
        "img": "/samples/after-man-studio.webp",
    },
]

TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} | HeadshotForge</title>
<meta name="description" content="{intro}">
<link rel="stylesheet" href="/styles.css">
<script src="/config.js"></script>
<script type="application/ld+json">
{{"@context":"https://schema.org","@type":"WebApplication","name":"HeadshotForge — {title}","applicationCategory":"PhotographyApplication","offers":{{"@type":"Offer","price":"19","priceCurrency":"USD"}}}}
</script>
</head>
<body>
<div class="wrap">
<header class="site"><a class="logo" href="/">Headshot<span>Forge</span></a><a class="btn" href="/studio.html">Create my headshots</a></header>
<div class="hero">
  <h1>{h1}</h1>
  <p class="sub">{intro}</p>
  <a class="btn" href="/studio.html">Start — from $19</a>
  <div class="ba">
    <figure><img src="/samples/before-woman.webp" alt="Casual selfie before"><figcaption>Before — phone selfie</figcaption></figure>
    <figure class="after"><img src="{img}" alt="{title} result"><figcaption>After — HeadshotForge</figcaption></figure>
  </div>
</div>
<section>
  <h2>Why it works</h2>
  <div class="steps">{points}</div>
  <p style="text-align:center;margin-top:26px"><a class="btn" href="/studio.html">Get my headshots — from $19</a></p>
  <p class="note" style="text-align:center">One-time payment · ~15 minutes · Private model, deleted after delivery · 14-day money-back guarantee</p>
</section>
<footer><p><a href="/">HeadshotForge</a> — professional AI headshots from your selfies.</p></footer>
</div>
</body>
</html>
"""

for p in PAGES:
    points = "".join(f'<div class="step"><strong>{html.escape(pt)}</strong></div>' for pt in p["points"])
    out = TEMPLATE.format(title=html.escape(p["title"]), h1=html.escape(p["h1"]), intro=html.escape(p["intro"]), img=p["img"], points=points)
    dest = os.path.join(ROOT, p["slug"])
    os.makedirs(dest, exist_ok=True)
    with open(os.path.join(dest, "index.html"), "w") as f:
        f.write(out)
    print("built", p["slug"])
print("done:", len(PAGES), "pages")
