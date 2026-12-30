# Billing fixture provenance

These are synthetic, minimized test-mode payloads matching the official Razorpay webhook schemas. They contain no customer data and are **not recordings of merchant-account transactions**. No account keys were available during this phase. Prompt 04 must capture sanitized real test-mode events and replay them before pilot acceptance.

- [Razorpay Payment Links webhooks](https://razorpay.com/docs/webhooks/payment-links/)
- [Razorpay refund webhooks](https://razorpay.com/docs/webhooks/refunds/)

Tests replace identifiers, timestamps and amounts, then sign the exact resulting bytes with emulator-only secrets. Fixtures omit optional customer/card fields deliberately; production does not persist webhook bodies.
