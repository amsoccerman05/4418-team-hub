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

- The existing claim email verifies the volunteer address and holds the private
  edit/cancel link. It does not send a post-verification receipt, and does not
  notify lead mentors. Both still need durable delivery and tests before release.
- Notify active Mentor accounts holding the current lead coach positions only.
  Determine their addresses from verified account data, not request fields or
  hardcoded personal addresses. Recheck eligibility at send time. The mentor
  message should link to the signed-in meal view and omit private volunteer
  management links. Claim confirmation, duplicate handling and email delivery
  should be tracked separately.
- Follow the gated deployment in [MEALS-RUNTIME.md](MEALS-RUNTIME.md).
  Review and approve the additive schema and backup, Resend credential scope
  and capacity, recovery worker/key schedule, and production delivery test.
  No migration, secret changes or live mail were performed in this branch.
- Update the privacy notice before opening signups: adults' names, email
  addresses, contribution history and delivery data are not public, are
  accessible only to authorized mentors where needed, and must have an
  approved retention plan.
- Only after a controlled round trip and signed-out checks should the
  Families page point to the live signup. Keep the current volunteer links
  operational until then.
