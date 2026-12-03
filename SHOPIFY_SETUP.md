# Connect your Shopify store

This guide connects your Shopify store to the delivery tracking app. When it's done:

- new and changed orders appear in **Shopify Orders** within seconds;
- you can press **Ship this order** to compare courier rates with everything filled in;
- after booking, Shopify marks the order as shipped and emails the customer the tracking link.

It takes about 15 minutes. You need to be the **store owner** (or a staff member allowed to manage apps), and you need access to the app's Vercel project.

> Shopify no longer lets you create "custom apps" inside the store admin. New apps are made in the **Shopify Dev Dashboard**. The steps below use the Dev Dashboard. If you already have an older admin-created app with an `shpat_…` token, see [Older admin-created app](#older-admin-created-app) at the end.

---

## Step 1: Create the app in the Dev Dashboard

1. Go to **https://dev.shopify.com/dashboard** and sign in with the same account you use for your store.
   - If it asks you to choose or create an organisation, pick the one your store belongs to. The store must be in the **same organisation** as the app (that's what lets the app sign in on its own).
2. Click **Apps** → **Create app**.
3. Name it, for example **Delivery Tracking**, and click **Create**.

## Step 2: Choose what the app may access (scopes)

1. In your new app, open **Versions** → **Create version**.
2. **App URL**: you can leave the default. **Allowed redirection URL(s)**: leave empty.
3. **Webhooks API version**: choose the newest, **2026-10**.
4. **Scopes**: add all of these:

   | Scope | Why |
   |---|---|
   | `read_orders` | read your orders |
   | `read_customers` | read customer names, phones and emails |
   | `read_products` | read products and their weights |
   | `read_fulfillments` | see what's already shipped |
   | `write_fulfillments` | mark orders as shipped with the tracking number |
   | `read_merchant_managed_fulfillment_orders` | find the items to ship |
   | `write_merchant_managed_fulfillment_orders` | needed by Shopify to mark them as shipped |
   | `read_all_orders` *(optional)* | only if you want to import orders **older than 60 days** (the 90-day import). The Scopes box rejects it ("Contains invalid scopes"): leave it out and request it under the app's **API access requests** if you need it. |

5. Click **Release**.

## Step 3: Allow access to customer details (protected customer data)

Shopify hides customer names, addresses, phones and emails from apps until you say why the app needs them.

1. In the app, open **Settings** → **Access requests** (in some accounts: **API access** → **Protected customer data**).
2. Click **Request access** for **Protected customer data**.
3. Tick the fields: **Name**, **Email**, **Phone**, **Address**.
4. For the reason, choose the option about **order fulfilment / shipping** and write, for example: *"We use the customer's name, phone and shipping address to book the courier and print the shipping label, and the email for shipping notifications. Data is stored in our own system for logged-in staff only."*
5. Save. For an app used only on your own store this is normally approved straight away.

If you skip this step, orders still import, but with empty customer names and addresses.

## Step 4: Install the app on your store

1. In the app, open **Home** (or **Overview**) → **Install app**, choose your store, and approve the permissions.
2. If you add scopes later (a new version), open the store's **Settings → Apps** and approve the new permissions there; Shopify doesn't apply them automatically.

## Step 5: Copy the credentials

In the app, open **Settings**. Copy:

- **Client ID**
- **Client secret** (click to reveal). Treat it like a password: don't email it or paste it in chat.

Also note your store's admin address: it ends in **`.myshopify.com`**. You'll see it in the address bar of your Shopify admin (for example `admin.shopify.com/store/my-store` means `my-store.myshopify.com`), or under **Settings → Domains**.

## Step 6: Put the credentials into Vercel

1. Open **https://vercel.com** → team **Amorvet** → project **order_tracking** → **Settings** → **Environment Variables**.
2. Add these, ticking **Production** and **Preview**, and marking each as **Sensitive**:

   | Name | Value |
   |---|---|
   | `SHOPIFY_STORE_DOMAIN` | `my-store.myshopify.com` (yours) |
   | `SHOPIFY_CLIENT_ID` | the Client ID |
   | `SHOPIFY_CLIENT_SECRET` | the Client secret |

3. Go to **Deployments**, open the latest production deployment, click **⋯** → **Redeploy**. The app only sees new variables after a redeploy.
4. (For local testing only) put the same three lines in `.env.local` on the development computer.

## Step 7: Switch it on in the app

1. In the app, go to **Settings → Integrations → Shopify**.
2. Click **Test connection**. You should see *Connected to <your store>*. If it lists missing scopes, go back to Step 2, add them, release, and approve them in the store (Step 4.2).
3. Click **Register webhooks**. This tells Shopify to send new, updated and cancelled orders to the app straight away. (Do this on the live site, not on `localhost`.)
4. Under **First import**, choose **7**, **30** or **90 days** and click **Start first import**. Big stores keep importing in the background every 15 minutes; you can watch progress in the log on the same page.
5. Open **Shopify Orders**. Unshipped orders have a **Ship this order** button.

From now on, orders arrive by webhook in seconds, and a backup sync every 15 minutes catches anything a webhook missed. Every sync and webhook, successful or not, is listed in the log on the Shopify settings page.

---

## How shipping an order works

1. **Shopify Orders** → **Ship this order** opens **Send a Parcel** with the customer, address, PIN code, COD or prepaid, COD amount, order value, products and total weight filled in. The weight is the sum of the product weights set in Shopify. Change anything you need.
2. Choose a box (Small / Medium / Large, managed in **Settings → Boxes**) or type the size. The app uses the higher of the actual and the volumetric weight (L × B × H ÷ 5000).
3. **Compare rates** asks Delhivery, Ekart and Shipway (and the couriers Shipway offers) at the same time. Results are kept for 10 minutes; **Refresh rates** asks again.
4. **Choose** → confirm → the parcel is booked with that courier (a real booking). The AWB is saved, linked to the Shopify order, and sent to Shopify as a fulfilment with the courier's name and a tracking link. Shopify then sends the customer its usual shipping email.

Orders that Shipway already imported (same order number) are linked automatically and show as **Shipped**.

## Troubleshooting

| You see | What to do |
|---|---|
| *Missing environment variables* | Step 6, then redeploy. |
| *Shopify refused the access token request* | Client ID or secret is wrong, or the app isn't installed on this store (Step 4), or the store isn't in the app's organisation. |
| *missing these scopes* | Step 2 (new version + release) and approve in the store (Step 4.2). |
| Customer names and addresses are empty | Step 3 (protected customer data). Then click **Re-import**. |
| *Webhooks need a public https address* | Register webhooks from the live site, not `localhost`. |
| A webhook shows *Rejected: invalid HMAC* | The client secret in Vercel doesn't match the app's current secret (after rotating it, update Vercel and redeploy). |
| *Nothing left to fulfil in Shopify* | The order was already marked as shipped in Shopify. |
| Orders older than 60 days are missing | Request `read_all_orders` under the app's API access requests (Step 2); it can't be typed into the Scopes box. |

## Older admin-created app

If your store still has an app created under **Settings → Apps → Develop apps** (before Shopify stopped allowing new ones):

- Set `SHOPIFY_ADMIN_ACCESS_TOKEN` to its Admin API access token (`shpat_…`) instead of the client ID and secret.
- Set `SHOPIFY_WEBHOOK_SECRET` to that app's **API secret key** (its **API credentials** tab), so webhooks can be verified. The app registers its webhooks through the API, and Shopify signs those with the app's API secret key.
- The scopes and protected customer data steps above still apply (in that app's **Configuration**).
