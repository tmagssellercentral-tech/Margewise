import { SUPPORT } from "../../brand";
import { pageMeta } from "../../seo";

export const metadata = pageMeta("/help/noon", "Connect Noon to Margewise",
  "Step-by-step: create a Noon API service account key and connect it to Margewise to see your Noon sales, fees and profit in the UAE, Saudi Arabia and Egypt.");

export default function NoonHelp() {
  return (
    <main className="s-doc">
      <h1>Connect Noon to Margewise</h1>
      <p>
        Margewise reads Noon&apos;s transaction view, the item-level settlement report: every order&apos;s sale, referral and fulfilment fees,
        shipping credits and subsidies, plus statement fees such as storage and ads. You see your real Noon profit next to your store, converted
        into your store&apos;s currency. It takes about five minutes.
      </p>

      <h2>1. Open Noon&apos;s Access app</h2>
      <ol>
        <li>Sign in to Noon&apos;s partner portal as the account owner, then go to{" "}
          <a href="https://access.noon.partners" rel="noopener" target="_blank">access.noon.partners</a>. API keys live in this separate
          app, not in the Seller Lab store menu.</li>
        <li>Open <b>API Users</b> in the left-hand menu.</li>
      </ol>

      <h2>2. Create the service account and its key</h2>
      <ol>
        <li>Click <b>Add Service Account</b>. Noon allows one service account per partner account: if one already exists, open it and add a
          new key to it instead.</li>
        <li><b>Display name:</b> Margewise. <b>Username:</b> margewise (Noon adds your account&apos;s ending, such as
          @p123456.idp.noon.partners). Click <b>Next</b>.</li>
        <li><b>API Credentials:</b> set the key title to Margewise. Under <b>Advanced configuration</b>, leave <b>Whitelisted IPs empty</b>:
          Margewise runs in the cloud without a fixed IP address, so a restricted key won&apos;t work. Leaving <b>Expires at</b> empty keeps
          the connection working until you remove it.</li>
        <li>Noon shows a notice about keeping the key safe. Read it, tick <b>I agree</b>, and click <b>Download as JSON</b>. The file is offered
          only once, so save it somewhere safe. You don&apos;t need to copy the keys shown on screen: the file has everything.</li>
        <li><b>Select Role:</b> choose <b>Project Owner</b> (or a Finance role, if your account has one). Without a role that can download
          reports, Noon refuses the connection.</li>
      </ol>

      <h2>3. Upload the key file to Margewise</h2>
      <ol>
        <li>Open Margewise in your Shopify admin and go to <b>Settings → Marketplaces</b>.</li>
        <li>In the <b>Noon</b> card, choose the .json file and click <b>Connect Noon</b>.</li>
        <li>Your last 90 days start loading straight away. Noon builds each report before it can be downloaded, which can take a few minutes:
          if the card says Noon is preparing a report, click <b>Sync now</b> again a little later. After that, Margewise updates every night.</li>
      </ol>

      <h2>4. See your Noon profit</h2>
      <ul>
        <li><b>Marketplaces</b>: choose Noon in the dropdown for sales, fees, refunds, product cost and profit per product and per country.</li>
        <li><b>Overview</b> and <b>Profit &amp; loss</b>: choose <b>Total</b> for your whole business, or <b>Noon</b> on its own.</li>
        <li>Product cost is matched by your partner SKU. Add any missing costs under <b>Settings → Products</b>.</li>
      </ul>

      <h2>Questions</h2>
      <h3>Can Margewise change anything on Noon?</h3>
      <p>
        Margewise only downloads reports: it never changes listings, prices, stock or orders. The key file works like a password, so only upload
        it to tools you trust. Margewise stores it encrypted.
      </p>
      <h3>Why is there no actual ACOS for Noon?</h3>
      <p>
        Noon doesn&apos;t share which sales its ads bring in. Ad fees on your statements are counted as ad spend, and Margewise shows break-even
        ACOS, TACOS and true ROAS so you can still see whether your Noon ads pay their way.
      </p>
      <h3>How do I disconnect?</h3>
      <p>
        Click <b>Disconnect</b> in the Noon card. Margewise deletes the key and your Noon data straight away. To be sure the key can&apos;t be
        used anywhere, delete it under API Users in Noon.
      </p>
      <p>Stuck? Email <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a> with a screenshot and we&apos;ll help.</p>
    </main>
  );
}
