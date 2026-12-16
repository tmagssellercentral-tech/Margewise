import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { pageMeta } from "../../../../seo";
import { PER_PAGE, posts } from "../../../posts";
import { BlogListing } from "../../listing";

export const revalidate = 3600;

const count = async () => Math.max(1, Math.ceil((await posts()).length / PER_PAGE));
export const generateStaticParams = async () => Array.from({ length: Math.max(0, (await count()) - 1) }, (_, i) => ({ n: String(i + 2) }));

export async function generateMetadata({ params }: { params: Promise<{ n: string }> }): Promise<Metadata> {
  const n = Number((await params).n);
  return pageMeta(`/resources/blog/page/${n}`, `Ecommerce Profit Blog, Page ${n}`, `Page ${n} of the Margewise blog: articles for ecommerce sellers on margins, fees, ad returns and cash flow.`);
}

export default async function BlogPage({ params }: { params: Promise<{ n: string }> }) {
  const n = Number((await params).n);
  if (n === 1) permanentRedirect("/resources/blog");
  if (!Number.isInteger(n) || n < 1 || n > (await count())) notFound();
  return <BlogListing active={null} page={n} />;
}
