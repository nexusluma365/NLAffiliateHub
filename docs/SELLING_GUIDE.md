# Selling guide: products, external sales pages, tracking and payouts

This guide is for the Nexus Luma administrator. Technical details are in [AFFILIATE_SYSTEM.md](AFFILIATE_SYSTEM.md), and setup is in [HANDOFF.md](HANDOFF.md).

---

## 1. Add a new product (one page)

**Admin → Products → Add product** opens a single page:

1. **Product:** name, one or two sentences on what the customer gets, category, cover image.
2. **Price & commission:** price and commission %. The page shows what affiliates earn per sale.
3. **Product file:** the PDF/ZIP/video customers receive. It goes to private storage; only paying customers get a download link.
4. **Sales page:** your own page's address (its domain is approved automatically), or "Create a simple page for me".
5. Tick **I own this product**, then press **Create product & get payment link**.

You get the product's **payment link** (`/pay/<product>`). Paste it into every Buy Now button on your sales page, optionally add the one-line script shown, and press **Test checkout**. If anything blocks publishing, the page says what and keeps your work; press **Try again**.

The steps below describe the **advanced editor** (Add product → *Advanced editor*, or Edit on any product), which adds affiliate swipe copy, third-party licenses, thank-you pages and Stripe price IDs.

### Advanced editor

**Before you start (advanced editor only):** if the product's sales page or thank-you page is on another website, approve that domain first in **Admin → Settings → Approved domains**, for example `smartcreditmethod.com`. Approve `www.smartcreditmethod.com` as well if the site uses it.

In **Admin → Products → Add Product**:

