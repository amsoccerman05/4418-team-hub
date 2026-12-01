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
