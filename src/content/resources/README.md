# Margewise blog: how to add a post

There are two ways to publish. The scheduled blog writer inserts a row into the Supabase table `blog_posts` (slug, post = the JSON entry described below, html = the body, status 'published', research = keyword data); no code change or deploy is needed and the post appears within the hour. Or add the files below and deploy.

Posts appear at https://margewise.io/resources/blog/<slug> (old /resources/<slug> links redirect there). They are listed on /resources/blog, on their category page /resources/blog/category/<category-slug>, in the RSS feed /resources/blog/rss.xml and in the sitemap, all automatically. Each post is two things in this folder:

1. **An entry in `posts.json`** (copy an existing entry):
   - `slug`: lowercase words with hyphens, e.g. `mer-vs-roas`. It becomes the URL.
   - `title`: the H1. `metaTitle` (optional): the browser and Google title, under 60 characters; " | Margewise" is added automatically.
   - `description`: 140 to 160 characters, for Google and the resources list.
   - `category`: exactly one of `Profit and margins`, `Advertising profit`, `Marketplaces`, `Cash flow and finance`, `Growth and retention`, `Shopify and tools` (the list lives in `CATEGORIES` in `src/app/site/resources/posts.ts`).
   - `keyword`: the primary keyword.
   - `published` and `updated`: `YYYY-MM-DD`. A post stays hidden until its published date (UTC), so posts can be added in advance.
   - `answer`: the 2 to 3 sentence direct answer shown at the top (HTML allowed: `<strong>`, `<em>`, `<a>`). This is what AI assistants quote.
   - `facts`: 3 to 5 short key facts.
   - `faqs`: 3 to 5 questions with plain-text answers (they become FAQ structured data).
   - `cta` (optional): one or two sentences for the closing call to action.
   - `dek`: a one-line subtitle under the title. `coverTitle`: two to four words for the cover card (defaults to the keyword).

2. **The body in `<slug>.html`**: only the article sections, using `<h2>`, `<h3>`, `<p>`, `<ul>`, `<ol>`, `<table>` (with `<thead>`/`<tbody>`), `<strong>`, `<em>` and `<a>`.
   Use plain `<h2>` tags with no attributes (the page adds the ids and the table of contents). Do not include `<html>`, `<head>`, `<style>`, `<script>`, the title, byline, answer box, key facts, FAQs or call to action: the page template adds those, plus breadcrumbs, structured data (BlogPosting, FAQPage, BreadcrumbList), the sitemap entry and related posts.
   Link to other posts and pages with site paths, e.g. `<a href="/tools/break-even-roas-calculator">` or `<a href="/resources/blog/break-even-roas">`.

## What makes a good post here

Aim for 1,500 to 2,000 words: longer than a basic explainer, shorter than an encyclopaedia. Every post should have:
- **At least two visuals**, built from the components below (no image files needed).
- **Internal links** (3 to 6) to the calculator, solution pages (`/solutions/profit-dashboard`, `/solutions/ad-profit-tracking`, `/solutions/product-profit`, `/solutions/profit-and-loss`, `/solutions/customer-ltv-cac`, `/solutions/cost-tracking`), `/pricing`, `/integrations` and other posts.
- **External links** (2 to 4) to authoritative sources (Shopify, Google, Meta, Amazon, tax authorities, well-known experts), opened in a new tab: `<a href="..." rel="noopener" target="_blank">`.
- **One worked example** with real-looking numbers carried through the whole post, every figure checked.
- `<!--cta-->` once, about halfway down, where the inline call to action should appear.
- Each `<h2>` phrased the way people search or ask (they become the table of contents).

### Visual components (copy from break-even-roas.html)
- **Formula card**: `<div class="ig-formula">` with `ig-formula-eq` and `ig-frac` for fractions.
- **Where the money goes**: `<figure class="ig"><div class="ig-stack">` with `<span style="width:38%" class="c1">` segments (`c1` to `c5`, `keep`) and an `ig-legend` list.
- **Profit/loss bars**: `<div class="ig-bars">` rows with `<b class="neg|pos" style="--w:53%">` (or `class="zero"`).
- **Line chart**: an inline `<svg class="ig-chart">` with `grid`, `ylab`, `xlab`, `line`, `dot` and `note` classes.
- **Wrong vs right**: `<div class="ig-compare">` with `.bad` and `.good` cards.
- **Numbered steps**: `<ol class="ig-steps">`.
- Tables: plain `<table>` with `<thead>`/`<tbody>`; they're styled automatically.
Every `figure`/visual needs a `<figcaption>` and a `role="img" aria-label="..."` describing the numbers in words.

Rules: every number must be correct and checkable; competitors may be named only with accurate, publicly verifiable facts; no claims about Margewise features it doesn't have; never mention Flexi Muscles' own figures.
