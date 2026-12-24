---
id: sales
title: Sales, invoices and receipts
category: Money
summary: Every sale gets an invoice and a receipt. Find, email, print and mark them as paid.
keywords: sales, invoice, receipt, transactions, payment, paid, cash, paynow, bank transfer, print receipt, email receipt, gst, uen, invoice design
---
Every sale (packages, membership renewals, gift cards, shop orders and fees) gets an invoice, and a receipt once it's paid. Owners and admins find them under **Clients & sales, Sales**.

![Sales: what's been taken in, refunded and still to collect.](img/sales.webp "Open a sale to see its invoice or receipt.")

**Transactions** shows what's been taken in, refunded and still to collect for the period you pick (whatever status you're looking at). Search by client or invoice number, choose what was sold (packages, renewals, gift cards, shop, fees) and the period, and filter by **Not paid yet**, **Paid**, **Refunded** or **Cancelled**.

**Open a sale to:**

- view its invoice or receipt as the client gets it, and print it or save it as a PDF;
- **Email receipt**;
- **Mark as paid**, choosing how: card, cash, a QR payment such as PayNow, or bank transfer;
- **Refund** it (see [Refunds and fees](#refunds-fees)).

**Invoice design:** your business name, address, registration number (e.g. UEN), logo, colour, numbering, GST, how to pay, a note at the bottom, and whether receipts are emailed automatically. The preview updates as you type. Invoices already issued keep the details they were issued with.

Clients see and print their own receipts in the app, under **My packages, Receipts and invoices**.

---
id: refunds-fees
title: Refunds and fees
category: Money
summary: Give a class back, refund money, and collect or waive late-cancellation and no-show fees.
keywords: refund, money back, give class back, late fee, no-show fee, waive fee, collect fee, credit, studio credit, cancellation fee
---
Refunds are done by owners and admins only.

**Give a class back:** use **Refund** on the booking in the class list, after the class. If they paid with a class pack, the class goes back on it. If they paid at the studio or have an unlimited membership, they get a free class credit instead: one free class, valid for 3 months, shown on their account like a 1-class pack. Cancelling a booking or a class works the same way: the client gets the class back, or nothing. Money is never refunded from a class: refund the sale instead (below), or in Stripe.

**Refund money** (a package, gift card, shop order or fee):

1. Go to **Clients & sales, Sales** and open the sale.
2. Choose **Refund**.
3. Choose the amount (it starts at what's left to refund), the reason, and whether it goes back the way they paid or as studio credit (valid for a year, used automatically at checkout).
4. Optionally undo what was bought at the same time: end the package, cancel the gift card (if none of it has been spent) or put shop items back in stock.

Card refunds made through Skedoo go back through Stripe straight away. PayNow refunds can take a few days.

## Fees

Late-cancellation and no-show fees (and package extension and early cancellation fees) are listed under **Clients & sales, Fees**, with the class each one is for. **Mark paid** records how they paid and puts a receipt on the sale; **Waive** removes the fee, with a reason kept on their history. Switch between **To collect**, **Paid**, **Waived** and **All**.

- **A late-cancellation fee** is added when someone cancels inside the late-cancellation window. It's final straight away.
- **A no-show fee** is added when someone is marked as a no-show. It follows attendance until attendance locks at midnight at the end of the class's day. If attendance is corrected before then, the fee is removed. Until then the Fees page shows it as **Final after midnight**.

---
id: online-payments
title: Taking payments online
category: Money
summary: Connect Stripe so clients can pay by card, Apple Pay, Google Pay, PayNow and GrabPay.
keywords: stripe, online payment, card, credit card, apple pay, google pay, paynow, grabpay, connect stripe, payout, surcharge, card fee, dispute, chargeback
---
Clients can pay online once you connect Stripe under **Setup, Payments**. Money goes straight to your own Stripe account: you're the seller, Stripe's fees come out of each payment, and you can see everything in your Stripe dashboard too.

![Setup, Payments: connect Stripe, then choose how clients can pay.](img/payments.webp)

**Connecting** (owners only, as the account is in your business's name):

1. Choose **Connect Stripe**.
2. Stripe asks for your business details (registered name, UEN, address), your own details and the bank account for payouts.
3. Stripe checks them, usually within minutes. We'll tell you when you can take payments.

**Choices:**

- Switch online payments on or off, and choose whether clients can still pay at the studio.
- **Pass the card fee on:** optionally add Stripe's fee for cards and GrabPay as its own line. It's never added for PayNow, whose rules don't allow it.
- Which payment methods clients see is set in your Stripe dashboard (Settings, Payment methods).

**Memberships** are paid by card when bought, and Stripe keeps the card for renewals (you never see the full number). Clients replace it under **Payment method**.

**Disputes:** if a client asks their bank to reverse a payment, we'll tell you. Answer it in your Stripe dashboard before the deadline, with what shows they booked or came.

---
id: failed-renewals
title: When a membership payment fails
category: Money
summary: What happens when a renewal doesn't go through, and how the client fixes it.
keywords: failed payment, declined, card declined, renewal failed, membership on hold, expired card, retry, update card, overdue
---
When a membership's renewal payment doesn't go through, the membership is **on hold**: the client can't book with it until it's paid.

1. The client is asked to update their card, and can pay straight away in the app.
2. The card is tried again 3 days and 7 days later.
3. Owners and admins can also take the payment at the desk.

**If it still isn't paid after 7 days,** the membership ends. Upcoming bookings made with it are cancelled, and any early termination fee applies (if it's within the minimum term). To carry on, the client buys a new membership.

---
id: shop
title: The shop and pickups
category: Money
summary: Sell merch and gift cards in the app; clients collect at the front desk.
keywords: shop, merch, merchandise, grip socks, products, store, gift card, gift card design, pickup, pickups, collect, hand over, front desk, stock, sizes, reward
---
Owners and admins add items under **Clients & sales, Shop**: name, price, an optional description, category and photo, and either sizes or colours (each with how many you have) or a single stock count. Leave a number empty to not track stock. **Take off sale** hides an item for now; **Remove** takes it out of the shop (past orders keep their details).

- **Clients see Shop** in their app once something's on sale (or gift cards are on). It disappears when the shop is empty.
- **They order in the app and collect at the front desk,** paying online when they order (if you take payments online), when they collect, or with studio credit. An order holds the stock straight away.
- **Pickups** (under **Day to day**, for owners, admins and Front of House) lists shop orders and loyalty rewards to hand over. **Take payment** asks how they're paying first if it isn't paid yet; **Hand over** marks it collected. A reward can be cancelled, which gives the client their points back. **Handed over** shows what's been collected.

**Gift cards** (the **Gift cards** tab in Shop): switch them on or off, set the amounts (and whether clients can choose their own, within a range), how long a card lasts once given, and how long a card bought to give later can wait. Add at least one design (a name and a picture) before switching gift cards on; **Hide** takes a design out of the app. Every card sold is listed with its code, who bought it, who it's for and its status.
