import { SITE } from "../../../brand";
import { postUrl, posts } from "../../posts";

export const revalidate = 3600;

const x = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function GET() {
  const items = (await posts()).slice(0, 50).map((p) => `<item><title>${x(p.title)}</title><link>${SITE}${postUrl(p.slug)}</link><guid>${SITE}${postUrl(p.slug)}</guid><pubDate>${new Date(`${p.published}T06:00:00Z`).toUTCString()}</pubDate><category>${x(p.category)}</category><description>${x(p.description)}</description></item>`).join("");
  const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>The Margewise blog</title><link>${SITE}/resources/blog</link><description>Articles for ecommerce sellers on true profit: margins, fees, ad returns and cash flow.</description><language>en</language>${items}</channel></rss>`;
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}
