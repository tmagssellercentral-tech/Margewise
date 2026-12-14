import { SUPPORT } from "../../brand";
import { pageMeta } from "../../seo";

export const metadata = pageMeta("/help/noon", "Connect noon to Margewise",
  "Step-by-step: create a noon API service account key and connect it to Margewise to see your noon sales, fees and profit in the UAE, Saudi Arabia and Egypt.");

export default function NoonHelp() {
  return (
    <main className="s-doc">
      <h1>Connect noon to Margewise</h1>
      <p>
        Margewise reads noon&apos;s transaction view, the item-level settlement report: every order&apos;s sale, referral and fulfilment fees,
        shipping credits and subsidies, plus statement fees such as storage and ads. You see your real noon profit next to your store, converted
        into your store&apos;s currency. It takes about five minutes.
      </p>

      <h2>1. Create an API key in noon</h2>
      <ol>
        <li>Sign in to noon&apos;s partner portal with the account owner&apos;s login and open the <b>Access</b> app (<b>User &amp; Access</b>).</li>
        <li>Open <b>API Users</b> in the left-hand menu and click <b>Add Service Account</b>. Give it a name such as &ldquo;Margewise&rdquo;.
          noon allows one service account per partner account, so if one already exists, open it and add a new key instead.</li>
        <li>Under the service account, click <b>Add new</b> to create a key. Leave the <b>IP whitelist empty</b>: Margewise runs in the cloud
          without a fixed IP address, so a restricted key won&apos;t work. An expiry date is optional.</li>
        <li>noon downloads a <b>.json</b> key file. It&apos;s offered only once, so keep it somewhere safe.</li>
      </ol>

      <h2>2. Let the key read your reports</h2>
      <ol>
        <li>Still in the Access app, open <b>User Access</b> and find the service account&apos;s user (it ends in <b>idp.noon.partners</b>).</li>
        <li>Click <b>Manage Role</b> and add a <b>Finance</b> role, or <b>Project Owner</b> for full access. Without a role that can download
          reports, noon refuses the connection.</li>
      </ol>

      <h2>3. Upload the key file to Margewise</h2>
      <ol>
        <li>Open Margewise in your Shopify admin and go to <b>Settings → Marketplaces</b>.</li>
        <li>In the <b>Noon</b> card, choose the .json file and click <b>Connect noon</b>.</li>
        <li>Your last 90 days start loading straight away. noon builds each report before it can be downloaded, which can take a few minutes:
          if the card says noon is preparing a report, click <b>Sync now</b> again a little later. After that, Margewise updates every night.</li>
      </ol>

      <h2>4. See your noon profit</h2>
      <ul>
        <li><b>Marketplaces</b>: choose Noon in the dropdown for sales, fees, refunds, product cost and profit per product and per country.</li>
        <li><b>Overview</b> and <b>Profit &amp; loss</b>: choose <b>Total</b> for your whole business, or <b>Noon</b> on its own.</li>
        <li>Product cost is matched by your partner SKU. Add any missing costs under <b>Settings → Products</b>.</li>
      </ul>

      <h2>Questions</h2>
      <h3>Can Margewise change anything on noon?</h3>
      <p>
        Margewise only downloads reports: it never changes listings, prices, stock or orders. The key file works like a password, so only upload
        it to tools you trust. Margewise stores it encrypted.
      </p>
      <h3>Why is there no actual ACOS for noon?</h3>
      <p>
        noon doesn&apos;t share which sales its ads bring in. Ad fees on your statements are counted as ad spend, and Margewise shows break-even
        ACOS, TACOS and true ROAS so you can still see whether your noon ads pay their way.
      </p>
      <h3>How do I disconnect?</h3>
      <p>
        Click <b>Disconnect</b> in the Noon card. Margewise deletes the key and your noon data straight away. To be sure the key can&apos;t be
        used anywhere, delete it under API Users in noon.
      </p>
      <p>Stuck? Email <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a> with a screenshot and we&apos;ll help.</p>
    </main>
  );
}
