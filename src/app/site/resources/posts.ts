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
}

const today = () => new Date().toISOString().slice(0, 10);

/** Published posts, newest first. */
export function posts(): Post[] {
  return (raw as Post[]).filter((p) => p.published <= today()).sort((a, b) => b.published.localeCompare(a.published));
}

export const post = (slug: string) => posts().find((p) => p.slug === slug) ?? null;

export function body(slug: string): string {
  if (!/^[a-z0-9-]+$/.test(slug)) return "";
  return readFileSync(path.join(process.cwd(), "src/content/resources", `${slug}.html`), "utf8");
}

export const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Plain-text reading time from the body. */
export const readMinutes = (html: string) => Math.max(2, Math.round(html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length / 220));
