import { pageMeta } from "../../seo";
import { BlogListing } from "./listing";

export const revalidate = 3600;

export const metadata = pageMeta("/resources/blog", "Ecommerce Profit Blog: Margins, Ads and Cash Flow",
  "Plain-English articles for ecommerce sellers on true profit: margins, marketplace and payment fees, break-even ROAS, MER, POAS, cash flow and customer lifetime value.");

export default function Blog() {
  return <BlogListing active={null} page={1} />;
}
