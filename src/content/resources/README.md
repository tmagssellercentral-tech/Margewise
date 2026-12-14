# Margewise Resources: how to add a post

Posts appear at https://margewise.io/resources/<slug>. Each post is two things in this folder:

1. **An entry in `posts.json`** (copy an existing entry):
   - `slug`: lowercase words with hyphens, e.g. `mer-vs-roas`. It becomes the URL.
   - `title`: the H1. `metaTitle` (optional): the browser and Google title, under 60 characters; " | Margewise" is added automatically.
   - `description`: 140 to 160 characters, for Google and the resources list.
   - `category`: e.g. `Advertising profit`, `Shopify fees`, `Marketplaces`, `Profit and cash`.
   - `keyword`: the primary keyword.
   - `published` and `updated`: `YYYY-MM-DD`. A post stays hidden until its published date (UTC), so posts can be added in advance.
   - `answer`: the 2 to 3 sentence direct answer shown at the top (HTML allowed: `<strong>`, `<em>`, `<a>`). This is what AI assistants quote.
   - `facts`: 3 to 5 short key facts.
   - `faqs`: 3 to 5 questions with plain-text answers (they become FAQ structured data).
   - `cta` (optional): one or two sentences for the closing call to action.

2. **The body in `<slug>.html`**: only the article sections, using `<h2>`, `<h3>`, `<p>`, `<ul>`, `<ol>`, `<table>` (with `<thead>`/`<tbody>`), `<strong>`, `<em>` and `<a>`.
   Do not include `<html>`, `<head>`, `<style>`, `<script>`, the title, byline, answer box, key facts, FAQs or call to action: the page template adds those, plus breadcrumbs, structured data (BlogPosting, FAQPage, BreadcrumbList), the sitemap entry and related posts.
   Link to other posts and pages with site paths, e.g. `<a href="/tools/break-even-roas-calculator">`.

Rules: every number must be correct and checkable; competitors may be named only with accurate, publicly verifiable facts; no claims about Margewise features it doesn't have; never mention Flexi Muscles' own figures.
