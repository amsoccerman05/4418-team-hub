# Saturday lunch rollout

The first rollout is for Saturday team meeting lunches. Leave all dates empty:
active Mentor accounts create, edit and open their own slots once the tool is
enabled. Do not seed competition meals or replace the current Families email
links before the new parent flow works end to end.

The mentor form starts with Saturday lunch, Mountain time and a closed signup.
The existing database Saturday validation and capacity locks are authoritative.
Record the expected portions and whether the meal is donated or preapproved for
reimbursement in the public guidance. Never put private handoff details,
student information or individual dietary needs in public guidance.

## Not ready to activate

- The first email still verifies the volunteer and carries their private
  edit/cancel link. A successful verification now queues separate receipts for
  the volunteer and up to two active lead mentors in the same transaction as
  signup confirmation. Mentor notices link to the signed-in meal view and
  never contain the volunteer's private link or email address in the body.
  The worker rechecks lead positions and verified addresses before sending.
  If more than two distinct verified leads are assigned, mentor notices are
  suppressed until the roster is corrected; the volunteer receipt still queues.
- Explicitly enable `MEALS_CONFIRMATIONS_ENABLED` only with the authenticated
  worker schedule operating. Budget up to four messages per verified claim
  (link, receipt, two lead alerts), plus reserved headroom for other senders.
  Confirmed signups remain confirmed if receipt delivery later fails.
- Follow the gated deployment in [MEALS-RUNTIME.md](MEALS-RUNTIME.md).
  Review and approve the additive schema and backup, Resend credential scope
  and capacity, recovery worker/key schedule, and production delivery test.
  No migration, secret changes or live mail were performed in this branch.
- Review the updated privacy notice before enabling the public link. Agree an
  owner and deletion/anonymization process for adult contacts and history; this
  draft does not automatically purge those records. Queued encrypted payloads
  are cleared at terminal delivery or expiry. No student or dietary data.
- Only after a controlled round trip and signed-out checks should the
  Families page point to the live signup. Keep the current volunteer links
  operational until then.

## Sending-only credential pilot (not an automatic fallback)

The production credential can send but cannot read Resend account usage.
Keep its permissions unchanged. For a short supervised pilot only, review
`supabase/drafts/saturday-meals-private-allocation.sql`. It stages a private
operator-entered allocation, initially off, with no account data or limits
preloaded. Meet all of these conditions before using it:

- Recheck the matching team's usage dashboard immediately before the test.
  Confirm both hard limits and that paid overages are off. Record actual daily
  and monthly usage, both reset times, the observation time, and a short expiry
  within two hours and before either reset. Do not reuse a previous observation.
- Set the backend and the private budget to `private-allocation` explicitly.
  The existing least-privilege sending key is reused. A missing API response
  never activates this mode. The browser can't read or change its snapshot.
- Reserve at least 25 daily and 100 monthly messages for other uses, set a
  conservative shared backlog allowance, and approve at most 12 meal provider
  attempts per day. The reduced pilot cap covers retries too; it is not a
  permanent public operating plan. If the other senders are unusually busy,
  leave mail off. The account's hard cap is a final guard, not a reservation.
- Keep the Families link unchanged and public signup disabled during controlled
  inbox validation. Identify the intended test recipients and what they will
  receive before any additional real send. Agree on contact retention and a
  sustainable quota plan before opening it to families.

## Intended Team Hub production launch
- The real signup lives at `https://team.frc4418.org/meals.html` with no parent login. Only active mentors can use the manager route. No dates are seeded.
- Use the current provider key unchanged in explicitly selected `reserved-sending` mode only with verified hard limits and overages off. It does not pretend to know provider usage. It caps meal attempts to 16/day and 128/month, reserves space for four-message signups, and pauses whenever the team notification queue plus observed attempts nears its guardrails. Out-of-band senders can still exhaust the provider; stop or recheck if they grow materially. Production qualification expires within 90 days; review usage and the account settings before renewing. No payments are enabled.
- Remove individual signup data 30 days after both meal service and final activity, provided no live link or encrypted message still needs the data. Keep meal dates and slots. Schedule the bounded purge only after its safeguards pass.
- Verify the protected retry job, no pilot data or configuration, signed-out private links and Mentor-only privileges, then deploy the Families page link. Keep the existing contact and competition meal links.
