import Link from "next/link";
import { SITE } from "../brand";
import { crumbsLd, JsonLd, pageMeta } from "../seo";
import { PostCard } from "./blog/listing";
import { postUrl, posts } from "./posts";

export const revalidate = 3600;

export const metadata = pageMeta("/resources", "Resources: Ecommerce Profit Blog, Tools and Guides",
  "The Margewise blog, free calculators and setup guides for ecommerce sellers: true profit, margins, fees, break-even ROAS, MER, POAS and cash flow.");

const TOOLS = [
  { href: "/tools/break-even-roas-calculator", title: "Break-even ROAS calculator", text: "Find the ROAS your ads need to cover every cost, and the target ROAS for the profit you want." },
];
const GUIDES = [
  { href: "/help/noon", title: "Connect your Noon store", text: "Create a Noon API key and see Noon orders, fees and payouts in Margewise." },
  { href: "/help/takealot", title: "Connect your Takealot store", text: "Link your Takealot seller account so every Takealot sale is costed too." },
];

export default async function Resources() {
  const latest = (await posts()).slice(0, 3);
  return (
    <main className="bl res-hub">
      <JsonLd data={crumbsLd([["Home", "/"], ["Resources", "/resources"]])} />
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "CollectionPage", name: "Margewise Resources", url: `${SITE}/resources`,
        hasPart: [
          { "@type": "Blog", name: "The Margewise blog", url: `${SITE}/resources/blog` },
          ...latest.map((p) => ({ "@type": "BlogPosting", headline: p.title, url: `${SITE}${postUrl(p.slug)}`, datePublished: p.published })),
        ],
      }} />
      <header className="bl-hero">
        <div className="wrap">
          <p className="rp-crumbs"><Link href="/">Home</Link> / Resources</p>
          <h1>Resources</h1>
          <p className="bl-lead">
            Everything we publish to help ecommerce sellers understand their numbers: the blog, free calculators and setup guides. Written for sellers
            everywhere, whether you sell through your own store, on marketplaces or both.
          </p>
          <nav className="bl-topics" aria-label="Resources">
            <Link href="/resources/blog">Blog</Link>
            <a href="#tools">Free tools</a>
            <a href="#guides">Setup guides</a>
          </nav>
        </div>
      </header>

      <div className="wrap bl-main">
        <div className="res-hub-head">
          <h2 className="bl-h">Latest from the blog</h2>
          <Link href="/resources/blog" className="res-hub-more">All articles</Link>
        </div>
        <div className="bl-grid">{latest.map((p) => <PostCard key={p.slug} p={p} />)}</div>
        {!latest.length && <p className="bl-empty">The first articles are on their way.</p>}

        <h2 className="bl-h" id="tools">Free tools</h2>
        <div className="res-hub-links">
          {TOOLS.map((t) => <Link key={t.href} href={t.href}><b>{t.title}</b><span>{t.text}</span></Link>)}
        </div>

        <h2 className="bl-h" id="guides">Setup guides</h2>
        <div className="res-hub-links">
          {GUIDES.map((t) => <Link key={t.href} href={t.href}><b>{t.title}</b><span>{t.text}</span></Link>)}
        </div>
      </div>
    </main>
  );
}
