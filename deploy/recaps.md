# Weekly race recaps

The on-site recap at https://pitwalls.live/recap works without an email provider. Players can opt in separately using their verified Google address, or opt out at any time. An address change cancels the subscription. The authenticated operator endpoint `GET /api/admin/analytics?summary=recap` returns the subscriber count and whether sending is configured. It never returns addresses.

## Delivery

Email is off by default. Leave it off until the operator has approved recurring delivery and a sender. No imported mailing list, analytics preference or Google login enables delivery.

Configure the following on the primary race server only, using its service environment. Never put secrets in Git, website assets or the Discord worker.

| Setting | Purpose |
| --- | --- |
| PITWALL_SMTP_HOST | SMTP server supporting implicit TLS on port 465 |
| PITWALL_SMTP_USER | SMTP login |
| PITWALL_SMTP_PASSWORD | SMTP credential |
| PITWALL_SMTP_FROM | Verified sender address |
| PITWALL_RECAP_SEND | Set to 1 to enable after configuring a sender |

Disable provider click/open tracking. Test with one controlled subscriber in staging before enabling in production. Restart the primary race service after changing settings. To pause, remove PITWALL_RECAP_SEND and restart. This keeps saved choices intact.

Each Monday from 16:00 UTC the server checks for eligible subscriptions every ten minutes. It uses real result timestamps from the active season in all three divisions. Teams without a start in the past seven days are skipped. The server records each attempt before handing the message to SMTP, so a process restart or an ambiguous delivery failure will not trigger duplicates. Failed attempts are logged by exception class and wait at least seven days. Check provider delivery records for bounces. The flag reflects configuration, not mailbox delivery.

The email link puts the unsubscribe token in a fragment. Opening the link does not change the subscription. Confirming sends the token in a POST body without requiring login. A fresh subscription issues a new token.

## Tests

Run `python3.11 -m pytest tests/unit/test_race_recap.py tests/api/test_google_verify.py` with a clean service environment. For the browser checks, serve static/ locally on 127.0.0.1 port 8189 and run `node tests/recap.cjs` with Playwright available. The tests use fake accounts and a simulated SMTP client.
