import { SUPPORT } from "../../brand";
import { pageMeta } from "../../seo";

export const metadata = pageMeta("/help/takealot", "Connect Takealot to Margewise",
  "Step-by-step: create or copy your Takealot Seller API key and connect it to Margewise to see Takealot sales, fees and profit next to your Shopify store.");

export default function TakealotHelp() {
  return (
    <main className="s-doc">
      <h1>Connect Takealot to Margewise</h1>
      <p>
        Margewise reads your Takealot sales, Takealot&apos;s fees on each sale, your account charges (subscription, storage, inbound collections)
        and the ad credit you buy, so you can see your real Takealot profit next to your Shopify store. It takes about two minutes.
      </p>

      <h2>Before you start</h2>
      <p>
        Takealot allows <b>one active API key per seller account</b>. If another tool already uses your key (a repricer, stock sync or accounting
        app), creating a new key switches that tool off. In that case, copy the key you already have instead of creating a new one, or ask the
        person who set up the other tool for it.
      </p>

      <h2>1. Get your API key from Takealot</h2>
      <ol>
        <li>Sign in to the <a href="https://sellers.takealot.com" rel="noopener" target="_blank">Takealot Seller Portal</a> as the account owner or an admin user.</li>
        <li>In the left-hand menu, scroll down and open <b>API Integrations</b>, then <b>Seller API</b>. On some accounts it&apos;s under <b>Settings → API Access</b>.</li>
        <li>If a key is already shown and you know which tool uses it, click <b>Copy</b>. Otherwise click <b>Generate New Key</b> (or <b>Create key</b>) and copy it.</li>
      </ol>

      <h2>2. Paste it into Margewise</h2>
      <ol>
        <li>Open Margewise in your Shopify admin and go to <b>Settings → Marketplaces</b>.</li>
        <li>In the <b>Takealot</b> card, paste the key and click <b>Connect Takealot</b>.</li>
        <li>Your last 90 days of Takealot sales start loading straight away. Takealot limits how quickly data can be read, so if you see
          &ldquo;Part of your Takealot history is loaded&rdquo;, wait a minute and click <b>Sync now</b>. After that, Margewise updates every night.</li>
      </ol>

      <h2>3. See your Takealot profit</h2>
      <ul>
        <li><b>Marketplaces</b>: choose Takealot in the dropdown for sales, fees, returns, product cost and profit per product.</li>
        <li><b>Overview</b> and <b>Profit &amp; loss</b>: choose <b>Total</b> to see your whole business, or <b>Takealot</b> on its own.</li>
        <li>If a Takealot SKU doesn&apos;t match a Shopify product, add its cost under <b>Settings → Products</b> (one at a time or with the bulk template).</li>
      </ul>

      <h2>Questions</h2>
      <h3>Can Margewise change anything on Takealot?</h3>
      <p>
        Margewise only reads your data: it never changes offers, prices, stock or orders. Takealot&apos;s keys aren&apos;t limited to reading,
        so treat yours like a password and only paste it into tools you trust. Margewise stores it encrypted.
      </p>
      <h3>Why is there no actual ACOS for Takealot?</h3>
      <p>
        Takealot doesn&apos;t share which sales its ads bring in. Margewise counts ad spend when you buy ad credit and shows break-even ACOS,
        TACOS and true ROAS, so you can still see whether your Takealot ads pay their way.
      </p>
      <h3>How do I disconnect?</h3>
      <p>
        Click <b>Disconnect</b> in the Takealot card. Margewise deletes the key and your Takealot data straight away. To be sure the key can&apos;t
        be used anywhere, generate a new one in the Seller Portal.
      </p>
      <p>Stuck? Email <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a> with a screenshot and we&apos;ll help.</p>
    </main>
  );
}
