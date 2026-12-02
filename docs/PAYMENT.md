# Real PayNow payments (HitPay)

Without keys the pay page keeps its practice buttons (no money). With the three HitPay settings the guest pays with **PayNow** on HitPay's page.

## Settings
| Name | Value |
|---|---|
| `HITPAY_API_KEY` | HitPay dashboard > Developers > API Keys |
| `HITPAY_SALT` | same page (used to check that a message really came from HitPay) |
| `HITPAY_BASE_URL` | testing: `https://api.sandbox.hit-pay.com/v1`  (live: `https://api.hit-pay.com/v1`) |
| `PUBLIC_URL` | `https://purrsonameow.onrender.com` (optional; the server works it out if missing) |

Put them in `.env` on your computer and in Render > your service > Environment. Never commit `.env`.

## How it works
1. Guest presses **Pay**. The page calls `POST /api/pay/start`; the server checks the booking is theirs and still unpaid, asks HitPay for a PayNow payment and sends back HitPay's page.
2. The guest scans the QR on HitPay's page. HitPay calls `POST /api/pay/webhook`. The server checks the signature with the salt, checks the amount, and only then marks the booking **Paid** and sends the receipt email.
3. HitPay sends the guest back to `pay.html?code=...&back=1`. The page waits for "paid" (`GET /api/pay/status`). If the webhook was missed (Render asleep) the server asks HitPay itself.
4. A late-cancellation fee is paid the same way.

Only HitPay's signed message can mark a booking paid. While HitPay is switched on, the practice buttons (`payReservation`, `payCancellationFee`) are refused by the server.

## Set up the webhook in HitPay
HitPay sends the webhook address with every payment, so you normally need nothing more. If you want a backup: Developers > Webhook Endpoints > add `https://purrsonameow.onrender.com/api/pay/webhook`.

## Testing in the sandbox
Use the sandbox dashboard (`dashboard.sandbox.hit-pay.com`). On HitPay's sandbox payment page choose PayNow and use their test/simulate option. No real money moves.

## Not done yet
- **Refunds are manual.** The site works out the refund amount; send the money back from the HitPay dashboard (Transactions).
- A payment that arrives for a booking that was already cancelled or the wrong amount is not accepted. The server log says `needs a manual refund`.
- Going live needs a verified HitPay business account and the live keys.

## Food, drink and cat-treat orders (v17)

- An order is created **unpaid**. The cat handler can only press "Mark served" once it is paid; until then the staff pages say "Waiting for payment".
- After "Place order" the guest is offered **Pay now** (or **Pay later** from My orders on the Sessions page). The pay page is `pay.html?order=OR-1001`.
- With HitPay on, it uses the same flow as a booking with reference `OR-1001:order`. With HitPay off, the practice Card/PayNow buttons work.
- An order that is still unpaid after **30 minutes** is cancelled by itself (`ORDER_PAY_MINUTES` in `public/bookings.js`). Cancelling a booking cancels its open orders too.
- A **paid** order that gets cancelled is marked `refund` = its total. Refunds are still done by hand in the HitPay dashboard.

## Rescheduling (v17)

- A guest can move a confirmed booking from Sessions -> "Can't make it? Change time" (`reschedule.html?code=...`).
- Rules (top of the rescheduling section in `public/bookings.js`): at least **24 hours** before it starts (`RESCHEDULE_HOURS`), at most **2** times (`RESCHEDULE_MAX`), same session, hours, guests and cats, same price. A day with a higher hourly rate is refused.
- If the old room is not free, another room of the same session is tried. The handler is kept if free, otherwise a new one is chosen. The pay-by deadline is recalculated.
- A booking that is already paid stays paid. The old time is kept in `rescheduledFrom`, and the guest gets an email.
