"use server";

// Owner-only writes for the affiliate programme. Every action checks it's the owner's dashboard.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db, isOwnerDashboard } from "@/lib/db";
import { affiliateReport, normaliseCode, syncPartnerTransactions, validCode } from "@/lib/affiliates";
import { localDate } from "@/lib/dates";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function run(fn: () => Promise<string | void>) {
  let msg: string | void = undefined;
  let error: string | null = null;
  try {
    if (!(await isOwnerDashboard())) throw new Error("Not allowed");
    msg = await fn();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  revalidatePath("/affiliates");
  redirect(`/affiliates?${error ? `error=${encodeURIComponent(error.slice(0, 200))}` : `ok=${encodeURIComponent(msg || "Saved")}`}`);
}

export async function addAffiliate(f: FormData) {
  await run(async () => {
    const code = normaliseCode(str(f, "code"));
    const name = str(f, "name");
    const email = str(f, "email").toLowerCase();
    if (!validCode(code)) throw new Error("Codes are 3 to 20 letters or numbers, e.g. JOHN25");
    if (!name) throw new Error("Add the affiliate's name");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Add a valid email address");
    const { error } = await db().from("affiliates").insert({ code, name, email, notes: str(f, "notes") || null });
    if (error) throw new Error(error.code === "23505" ? `The code ${code} is already taken` : error.message);
    return `Added ${name} with code ${code}`;
  });
}

export async function setAffiliateActive(f: FormData) {
  await run(async () => {
    const code = str(f, "code");
    const active = str(f, "active") === "1";
    const { error } = await db().from("affiliates").update({ active }).eq("code", code);
    if (error) throw new Error(error.message);
    return active ? `${code} can be used again` : `${code} no longer accepts new referrals; existing ones still earn`;
  });
}

export async function assignReferral(f: FormData) {
  await run(async () => {
    const code = normaliseCode(str(f, "code"));
    let domain = str(f, "domain").toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (domain && !domain.includes(".")) domain = `${domain}.myshopify.com`;
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain)) throw new Error("Use the store's myshopify address, e.g. store-name.myshopify.com");
    const { data: aff } = await db().from("affiliates").select("code").eq("code", code).maybeSingle();
    if (!aff) throw new Error(`No affiliate with code ${code}`);
    const enteredAt = str(f, "entered_on") ? new Date(str(f, "entered_on") + "T00:00:00Z").toISOString() : new Date().toISOString();
    const { error } = await db().from("affiliate_referrals").upsert({ myshopify_domain: domain, code, entered_at: enteredAt, entered_by: "owner" });
    if (error) throw new Error(error.message);
    return `${domain} is now credited to ${code}`;
  });
}

export async function removeReferral(f: FormData) {
  await run(async () => {
    const { error } = await db().from("affiliate_referrals").delete().eq("myshopify_domain", str(f, "domain"));
    if (error) throw new Error(error.message);
    return "Referral removed";
  });
}

/** Records payment of the affiliate's whole cleared balance (what the page shows as due). */
export async function recordPayout(f: FormData) {
  await run(async () => {
    const code = str(f, "code");
    const today = localDate(new Date(), process.env.SHOP_TIMEZONE ?? "Africa/Johannesburg");
    const a = (await affiliateReport(today)).find((x) => x.code === code);
    if (!a) throw new Error("Affiliate not found");
    if (a.due <= 0) throw new Error(`Nothing is due to ${a.name} yet`);
    const { error } = await db().from("affiliate_payouts").insert({ code, amount: a.due, paid_on: today, note: str(f, "note") || null });
    if (error) throw new Error(error.message);
    return `Recorded $${a.due.toFixed(2)} paid to ${a.name}`;
  });
}

export async function syncSalesNow() {
  await run(async () => {
    const r = await syncPartnerTransactions();
    return "skipped" in r ? r.skipped : `Loaded ${r.saved} transactions from Shopify`;
  });
}
