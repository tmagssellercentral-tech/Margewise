import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cta, SITE } from "../../../brand";
import { crumbsLd, JsonLd, pageMeta } from "../../../seo";
import { Cover } from "../../cover";
import { body, catSlug, nice, post, postUrl, posts, prepare, readMinutes } from "../../posts";
import { PostCard } from "../listing";

export const revalidate = 3600;
export const generateStaticParams = async () => (await posts()).map((p) => ({ slug: p.slug }));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const p = await post((await params).slug);
  if (!p) return {};
  const m = pageMeta(postUrl(p.slug), p.metaTitle ?? p.title, p.description);
  return { ...m, openGraph: { ...m.openGraph, type: "article", publishedTime: p.published, modifiedTime: p.updated } };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export default async function ResourcePost({ params }: { params: Promise<{ slug: string }> }) {
  const p = await post((await params).slug);
  if (!p) notFound();
  const inline = `<aside class="rp-inline-cta"><div><b>See your real break-even, automatically</b><p>Margewise works it out from every order's actual costs and checks each ad platform and campaign against it.</p></div><a class="btn primary" href="${esc(cta.href)}">${esc(cta.label)}</a></aside>`;
  const { html, toc } = prepare(await body(p.slug), inline);
  const url = `${SITE}${postUrl(p.slug)}`;
  const related = (await posts()).filter((x) => x.slug !== p.slug).sort((a, b) => Number(b.category === p.category) - Number(a.category === p.category)).slice(0, 3);
  const minutes = readMinutes(html);
  return (
    <main className="res-post">
      <JsonLd data={crumbsLd([["Home", "/"], ["Resources", "/resources"], ["Blog", "/resources/blog"], [p.category, `/resources/blog/category/${catSlug(p.category)}`], [p.title, postUrl(p.slug)]])} />
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "BlogPosting", headline: p.title, description: p.description,
        datePublished: p.published, dateModified: p.updated, mainEntityOfPage: url, url, keywords: p.keyword, articleSection: p.category,
        image: `${SITE}/site/og.png`, timeRequired: `PT${minutes}M`,
        author: { "@type": "Organization", name: "Margewise", url: SITE },
        publisher: { "@type": "Organization", name: "Margewise", url: SITE, logo: { "@type": "ImageObject", url: `${SITE}/margewise-icon.png` } },
      }} />
      {p.faqs.length > 0 && <JsonLd data={{
        "@context": "https://schema.org", "@type": "FAQPage",
        mainEntity: p.faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
      }} />}

      <header className="rp-hero">
        <div className="wrap rp-hero-grid">
          <div>
            <p className="rp-crumbs"><Link href="/">Home</Link> / <Link href="/resources">Resources</Link> / <Link href="/resources/blog">Blog</Link> / <Link href={`/resources/blog/category/${catSlug(p.category)}`}>{p.category}</Link></p>
            <Link className="rp-pill" href={`/resources/blog/category/${catSlug(p.category)}`}>{p.category}</Link>
            <h1>{p.title}</h1>
            {p.dek && <p className="rp-dek">{p.dek}</p>}
            <div className="rp-byline">
              <img src="/margewise-icon.svg" alt="" width={36} height={36} />
              <div><b>By the Margewise team</b><span>Updated {nice(p.updated)} · {minutes} min read</span></div>
            </div>
          </div>
          <Cover category={p.category} title={p.coverTitle ?? p.keyword} />
        </div>
      </header>

      <div className="wrap rp-grid">
        <aside className="rp-side">
          {toc.length > 0 && (
            <nav className="rp-toc" aria-label="On this page">
              <b>On this page</b>
              <ol>{toc.map((t) => <li key={t.id}><a href={`#${t.id}`}>{t.text}</a></li>)}{p.faqs.length > 0 && <li><a href="#faq">FAQs</a></li>}</ol>
            </nav>
          )}
          <div className="rp-side-cta">
            <b>True profit, every day</b>
            <p>Every order costed, every ad judged against break-even. Free for up to 100 orders a month.</p>
            <a className="btn primary small" href={cta.href}>{cta.label}</a>
          </div>
        </aside>

        <article className="rp-article">
          <div className="rp-answer"><span>Quick answer</span><p dangerouslySetInnerHTML={{ __html: p.answer }} /></div>
          {p.facts.length > 0 && (
            <div className="rp-takeaways">
              <b>Key takeaways</b>
              <ul>{p.facts.map((f) => <li key={f}>{f}</li>)}</ul>
            </div>
          )}
          <div className="rp-body" dangerouslySetInnerHTML={{ __html: html }} />
          {p.faqs.length > 0 && (
            <section className="rp-faq" id="faq">
              <h2>Frequently asked questions</h2>
              {p.faqs.map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
            </section>
          )}
          <div className="rp-author">
            <img src="/margewise-icon.svg" alt="" width={48} height={48} />
            <div>
              <b>The Margewise team</b>
              <p>We build Margewise, the profit analytics app for ecommerce sellers. We write about the numbers that decide whether a store makes money: margins, fees, ad returns and cash flow, and check every figure before we publish.</p>
            </div>
          </div>
          <p className="rp-disclaimer">This article is general information, not financial or tax advice.</p>
        </article>
      </div>

      <section className="rp-band">
        <div className="wrap">
          <div>
            <h2>Know what every sale really leaves you</h2>
            <p>{p.cta ?? "Margewise shows your true profit after every cost, across your store and marketplaces."}</p>
          </div>
          <a className="btn mint" href={cta.href}>{cta.label}</a>
        </div>
      </section>

      {related.length > 0 && (
        <section className="wrap rp-related">
          <h2>Keep reading</h2>
          <div className="bl-grid">{related.map((r) => <PostCard key={r.slug} p={r} />)}</div>
        </section>
      )}
    </main>
  );
}
