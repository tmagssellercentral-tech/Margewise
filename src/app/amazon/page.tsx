import { redirect } from "next/navigation";

/** Old address: Amazon now lives under Marketplaces. */
export default function AmazonMoved() {
  redirect("/marketplaces?channel=amazon");
}
