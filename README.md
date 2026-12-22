# Jhona AI - subscription website starter

A blue-themed AI chat website using the approved blue portrait, account registration/login, **5 free successful AI responses per account**, and a **£2/month Stripe subscription** after the credits run out. Includes a customer billing portal, saved chat history and server-side credit enforcement.

## Setup

1. Install Node.js 20+ and run `npm install` in this folder.
2. Copy `.env.example` to `.env` and replace `JWT_SECRET` with a long random secret.
3. Set `OPENAI_API_KEY` to your own API key. The model is configurable via `OPENAI_MODEL`.
4. In Stripe, create a recurring GBP product priced at **£2 per month**. Set `STRIPE_SECRET_KEY` and `STRIPE_PRICE_ID` in `.env`.
5. Configure Stripe webhook URL `https://YOUR_DOMAIN/api/webhook` and subscribe to `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`. Set `STRIPE_WEBHOOK_SECRET`.
6. Set `BASE_URL` to your public HTTPS website address and run `npm start`.
7. Test registration, five chats, payment in Stripe test mode, successful subscription activation, failed payments, and cancellation before going live.

Local site: http://localhost:3000

## Important before public launch

This is a deployable **starter implementation**, not a hosted or fully audited production service. You must supply your own API keys, Stripe account, HTTPS hosting, and domain. AI messages cannot be answered until the API key is configured; subscriptions cannot be charged until Stripe is configured. Do not put secret keys in the browser. Set up privacy policy, terms, cookie and data-retention policies, tax/accounting treatment, abuse controls, email verification, password reset, backup and monitoring, and review unlimited usage pricing. The £2 plan currently allows ongoing chat for subscribers, subject to API costs; add a server-side paid-usage cap before public launch to avoid unexpected bills. Use a managed persistent database for multi-instance hosting. Stripe webhook event ordering and duplicate delivery should be handled with an event log and reconciliation before production. Do not assume the UI indicates payment until Stripe confirms the subscription.

## Credit rules

- A newly registered user receives 5 credits.
- Each successful response uses 1 free credit. A failed AI request restores the credit.
- Once credits reach zero, the API blocks free chat and offers £2/month Checkout.
- Active subscribers may continue chatting. Subscription status is updated from verified Stripe webhooks.

Visual in this file was generated with Microsoft Copilot.
