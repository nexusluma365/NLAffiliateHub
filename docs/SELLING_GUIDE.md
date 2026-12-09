# Selling guide: products, external sales pages, tracking and payouts

This guide is for the Nexus Luma administrator. Technical details are in [AFFILIATE_SYSTEM.md](AFFILIATE_SYSTEM.md), and setup is in [HANDOFF.md](HANDOFF.md).

---

## 1. Add a new product (no code)

**Before you start:** if the product's sales page or thank-you page is on another website, approve that domain first in **Admin → Settings → Approved domains**, for example `smartcreditmethod.com`. Approve `www.smartcreditmethod.com` as well if the site uses it.

In **Admin → Products → Add Product**:

| Step | What you enter |
|---|---|
| **1. Product Details** | Title, slug (the product's URL name, e.g. `smart-credit`), category, short and full description. |
| **2. Pricing & Commission** | Price in USD (stored in cents), commission type (% or fixed) and value. The form shows the estimated affiliate earnings per sale. Optionally, paste a Stripe Price ID; it must match the price. |
| **3. Images & Files** | Upload the cover image. Then either upload the paid file, or use **Register an existing file** with its key in the private bucket, e.g. `deliverables/complete-digital-skill-bundle/Complete Digital Skill Bundle.zip`. Optionally set a download limit or access period. |
| **4. Sales Page & Checkout** | **Sales Page URL** (e.g. `https://smartcreditmethod.com`), or leave it empty to use the hosted page. **Thank-You Page URL** (optional). The **Sales Page Integration** panel shows your Buy Now code. |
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

## 2. Put a Buy Now button on any website

Open the product, go to step 4, and copy the code from **Sales Page Integration**.

**On the sales page:**
```html
<script src="https://<your-site>/embed/nexusluma.js" defer></script>
<a href="https://<your-site>/buy/smart-credit" data-nexusluma-buy="smart-credit">Buy Now</a>
```
- You can style the link however you like. To use an existing button, add `data-nexusluma-buy="<slug>"` to it and load the script once per page.
- Every button sends the buyer to Nexus Luma's Stripe Checkout, at the price stored in the database. Nothing on the page can change the price, the commission or the affiliate.
- The script remembers the affiliate's click code (`?nlc=…`) on your sales site for up to 30 days. A visitor can browse several pages before buying and the affiliate still gets credit.
- Without JavaScript the link still works, but the sale is not credited to an affiliate.

**On the thank-you page** (if you set one):
```html
<script src="https://<your-site>/embed/nexusluma.js" defer></script>
<div data-nexusluma-download></div>
```
The box shows the product name and a **Download Now** button. It still works if the buyer refreshes the page.

**What happens at checkout**
1. Buyer clicks Buy Now → `https://<your-site>/buy/<slug>?nlc=…`.
2. The server looks up the product and price, checks the click code, records the commission rate, and opens Stripe Checkout.
3. Buyer pays, and Stripe returns them to `https://<your-site>/api/checkout/complete`.
4. The server confirms the payment with Stripe and records the order once. This works even if Stripe's webhook is late. It then creates a download link that is valid for 24 hours.
5. Buyer lands on your thank-you page with `?nl_access=…`, and the download box uses it. If no thank-you page is set, or its domain isn't approved, they land on the hosted page instead.
6. The buyer also receives an email with a private download link. A lost link can be re-sent at `/order/recover`.

**Pressing Back on Stripe** returns the buyer to your sales page with `?nl_checkout=canceled`.

**Test checkout:** step 4 → **Test checkout** opens real Stripe Checkout. While Stripe is in test mode, use card 4242 4242 4242 4242.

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
