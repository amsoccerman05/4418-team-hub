# Attendance: shift declarations

Students use **Attendance → Shift schedule** to choose full-time or part-time, enter a first week (Monday, Mountain Time), and give start and end times for the days they plan to attend. Unchecked days are off. The form calculates planned weekly hours but does not assume either tier's required hours. A student can withdraw a pending submission and use it as the starting point for a revision. A new proposal never replaces an approved schedule until reviewed and effective.

Attendance managers can review other students' declarations and approve or request changes using set reasons. Student leaders who already act as attendance managers can still submit their own declarations, but cannot review their own. Students can see only their own declarations unless they already have a team attendance manager role. No personal reasons, notes, contacts, or address information are collected. There are no exports, emails, roster changes, attendance edits, or notice changes. A declaration is an agreement record, not evidence that someone attended.

## Release order
1. Run the synthetic desktop/phone checks and database policy suite. Verify the current Team Hub repo and production project before any production change.
2. Apply only `20261209214111_attendance_shift_declarations.sql` to the shared Supabase project, using the normal reviewed migration process. It adds a single empty, RLS-protected table and private validation/stamping functions; it does not rewrite any existing roles, policies, or student data.
3. Verify RLS, the narrow column grants, anonymous denial, and no production seed data. Deploy the frontend only once the migration is in place. Verify the deployment with public static assets and GitHub Pages metadata only. Use synthetic accounts and records exclusively in disposable environments; do not open the authenticated production app or query student records.
4. If frontend rollout is rolled back, keep the table and saved declarations. Do not drop it once students have submitted schedules. Plan retention with the school before deleting anything.

Local tests: `npx playwright test tests/attendance-shift-declarations-db.spec.ts tests/attendance-shift-schedule-ui.spec.ts`. The DB tests use disposable local Postgres (PGlite); browser fixtures use no production data.
