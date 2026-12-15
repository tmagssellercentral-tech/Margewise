import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pageMeta } from "../../../../seo";
import { CATEGORIES, catBySlug } from "../../../posts";
import { BlogListing } from "../../listing";

export const revalidate = 3600;
export const generateStaticParams = () => CATEGORIES.map((c) => ({ cat: c.slug }));

export async function generateMetadata({ params }: { params: Promise<{ cat: string }> }): Promise<Metadata> {
  const c = catBySlug((await params).cat);
  if (!c) return {};
  return pageMeta(`/resources/blog/category/${c.slug}`, `${c.name}: Ecommerce Profit Articles`, c.blurb);
}

export default async function BlogCategory({ params }: { params: Promise<{ cat: string }> }) {
  const c = catBySlug((await params).cat);
  if (!c) notFound();
  return <BlogListing active={c.slug} page={1} />;
}
