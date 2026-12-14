import Link from "next/link";
import { SITE } from "../brand";
import { crumbsLd, JsonLd, pageMeta } from "../seo";
import { Cover } from "./cover";
import { nice, posts } from "./posts";

export const revalidate = 3600;

export const metadata = pageMeta("/resources", "Resources: Ecommerce Profit Guides",
  "Guides on true profit for ecommerce sellers, on their own store and on marketplaces: margins, fees, break-even ROAS, MER, POAS and cash flow.");

export default function Resources() {
  const list = posts();
  const groups = [...new Set(list.map((p) => p.category))];
  return (
    <main className="s-doc res res-index">
      <JsonLd data={crumbsLd([["Home", "/"], ["Resources", "/resources"]])} />
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "CollectionPage", name: "Margewise Resources", url: `${SITE}/resources`,
        hasPart: list.map((p) => ({ "@type": "BlogPosting", headline: p.title, url: `${SITE}/resources/${p.slug}`, datePublished: p.published })),
      }} />
      <p className="crumbs"><Link href="/">Home</Link> / Resources</p>
      <h1>Resources</h1>
      <p className="lead">
        Plain-English guides to the numbers behind a profitable online business: margins, fees, ad metrics and cash flow. Written for ecommerce
        sellers everywhere, whether you sell through your own store, on marketplaces or both.
      </p>
      {groups.map((g) => (
        <section key={g}>
          <h2>{g}</h2>
          <div className="rp-cards">
            {list.filter((p) => p.category === g).map((p) => (
              <Link key={p.slug} href={`/resources/${p.slug}`} className="rp-card">
                <Cover category={p.category} title={p.coverTitle ?? p.keyword} small />
                <b>{p.title}</b>
                <span>{p.description}</span>
                <small>{nice(p.published)}</small>
              </Link>
            ))}
          </div>
        </section>
      ))}
      {!list.length && <p>The first guides are on their way.</p>}
    </main>
  );
}
