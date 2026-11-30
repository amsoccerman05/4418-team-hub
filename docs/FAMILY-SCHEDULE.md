# Family schedule
The no-login Families page at `/families/` has no access to Team Hub accounts, records, or the internal calendar. Only put parent-ready dates and public locations here. Do not add meeting links, student details, contact lists, or private itinerary information.

Update `public/families/dates.mjs`, advance the checked date, and run `node scripts/write-family-calendar.mjs` to regenerate the calendar feed. Keep IDs stable if an event moves. When a published date is cancelled, remove it from the public calendar and communicate the cancellation through the usual team channels; downloads are snapshots and calendar apps may cache subscriptions. Do not publish a recurring series from a general schedule until exact sessions and exceptions are confirmed. Regional dates are all-day with exclusive DTEND, and meeting times specify Mountain offsets.

Locally: `node --test tests/family-schedule.test.mjs`. After deployment open `/families/` without an account and download the calendar. Use the same feed URL for Apple Calendar and Google Calendar subscriptions. Public dates are manually curated, not synced to the internal calendar.