| Step | What you enter |
|---|---|
| **1. Product Details** | Title, slug (the product's URL name, e.g. `smart-credit`), category, short and full description. |
| **2. Pricing & Commission** | Price in USD (stored in cents), commission type (% or fixed) and value. The form shows the estimated affiliate earnings per sale. Optionally, paste a Stripe Price ID; it must match the price. |
| **3. Images & Files** | Upload the cover image. Then either upload the paid file, or use **Register an existing file** with its key in the private bucket, e.g. `deliverables/complete-digital-skill-bundle/Complete Digital Skill Bundle.zip`. Optionally set a download limit or access period. |
| **4. Sales Page & Checkout** | **Sales Page URL** (e.g. `https://smartcreditmethod.com`), or leave it empty to use the hosted page. **Thank-You Page URL** (optional). Copy the **Pay URL** into your sales page's Buy Now button. |
| **5. Affiliate Resources** | Promotional copy, images, captions, email templates, approved claims. |
| **6. Licensing** | Click **Mark as owned by Nexus Luma**. |
| **7. Review & Publish** | Click **Validate**, then **Publish to marketplace**. |

Publishing is blocked until all of these pass:

- required fields are filled in;
- the price and commission are valid (commission greater than $0 and less than the price);
- Stripe checkout is configured;
- the sales page and thank-you page are on approved https domains;
- the file exists in private R2 with the recorded size;
- the product is not a sample listing.

Once published, the product appears in the marketplace immediately, and affiliates can promote it.

**To change price, commission, slug or sales page:** click **Unpublish**, edit, then publish again. Commissions already earned keep the rate in effect when they were earned.

**Archive** hides a product but keeps its sales history. Only drafts without orders can be deleted.

## 2. The Pay URL: connect any sales page to checkout

Every product automatically gets a permanent, reusable **Pay URL**:

```
https://<your-site>/pay/<product-slug>
```

You'll find it at the top of the product editor and in **Admin → Products**, each with a **Copy Pay URL** button.

**Connect a sales page in two steps:**
1. **Paste the Pay URL into your Buy Now button**, as the button's link. Paste it into every Buy button on the page.
2. **Add the script once to your sales site**, in the header or footer of every page:
   ```html
   <script src="https://<your-site>/embed/nexusluma.js" defer></script>
   ```
   The script carries the affiliate's signed click code (`?nlc=…`) to any link that points to a Pay URL. Affiliates are then credited even though the sales page is on a different domain, and even if the visitor browses several pages first.

   Without the script, the Pay URL still works and most browsers still credit the affiliate through a first-party cookie. The script makes it reliable everywhere. Elements with `data-nexusluma-buy="<slug>"` work too.

**On the thank-you page** (if you set one), paste the download box:
```html
<script src="https://<your-site>/embed/nexusluma.js" defer></script>
<div data-nexusluma-download></div>
```

**What happens when a customer clicks Buy Now**
1. The Pay URL `https://<your-site>/pay/<slug>?nlc=…` creates a **fresh Stripe Checkout Session** at the product's current price from the database. The URL never expires, and each customer gets their own session. Nothing in the URL or on the page can change the price, the commission, or which affiliate is credited.
2. The customer pays on Stripe, and Stripe returns them to `https://<your-site>/api/checkout/complete`.
3. The server confirms with Stripe that the payment is paid, then records the order and the affiliate's commission once. This works even if Stripe's webhook is late.
4. The customer lands on your thank-you page with a download link valid for 24 hours, and also receives it by email. A lost link can be re-sent at `/order/recover`.

**Pressing Back on Stripe** returns the customer to your sales page.

**Test Checkout:** step 4 of the product editor (or the Pay URL bar). While Stripe is in test mode, use card 4242 4242 4242 4242.

**Payment Integration Status** (step 4) shows, live:

| Item checked | What "OK" means |
|---|---|
| Stripe checkout | Stripe is configured and the price is valid |
| Digital delivery | The file exists in private storage |
| Sales page & affiliate tracking | The sales page is on an approved domain |
| Thank-you page | The thank-you page is on an approved domain |
| Published | The product is live, so the Pay URL accepts payments |

## 3. How affiliate tracking works

- **Affiliate links:** `https://<your-site>/go/<slug>?ref=NL-AF-001234`. Each affiliate can promote up to two products at a time.
- **Click recording:** the click is stored with the product, time, device and referring site. Bots and link previews are ignored, and IP addresses are stored only as a one-way hash.
- **Signed click code:** the visitor is sent to the sales page with `?nlc=<click id>.<signature>`. The signature proves the code came from a real `/go` click, so codes can't be invented or edited.
- **Attribution rule:** a purchase of the **same product** within **30 days** of the click credits that affiliate. If the visitor clicked several affiliates' links, the **most recent click wins**. The window is set in Settings.
- **Every purchase is re-checked:** the click must exist, be for that product, fall inside the window, and belong to an active affiliate.
- **Never credited:** self-referrals (the buyer's email matches the affiliate's), suspended affiliates, and failed or unpaid payments.

## 4. How commissions and payouts work

| Status the affiliate sees | Meaning |
|---|---|
| **Pending** | The sale was confirmed by Stripe. It is inside the 30-day refund holding period. |
| **Approved / payable** | The holding period has passed and the order is still paid. |
| **Transfer initiated** | Included in a payout that is being sent. |
| **Transferred** | Stripe transfer sent to the affiliate's Stripe account, or the manual payment was recorded with its reference. |
| **Deposited to bank** | Stripe reported the affiliate's bank deposit. Needs the Connect webhook (HANDOFF §4.4). |
| **Reversed** | Refund or chargeback. If the commission was already paid, it is deducted from the next payout. |

Example: a $97 sale at 50% gives the affiliate **$48.50**. Nexus Luma keeps $48.50 before Stripe fees; tax is excluded from the commission. **Admin → Overview** shows gross sales, fees, refunds, commissions and net revenue.

**Payout rules:**
- **Stripe Connect:** affiliates set up payouts in **Dashboard → Payouts**, and Stripe verifies their identity and bank. With **Automatic Stripe payouts** on (Admin → Settings), the hourly job transfers each approved balance at or above the minimum ($25 by default). It only does this when your **available** Stripe balance covers the transfer. Each payout has its own idempotency key, and only one payout per affiliate can be in progress, so a commission is never transferred twice.
- **Manual (PayPal):** go to **Admin → Payouts → Run payouts**, pay the affiliate, then click **Mark paid** and enter the reference.
- **Failures:** a failed transfer returns the balance to the affiliate and alerts you. It is retried on the next run.
- **Timing:** bank deposits follow Stripe's schedule (typically 2–7 days); they are not instant.
