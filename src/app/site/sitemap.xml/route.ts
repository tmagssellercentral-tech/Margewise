import { SITE } from "../brand";
import { SOLUTIONS } from "../content";
import { CATEGORIES, type Post, postUrl, posts } from "../resources/posts";

export const revalidate = 3600;

const pages = (list: Post[]): [string, number][] => [
  ["/", 1], ["/pricing", 0.9], ["/solutions", 0.8],
  ...SOLUTIONS.map((s) => [`/solutions/${s.slug}`, 0.8] as [string, number]),
  ["/integrations", 0.7], ["/tools/break-even-roas-calculator", 0.8],
  ["/resources", 0.7], ["/resources/blog", 0.8], ...CATEGORIES.filter((c) => list.some((p) => p.category === c.name)).map((c) => [`/resources/blog/category/${c.slug}`, 0.5] as [string, number]), ...list.map((p) => [postUrl(p.slug), 0.6] as [string, number]),
  ["/affiliates", 0.6], ["/support", 0.4], ["/privacy", 0.2], ["/terms", 0.2], ["/affiliate-terms", 0.2],
];

export async function GET() {
  const PAGES = pages(await posts());
  const today = new Date().toISOString().slice(0, 10);
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${PAGES.map(([p, pr]) => `  <url><loc>${SITE}${p === "/" ? "/" : p}</loc><lastmod>${today}</lastmod><priority>${pr}</priority></url>`).join("\n")}
</urlset>`;
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
