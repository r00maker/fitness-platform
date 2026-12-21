# The studio app

`apps/studio`: what a studio's team uses (owners, admins, Front of House and instructors), at **app.skedoo.io**. It runs on the real API. The clickable preview (`preview/studio-calendar-preview.html`) is its design: each screen built here follows the preview's, and the preview stays the reference for screens not built yet.

Built like the client web app (`apps/web`): Vite, React 18, TypeScript and React Router, with no state library. Each page loads what it shows from the API, and the API decides what each role may see and do.

## What's built (stage 1)

| Address | What |
|---|---|
| (any, signed out) | **Sign in:** email, then the 6-digit code (Supabase in production; locally the code is 000000). |
| (signed in, no studio chosen) | **Which studio**, for people on more than one team. Someone who's only a client is told to use the studio's app; someone on no team is told to ask their owner for an invitation, or to book a walkthrough if they're new to Skedoo. |
| `/` | **Home** (instructors: **My day**). Today (people booked, how full, up next), today's classes with what needs doing, needs attention, the week ahead, and how it's going. On phones, what needs attention comes straight after Today. |
| `/schedule` | **Schedule** (instructors: **My schedule**, their own classes only). Day, week and month, location and instructor filters, Show cancelled, and the class-type key (tap a type to show only it). It looks like the preview: the week (on computers) and the day are hour by hour, each class placed at its time and as tall as it is long, side by side when they overlap, with the red line for now. A class's full name always shows (names wrap; a short block drops its second line, then grows over the grid). Week blocks show the time, name, who teaches and how full; day blocks add the room and a fill bar. Warnings (double-booked, no instructor) show as a small mark. The month grid shows each class's time and teacher. Phones get the week as a list and the month as a grid of days with dots and the chosen day's classes. The view, date, filters and types are in the address. The schedule uses the whole width of the screen, ultrawide included; Home and a class's page stop at 1680px, centred, so lists stay easy to read. |
| `/classes/:id` | **A class:** when and where, who teaches, booked, waiting, checked in; who's coming with their flags (first class, no waiver, health notes, pinned tags); **check-in** (Check in, No-show, tap again to undo; everyone not marked; everyone not here as no-show); the waitlist; cancellations. |

On every page:
- **The menu:** on the left on computers, behind ☰ on phones. It holds the pages above, **Help centre** (a signed 12-hour link from `GET /help/link`, in a new tab), the studio switcher (for people on more than one team), and Sign out.
- **The trial bar,** while the studio is on a free trial: days left and what the trial doesn't include.

**Anything unusual is asked first.** When the API asks before doing something unusual (`needs_confirmation`, such as checking everyone in before the class has started), the app shows the API's own words with **Yes, go ahead** and **No**. Yes sends the action again with that question answered (`components/Confirm.tsx`).

## Next (stage 2 and on)

The menu says more pages are on the way. In order:
1. Adding and changing classes: the class form, repeats and templates.
2. Booking a client in, moving and cancelling bookings.
3. Clients.
4. Cover requests.
5. Packages and Sales.
6. Setup.
7. The rest of the preview's pages.

## Settings

The app reads these when it's built:

| Setting | Value |
|---|---|
| `VITE_API_URL` | `https://api.skedoo.io` |
| `VITE_AUTH` | `supabase` |
| `VITE_SUPABASE_URL` | `https://lezcugmdxretpofadjio.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | The project's publishable key (`sb_publishable_…`), which is public by design. Never the secret or service-role key. |

They're set on `studio-app` in `render.yaml`. The API's `CORS_ORIGINS` includes `https://app.skedoo.io`, and the site's `SITE_STUDIO_APP_URL` points the trial's last step at it.

## Running it locally

```bash
pnpm --filter @studio/studio dev
```

It expects the API on `http://localhost:3000`, and dev sign-in when `VITE_AUTH` isn't `supabase`.

## Checks

```bash
pnpm --filter @studio/studio e2e
```

`e2e/run.mjs` runs the real API, seeded on a throwaway `_e2e` database, and the app, in a real browser on desktop and iPhone 13. 54 checks:
- **The owner:**
  - Home, with up next and the week ahead;
  - the week filling the screen at 1280, 1920, 2560 and 3440px wide (Home centred at a reading width);
  - the week hour by hour in equal columns, classes placed at their time, full names, the class-type key filtering and clearing; or as a list on phones;
  - the month in whole weeks with time and teacher, or as the phone grid;
  - the day view, hour by hour, with how full each class is;
  - a class starting in 30 minutes: check in, undo, then everyone at once, asked first because it hasn't started;
  - Help centre opening, signed in.
- **The instructor:** My day and My schedule, with no instructor filter.
- **A client's account:** pointed to the studio's app.
- **A new trial studio:** the trial bar.

Every page is checked for no sideways scrolling and no page errors. Screenshots go to `e2e/shots/`, which git ignores.
