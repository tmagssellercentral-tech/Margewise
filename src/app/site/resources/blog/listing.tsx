// The blog listing used by /resources/blog, its category pages and its numbered pages:
// a topic bar, a featured post (first page only) and a grid of post cards with pagination.

import Link from "next/link";
import { cta, SITE } from "../../brand";
import { crumbsLd, JsonLd } from "../../seo";
import { Cover } from "../cover";
import { body, CATEGORIES, catSlug, nice, PER_PAGE, type Post, postUrl, posts, readMinutes } from "../posts";

const minutes = (p: Post) => { try { return readMinutes(body(p.slug)); } catch { return 5; } };

function Meta({ p }: { p: Post }) {
  return <small className="bl-meta">Margewise team · {nice(p.published)} · {minutes(p)} min read</small>;
}

export function PostCard({ p }: { p: Post }) {
  return (
    <Link href={postUrl(p.slug)} className="bl-card">
      <Cover category={p.category} title={p.coverTitle ?? p.keyword} small />
      <span className="bl-cat">{p.category}</span>
      <b>{p.title}</b>
      <span className="bl-desc">{p.description}</span>
      <Meta p={p} />
    </Link>
  );
}

export function BlogListing({ active, page }: { active: string | null; page: number }) {
  const all = posts();
  const list = active ? all.filter((p) => catSlug(p.category) === active) : all;
  const cat = CATEGORIES.find((c) => c.slug === active);
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const onPage = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const featured = !active && page === 1 ? onPage[0] ?? null : null;
  const rest = featured ? onPage.slice(1) : onPage;
  const base = active ? `/resources/blog/category/${active}` : "/resources/blog";
  const pageHref = (n: number) => (n === 1 ? base : `${base}/page/${n}`);
  const used = new Set(all.map((p) => catSlug(p.category)));
  const crumbs: [string, string][] = [["Home", "/"], ["Resources", "/resources"], ["Blog", "/resources/blog"]];
  if (cat) crumbs.push([cat.name, base]);

  return (
    <main className="bl">
      <JsonLd data={crumbsLd(crumbs)} />
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "Blog", name: cat ? `Margewise blog: ${cat.name}` : "The Margewise blog", url: `${SITE}${pageHref(page)}`,
        publisher: { "@type": "Organization", name: "Margewise", url: SITE },
        blogPost: list.slice(0, 30).map((p) => ({ "@type": "BlogPosting", headline: p.title, url: `${SITE}${postUrl(p.slug)}`, datePublished: p.published, dateModified: p.updated, articleSection: p.category })),
      }} />
      <header className="bl-hero">
        <div className="wrap">
          <p className="rp-crumbs"><Link href="/">Home</Link> / <Link href="/resources">Resources</Link> / {cat ? <><Link href="/resources/blog">Blog</Link> / {cat.name}</> : "Blog"}</p>
          <h1>{cat ? cat.name : "The ecommerce profit blog"}</h1>
          <p className="bl-lead">{cat ? cat.blurb : "Plain-English articles on the numbers that decide whether an online store makes money: margins, fees, ad returns, cash flow and customers. New posts every Monday, Wednesday and Friday."}</p>
          <nav className="bl-topics" aria-label="Blog topics">
            <Link href="/resources/blog" className={!active ? "on" : ""}>All articles</Link>
            {CATEGORIES.filter((c) => used.has(c.slug) || c.slug === active).map((c) => (
              <Link key={c.slug} href={`/resources/blog/category/${c.slug}`} className={c.slug === active ? "on" : ""}>{c.name}</Link>
            ))}
          </nav>
        </div>
      </header>

      <div className="wrap bl-main">
        {featured && (
          <Link href={postUrl(featured.slug)} className="bl-featured">
            <Cover category={featured.category} title={featured.coverTitle ?? featured.keyword} />
            <div>
              <span className="bl-tag">Latest</span>
              <span className="bl-cat">{featured.category}</span>
              <h2>{featured.title}</h2>
              <p>{featured.dek ?? featured.description}</p>
              <Meta p={featured} />
            </div>
          </Link>
        )}

        {rest.length > 0 && <h2 className="bl-h">{featured ? "More articles" : cat ? `Articles on ${cat.name.toLowerCase()}` : `Articles, page ${page}`}</h2>}
        <div className="bl-grid">{rest.map((p) => <PostCard key={p.slug} p={p} />)}</div>
        {!list.length && <p className="bl-empty">The first articles on this topic are on their way. <Link href="/resources/blog">See all articles</Link>.</p>}

        {pages > 1 && (
          <nav className="bl-pages" aria-label="Pages">
            {page > 1 && <Link href={pageHref(page - 1)} rel="prev">Previous</Link>}
            {Array.from({ length: pages }, (_, i) => i + 1).map((n) => n === page ? <span key={n} aria-current="page">{n}</span> : <Link key={n} href={pageHref(n)}>{n}</Link>)}
            {page < pages && <Link href={pageHref(page + 1)} rel="next">Next</Link>}
          </nav>
        )}

        <aside className="bl-cta">
          <div>
            <b>See your true profit, not just sales</b>
            <p>Margewise costs every order and judges every ad against your break-even, across your store and marketplaces. Free for up to 100 orders a month.</p>
          </div>
          <a className="btn mint" href={cta.href}>{cta.label}</a>
        </aside>
      </div>
    </main>
  );
}
