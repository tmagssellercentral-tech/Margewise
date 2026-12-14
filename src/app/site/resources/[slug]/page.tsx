import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cta, SITE } from "../../brand";
import { crumbsLd, JsonLd, pageMeta } from "../../seo";
import { body, nice, post, posts, readMinutes } from "../posts";

export const revalidate = 3600;
export const generateStaticParams = () => posts().map((p) => ({ slug: p.slug }));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const p = post((await params).slug);
  if (!p) return {};
  const m = pageMeta(`/resources/${p.slug}`, p.metaTitle ?? p.title, p.description);
  return { ...m, openGraph: { ...m.openGraph, type: "article", publishedTime: p.published, modifiedTime: p.updated } };
}

export default async function ResourcePost({ params }: { params: Promise<{ slug: string }> }) {
  const p = post((await params).slug);
  if (!p) notFound();
  const html = body(p.slug);
  const url = `${SITE}/resources/${p.slug}`;
  const related = posts().filter((x) => x.slug !== p.slug).sort((a, b) => Number(b.category === p.category) - Number(a.category === p.category)).slice(0, 3);
  return (
    <main className="s-doc res">
      <JsonLd data={crumbsLd([["Home", "/"], ["Resources", "/resources"], [p.title, `/resources/${p.slug}`]])} />
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "BlogPosting", headline: p.title, description: p.description,
        datePublished: p.published, dateModified: p.updated, mainEntityOfPage: url, url, keywords: p.keyword, articleSection: p.category,
        author: { "@type": "Organization", name: "Margewise", url: SITE },
        publisher: { "@type": "Organization", name: "Margewise", url: SITE, logo: { "@type": "ImageObject", url: `${SITE}/margewise-icon.svg` } },
      }} />
      {p.faqs.length > 0 && <JsonLd data={{
        "@context": "https://schema.org", "@type": "FAQPage",
        mainEntity: p.faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
      }} />}
      <p className="crumbs"><Link href="/">Home</Link> / <Link href="/resources">Resources</Link> / {p.category}</p>
      <article>
        <h1>{p.title}</h1>
        <p className="res-meta">
          By the Margewise team · Published {nice(p.published)}{p.updated !== p.published ? ` · Updated ${nice(p.updated)}` : ""} · {readMinutes(html)} min read
        </p>
        <div className="res-answer" dangerouslySetInnerHTML={{ __html: p.answer }} />
        {p.facts.length > 0 && (
          <div className="res-facts">
            <b>Key facts</b>
            <ul>{p.facts.map((f) => <li key={f}>{f}</li>)}</ul>
          </div>
        )}
        <div className="res-body" dangerouslySetInnerHTML={{ __html: html }} />
        {p.faqs.length > 0 && (
          <section>
            <h2>Frequently asked questions</h2>
            {p.faqs.map((f) => <div key={f.q}><h3>{f.q}</h3><p>{f.a}</p></div>)}
          </section>
        )}
        <div className="res-cta">
          <p>{p.cta ?? "Margewise shows your true profit after every cost, on Shopify and your marketplaces."}</p>
          <a className="btn mint" href={cta.href}>{cta.label}</a>
        </div>
        <p className="s-small">This article is general information, not financial or tax advice.</p>
      </article>
      {related.length > 0 && (
        <aside>
          <h2>More guides</h2>
          <div className="res-list">
            {related.map((r) => (
              <Link key={r.slug} href={`/resources/${r.slug}`} className="res-card"><b>{r.title}</b><span>{r.description}</span></Link>
            ))}
          </div>
        </aside>
      )}
    </main>
  );
}
