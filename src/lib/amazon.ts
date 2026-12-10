// Amazon Selling Partner API basics: marketplaces, regions, Login with Amazon tokens and signed-in calls.
// One seller authorisation covers one region (North America, Europe or Far East); a seller selling in
// several regions authorises Margewise once per region.

export type AmazonRegion = "na" | "eu" | "fe";

export const REGION_NAMES: Record<AmazonRegion, string> = { na: "North America", eu: "Europe, Middle East, Africa & India", fe: "Far East" };
export const REGION_ENDPOINT: Record<AmazonRegion, string> = {
  na: "https://sellingpartnerapi-na.amazon.com",
  eu: "https://sellingpartnerapi-eu.amazon.com",
  fe: "https://sellingpartnerapi-fe.amazon.com",
};

export interface Marketplace { id: string; code: string; name: string; region: AmazonRegion; sellerCentral: string; currency: string }

export const MARKETPLACES: Marketplace[] = [
  { id: "ATVPDKIKX0DER", code: "US", name: "United States", region: "na", sellerCentral: "sellercentral.amazon.com", currency: "USD" },
  { id: "A2EUQ1WTGCTBG2", code: "CA", name: "Canada", region: "na", sellerCentral: "sellercentral.amazon.ca", currency: "CAD" },
  { id: "A1AM78C64UM0Y8", code: "MX", name: "Mexico", region: "na", sellerCentral: "sellercentral.amazon.com.mx", currency: "MXN" },
  { id: "A2Q3Y263D00KWC", code: "BR", name: "Brazil", region: "na", sellerCentral: "sellercentral.amazon.com.br", currency: "BRL" },
  { id: "A1F83G8C2ARO7P", code: "UK", name: "United Kingdom", region: "eu", sellerCentral: "sellercentral-europe.amazon.com", currency: "GBP" },
  { id: "A1PA6795UKMFR9", code: "DE", name: "Germany", region: "eu", sellerCentral: "sellercentral-europe.amazon.com", currency: "EUR" },
  { id: "A13V1IB3VIYZZH", code: "FR", name: "France", region: "eu", sellerCentral: "sellercentral-europe.amazon.com", currency: "EUR" },
  { id: "APJ6JRA9NG5V4", code: "IT", name: "Italy", region: "eu", sellerCentral: "sellercentral-europe.amazon.com", currency: "EUR" },
  { id: "A1RKKUPIHCS9HS", code: "ES", name: "Spain", region: "eu", sellerCentral: "sellercentral-europe.amazon.com", currency: "EUR" },
  { id: "A1805IZSGTT6HS", code: "NL", name: "Netherlands", region: "eu", sellerCentral: "sellercentral.amazon.nl", currency: "EUR" },
  { id: "AMEN7PMS3EDWL", code: "BE", name: "Belgium", region: "eu", sellerCentral: "sellercentral.amazon.com.be", currency: "EUR" },
  { id: "A2NODRKZP88ZB9", code: "SE", name: "Sweden", region: "eu", sellerCentral: "sellercentral.amazon.se", currency: "SEK" },
  { id: "A1C3SOZRARQ6R3", code: "PL", name: "Poland", region: "eu", sellerCentral: "sellercentral.amazon.pl", currency: "PLN" },
  { id: "A28R8C7NBKEWEA", code: "IE", name: "Ireland", region: "eu", sellerCentral: "sellercentral.amazon.ie", currency: "EUR" },
  { id: "A33AVAJ2PDY3EV", code: "TR", name: "Turkey", region: "eu", sellerCentral: "sellercentral.amazon.com.tr", currency: "TRY" },
  { id: "A2VIGQ35RCS4UG", code: "AE", name: "United Arab Emirates", region: "eu", sellerCentral: "sellercentral.amazon.ae", currency: "AED" },
  { id: "A17E79C6D8DWNP", code: "SA", name: "Saudi Arabia", region: "eu", sellerCentral: "sellercentral.amazon.sa", currency: "SAR" },
  { id: "ARBP9OOSHTCHU", code: "EG", name: "Egypt", region: "eu", sellerCentral: "sellercentral.amazon.eg", currency: "EGP" },
  { id: "AE08WJ6YKNBMC", code: "ZA", name: "South Africa", region: "eu", sellerCentral: "sellercentral.amazon.co.za", currency: "ZAR" },
  { id: "A21TJRUUN4KGV", code: "IN", name: "India", region: "eu", sellerCentral: "sellercentral.amazon.in", currency: "INR" },
  { id: "A1VC38T7YXB528", code: "JP", name: "Japan", region: "fe", sellerCentral: "sellercentral.amazon.co.jp", currency: "JPY" },
  { id: "A39IBJ37TRP1C6", code: "AU", name: "Australia", region: "fe", sellerCentral: "sellercentral.amazon.com.au", currency: "AUD" },
  { id: "A19VAU5U5O7RUS", code: "SG", name: "Singapore", region: "fe", sellerCentral: "sellercentral.amazon.sg", currency: "SGD" },
];

export const marketplaceByCode = (code: string | null | undefined) => MARKETPLACES.find((m) => m.code === code?.toUpperCase());
export const marketplaceById = (id: string) => MARKETPLACES.find((m) => m.id === id);

export const SPAPI_APP_ID = () => process.env.AMAZON_SPAPI_APP_ID ?? "";
const CLIENT_ID = () => process.env.AMAZON_SPAPI_CLIENT_ID ?? "";
const CLIENT_SECRET = () => {
  const s = process.env.AMAZON_SPAPI_CLIENT_SECRET;
  if (!s) throw new Error("AMAZON_SPAPI_CLIENT_SECRET is not set");
  return s;
};
export const amazonConnectAvailable = () => Boolean(SPAPI_APP_ID() && CLIENT_ID() && process.env.AMAZON_SPAPI_CLIENT_SECRET);

interface LwaToken { access_token: string; refresh_token?: string; expires_in?: number }

/** Login with Amazon token call: swaps a consent code, or a refresh token, for an access token. */
export async function lwaToken(form: { grant_type: "authorization_code"; code: string } | { grant_type: "refresh_token"; refresh_token: string }): Promise<LwaToken> {
  const res = await fetch("https://api.amazon.com/auth/o2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: new URLSearchParams({ ...form, client_id: CLIENT_ID(), client_secret: CLIENT_SECRET() }),
    cache: "no-store",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    if (form.grant_type === "refresh_token" && body.error === "invalid_grant")
      throw new Error("Amazon access was removed or has expired: reconnect Amazon in Settings → Marketplaces");
    throw new Error(`Amazon sign-in failed (${res.status}): ${body.error_description ?? body.error ?? "no details"}`);
  }
  return body as LwaToken;
}

/** A signed-in GET to the seller's regional Selling Partner API endpoint, retrying once when throttled. */
export async function spGet<T>(region: AmazonRegion, accessToken: string, path: string, query: Record<string, string> = {}): Promise<T> {
  const url = `${REGION_ENDPOINT[region]}${path}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ""}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { "x-amz-access-token": accessToken, accept: "application/json" }, cache: "no-store" });
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Amazon ${path} ${res.status}: ${body.errors?.[0]?.message ?? JSON.stringify(body).slice(0, 200)}`);
    return body as T;
  }
}
