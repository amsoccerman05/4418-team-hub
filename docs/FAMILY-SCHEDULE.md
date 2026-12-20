# Family schedule
The no-login Families page at `/families/` has no access to Team Hub accounts, records, or the internal calendar. Only put parent-ready dates and public locations here. Do not add meeting links, student details, contact lists, or private itinerary information.

Update `public/families/dates.mjs`, advance the checked date, and run `node scripts/write-family-calendar.mjs` to regenerate the calendar feed. Keep IDs stable if an event moves. When a published date is cancelled, remove it from the public calendar and communicate the cancellation through the usual team channels; downloads are snapshots and calendar apps may cache subscriptions. Do not publish a recurring series from a general schedule until exact sessions and exceptions are confirmed. Regional dates are all-day with exclusive DTEND, and meeting times specify Mountain offsets.

Locally: `node --test tests/family-schedule.test.mjs`. After deployment open `/families/` without an account and download the calendar. Use the same feed URL for Apple Calendar and Google Calendar subscriptions. Public dates are manually curated, not synced to the internal calendar.

## Editing the page copy

Active Mentors can open **Families page** from the signed-in Team Hub menu,
edit the seven text fields, preview, and publish. Draft text is local to the
open editor; only publishing changes the public page. If two mentors edit at
once, the second is prompted to reload instead of overwriting the first.
The links, next-event cards and .ics feed are not changed by copy edits.
Meeting summaries should still agree with the dates maintained above.

The public page reads just the current text and its revision, without cookies
or login. It retains its built-in wording if the database is unavailable.
Never use public text for personal information or internal links. The
private database retains only the latest edit and its editor/time; the
editor identity is not exposed publicly.
