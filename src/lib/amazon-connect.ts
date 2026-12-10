// "Connect Amazon": the seller approves Margewise in Seller Central, Amazon sends a one-off code back,
// and Margewise keeps the refresh token (encrypted) for that seller and region. A store can connect
// several Amazon seller accounts and regions. Access is read-only: nothing is ever changed on Amazon.

import { db } from "./db";
import { decrypt, encrypt } from "./shopify-app";
import { makeState, readState } from "./meta-connect";
import { lwaToken, marketplaceByCode, marketplaceById, SPAPI_APP_ID, spGet, type AmazonRegion } from "./amazon";

export const AMAZON_REDIRECT = () => process.env.AMAZON_SPAPI_REDIRECT_URI ?? "https://app.margewise.io/api/oauth/amazon/callback";

/** Seller Central's consent page for the marketplace the seller signs in to. */
export function consentUrl(shopId: string, marketCode: string): string {
  const m = marketplaceByCode(marketCode);
  if (!m) throw new Error("Unknown marketplace");
  const q = new URLSearchParams({ application_id: SPAPI_APP_ID(), state: makeState(`${shopId}:${m.code}`), redirect_uri: AMAZON_REDIRECT() });
  // Until Amazon publishes the app, sellers authorise the draft ("beta") version.
  if (process.env.AMAZON_SPAPI_DRAFT !== "0") q.set("version", "beta");
  return `https://${m.sellerCentral}/apps/authorize/consent?${q}`;
}

/** Reads the state Amazon hands back: which store, and which marketplace it signed in from. */
export function readAmazonState(state: string | null): { shopId: string; region: AmazonRegion; code: string } | null {
  const v = readState(state);
  const [shopId, code] = v?.split(":") ?? [];
  const m = marketplaceByCode(code);
  return shopId && m ? { shopId, region: m.region, code: m.code } : null;
}

interface Participation {
  marketplace: { id: string; name: string; countryCode: string; defaultCurrencyCode: string };
  participation: { isParticipating: boolean; hasSuspendedListings: boolean };
  storeName?: string;
}

export interface ConnectedMarketplace { id: string; code: string; name: string; currency: string }

/** Swaps Amazon's code for a refresh token, finds the marketplaces the seller sells in and saves the connection. */
export async function completeAmazonConnection(shopId: string, region: AmazonRegion, sellingPartnerId: string, code: string) {
  const t = await lwaToken({ grant_type: "authorization_code", code });
  if (!t.refresh_token) throw new Error("Amazon didn't return a refresh token");
  const r = await spGet<{ payload: Participation[] }>(region, t.access_token, "/sellers/v1/marketplaceParticipations");
  const markets: ConnectedMarketplace[] = (r.payload ?? [])
    .filter((p) => p.participation.isParticipating && marketplaceById(p.marketplace.id)?.region === region)
    .map((p) => ({ id: p.marketplace.id, code: p.marketplace.countryCode, name: p.marketplace.name, currency: p.marketplace.defaultCurrencyCode }));
  const storeName = r.payload?.find((p) => p.storeName)?.storeName ?? null;
  const { data, error } = await db().from("amazon_connections").upsert({
    shop_id: shopId, selling_partner_id: sellingPartnerId, region, refresh_token_enc: encrypt(t.refresh_token),
    store_name: storeName, marketplaces: markets, last_error: null, updated_at: new Date().toISOString(),
  }, { onConflict: "shop_id,selling_partner_id,region" }).select("id").single();
  if (error || !data) throw new Error(error?.message ?? "Couldn't save the Amazon connection");
  return { id: data.id as string, storeName, markets };
}

export interface AmazonConnection {
  id: string; selling_partner_id: string; region: AmazonRegion; store_name: string | null;
  marketplaces: ConnectedMarketplace[]; connected_at: string; last_sync_at: string | null; last_error: string | null;
}

export async function amazonConnections(shopId: string): Promise<AmazonConnection[]> {
  const { data, error } = await db().from("amazon_connections")
    .select("id, selling_partner_id, region, store_name, marketplaces, connected_at, last_sync_at, last_error")
    .eq("shop_id", shopId).order("connected_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as AmazonConnection[];
}

/** A fresh access token for one stored connection. */
export async function amazonAccessToken(connectionId: string): Promise<{ token: string; region: AmazonRegion }> {
  const { data: c, error } = await db().from("amazon_connections").select("refresh_token_enc, region").eq("id", connectionId).single();
  if (error || !c) throw new Error("Amazon connection not found");
  const t = await lwaToken({ grant_type: "refresh_token", refresh_token: decrypt(c.refresh_token_enc) });
  return { token: t.access_token, region: c.region as AmazonRegion };
}
