// The Resources library (margewise.io/resources). Each post is one entry in
// src/content/resources/posts.json plus its body in src/content/resources/<slug>.html.
// The body holds only the article sections (h2/h3, p, ul/ol, table, a): the page adds the title,
// byline, short answer, key facts, FAQs, call to action and structured data from the JSON.
// A post shows only once its published date has arrived (UTC), so posts can be added ahead of time.

import { readFileSync } from "node:fs";
import path from "node:path";
import raw from "@/content/resources/posts.json";

export interface Post {
  slug: string;
  title: string;
  metaTitle?: string;
  description: string;
  category: string;
  keyword: string;
  published: string; // YYYY-MM-DD
  updated: string;
  answer: string; // HTML allowed: strong, em, a
  facts: string[];
  faqs: { q: string; a: string }[];
  cta?: string;
  dek?: string; // one-line subtitle under the title
  coverTitle?: string; // short title for the cover card (defaults to the keyword)
}

const slugify = (t: string) => t.toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The body with ids on each h2 (for the table of contents) and the inline call to action filled in. */
export function prepare(html: string, ctaHtml: string): { html: string; toc: { id: string; text: string }[] } {
  const toc: { id: string; text: string }[] = [];
  const out = html.replace(/<h2>([\s\S]*?)<\/h2>/g, (_m, inner: string) => {
    const text = inner.replace(/<[^>]+>/g, "").trim();
    const id = slugify(text);
    toc.push({ id, text });
    return `<h2 id="${id}">${inner}</h2>`;
  }).replace("<!--cta-->", ctaHtml);
  return { html: out, toc };
}

const today = () => new Date().toISOString().slice(0, 10);

/** Published posts, newest first. */
export function posts(): Post[] {
  return (raw as Post[]).filter((p) => p.published <= today()).sort((a, b) => b.published.localeCompare(a.published));
}

export const post = (slug: string) => posts().find((p) => p.slug === slug) ?? null;

/** Blog topics, in the order they show on the blog. A post's "category" must be one of these names. */
export const CATEGORIES: { name: string; slug: string; blurb: string }[] = [
  { name: "Profit and margins", slug: "profit-and-margins", blurb: "Gross, contribution and net margin, product costs, pricing and the real profit on every order." },
  { name: "Advertising profit", slug: "advertising-profit", blurb: "Break-even ROAS, MER, POAS and how to tell which ads actually make money." },
  { name: "Marketplaces", slug: "marketplaces", blurb: "Fees, payouts and profit on Amazon, Takealot, noon and other marketplaces." },
  { name: "Cash flow and finance", slug: "cash-flow-and-finance", blurb: "Cash flow, stock funding, P&L, accounting and the numbers your accountant asks for." },
  { name: "Growth and retention", slug: "growth-and-retention", blurb: "Customer lifetime value, repeat purchases, CAC and growing without losing margin." },
  { name: "Shopify and tools", slug: "shopify-and-tools", blurb: "Shopify fees, reports, apps and the tools that help sellers see their numbers." },
];
export const catSlug = (name: string) => CATEGORIES.find((c) => c.name === name)?.slug ?? slugify(name);
export const catBySlug = (slug: string) => CATEGORIES.find((c) => c.slug === slug) ?? null;
export const postUrl = (slug: string) => `/resources/blog/${slug}`;
export const PER_PAGE = 12;

export function body(slug: string): string {
  if (!/^[a-z0-9-]+$/.test(slug)) return "";
  return readFileSync(path.join(process.cwd(), "src/content/resources", `${slug}.html`), "utf8");
}

export const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Plain-text reading time from the body. */
export const readMinutes = (html: string) => Math.max(2, Math.round(html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length / 220));
