# TABLEFLOW local implementation

This is a local source overlay for Tableflowau through migration 0014. The source archive contains the application, migrations, npm lockfile and tests. The changes-only archive can be compared against a fresh checkout. Keep the original Lovable project configuration, favicon, environment and version-control metadata. No production data or secrets were copied.

## Before publishing

1. Review the changes on a staging branch. Run `npm ci`, `npm test`, `npx tsc --noEmit`, `npm run build` and `node scripts/check-db.mjs`. The database script creates an isolated PGlite database, simulates auth functions and executes SQL from 0000 onward. It never connects to Supabase.
2. Back up Supabase. Check for duplicate non-null restaurant Stripe account IDs before the unique constraint. Review any existing IDs for ownership. Migration 0000 already created the column. Confirm that restaurant settings contain the intended IANA timezone. The fallback is Australia/Adelaide.
3. Pause new checkout creation and let old Stripe sessions settle or expire. Reconcile pending payments before cutover. The new webhook requires a matching checkout_attempts record. Legacy sessions have none. The ledger starts at cutover and does not reconstruct historical receipts.
4. Use the project's managed Drizzle workflow to review and apply 0015–0018 in order on staging. Keep existing migrations unchanged. Regenerate Supabase types through the project workflow. Local commerce calls use an adapter until the generated types include the new schema. Coordinate the app and database release because 0018 revokes the previous FOH closure RPC. Do not deploy old clients against the new payment flow.
5. Confirm booking, tracking without a pre-order, deposits at both percentages, manual and automatic KDS firing, 2 km proximity, QR and counter payment on staging. Check expired, replayed and delayed Stripe events, a second restaurant, incomplete onboarding and webhook retries. Exercise promotions, cancellation after redemption, CSV mapping and notification delivery with test data. No live processor, accounting, email or SMS calls were tested locally.

## Environment and Stripe Dashboard

Keep all server values in Lovable Secrets. Only the two VITE values below are browser configuration.

| Setting | Value |
| --- | --- |
| APP_URL | Canonical HTTPS origin of the app for this environment |
| SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY | Existing server configuration |
| VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY | Existing browser configuration |
| STRIPE_SECRET_KEY | Platform secret for the selected Stripe mode |
| STRIPE_CLIENT_ID | Connect Standard OAuth client ID |
| STRIPE_WEBHOOK_SECRET | Platform endpoint signing secret |
| STRIPE_CONNECT_WEBHOOK_SECRET | Connected-account endpoint signing secret |
| STRIPE_PRICE_FOUNDING | Founding Partner recurring monthly AUD 99 price ID |
| STRIPE_PRICE_STARTER | Starter recurring monthly AUD 149 price ID |
| STRIPE_PRICE_GROWTH | Growth recurring monthly AUD 249 price ID |
| RESEND_API_KEY, RESEND_FROM | Resend key and verified sender for notifications and rewards |
| LOVABLE_CRON_SECRET | Bearer secret for the delivery worker |
| SMS_WEBHOOK_URL | Optional HTTPS SMS adapter accepting JSON with to and message |
| WEBHOOK_ORIGINS | Comma-separated trusted HTTPS origins for POS and SMS, without paths, spaces or trailing slashes |

Enable Standard OAuth and register `APP_URL/app/owner/billing` as the exact redirect URI. Existing accounts use OAuth. New AU Standard accounts use Stripe-hosted Account Links. If an account is disconnected, reconcile and relink with an administrator before accepting new charges. A stored account ID prevents platform fallback.

Create separate platform and connected-account event destinations pointing to `APP_URL/api/public/stripe-webhook`. Subscribe both to checkout.session.completed and checkout.session.async_payment_succeeded. Add customer.subscription.created, updated and deleted on the platform, and account.updated and account.application.deauthorized for Connect. Enable Customer Portal invoices, payment methods, cancellation and plan changes for all three prices. Use test-mode credentials first.

Schedule POST `APP_URL/api/public/deliver` every minute with Authorization Bearer LOVABLE_CRON_SECRET. The worker leases 25 entries per request, retries after five minutes and stops after ten attempts. Monitor unsent rows. Only approve dedicated integration origins. Receivers should deduplicate by Idempotency-Key. POS deliveries contain payment data. SMS deliveries include private guest tracking links. Use a trusted relay for provider credentials and signing. Do not put secrets in owner-entered URLs.

## Decisions and remaining release risks

- Trials start when an existing restaurant migrates or a new restaurant is created. Checkout near trial expiry allows a minimum of 48 hours plus one minute for Stripe. Billing displays status without disabling restaurant operations. Founding Partner eligibility is unrestricted.
- EFTPOS records an externally approved transaction. Verify terminal approval first. An open online checkout blocks counter payment for up to 31 minutes. Review late payments manually. Refunds and disputes are outside this ledger.
- Gross sales use completed visits by booking date and standalone paid orders by order date, before discounts and including tax and service. Cover spend excludes standalone orders. Receipt breakdown uses local payment dates. Turnover starts with newly recorded seating times. Accounting exports use browser-local dates and exclude waived amounts. Validate column mappings in each accounting product.
- A single offer applies to the largest eligible outstanding order on a reservation. Discounts reduce the final amount after tax and service. Validate tax treatment with the restaurant's accountant. Offer windows are same-day local times. Rewards debit immediately and need manual review if the guest cancels. Phone-only guests can accrue visits but redemption requires a booking email. CRM matches email first and uses normalised phone for phone-only contacts. Anonymous QR orders cannot be attributed to a person. Standalone QR sales count once per paid order.
- Table-number QR orders are linked to the seated visit at that table. Verify physical QR access controls before enabling public ordering. The QR images use the project's existing external QR service and contain public guest URLs.
- Changes are local. No Lovable project write, credit-consuming development request, remote migration, deployment or provider configuration was performed.
