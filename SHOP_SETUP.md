# RBXCONDOS Shop setup

The static Shop page is `/shop/`. The PayPal order and capture endpoints are added to the existing Cloudflare Worker in `cloudflare-worker.js`.

## Required Cloudflare configuration

1. Deploy the updated `cloudflare-worker.js` to the existing Worker currently used by the Requestor.
2. Keep the existing `RATE_LIMITER` binding used by the Requestor.
3. Create a Workers KV namespace, for example `RBXCONDOS_SHOP_ORDERS`, and bind it to the Worker with the variable name `SHOP_ORDERS`.
4. Add these Worker variables/secrets:
   - `PAYPAL_MODE` = `sandbox` while testing; use `live` only after the adult account owner has completed testing.
   - `PAYPAL_CLIENT_ID` = PayPal REST app Client ID.
   - `PAYPAL_CLIENT_SECRET` = PayPal REST app Secret (secret; never put it in website code or GitHub).
   - `SWORD_FIGHT_KEY` = the key delivered after a confirmed purchase (secret; never put it in website code or GitHub).
5. The public Client ID is returned only by `GET /shop/config` so the PayPal JavaScript SDK can load. The Secret and delivery key remain server-side.
6. Test the complete purchase using PayPal Sandbox buyer and merchant accounts before enabling live mode.

## Checkout flow

- `POST /shop/create-order` searches for a public experience created by a member of Roblox group `34356929` with exactly 50 maximum players per server.
- The selected experience is saved in KV before the PayPal order is created. If no eligible game is found, the buyer is not charged.
- The server creates a fixed `$2.00 USD` PayPal order.
- After approval, `POST /shop/capture-order` checks the PayPal order, product identifier, currency, amount, and completed capture before returning the game URL and key.
- Pending order records expire after 24 hours.

## Important

- Do not accept real payments until the PayPal Sandbox flow has been tested and the merchant account is ready.
- PayPal merchant accounts and payment processing must be managed by an adult account holder. The site's owner should have a parent or legal guardian handle any live merchant setup.
- A KV binding is required; without it, the Worker intentionally disables checkout.
- The website is static, but payment creation and verification happen in the Cloudflare Worker. Do not put PayPal Client Secret or the delivery key in browser JavaScript.
