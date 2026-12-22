# The studio app

`apps/studio`: what a studio's team uses (owners, admins, Front of House and instructors), at **app.skedoo.io**. It runs on the real API. The clickable preview (`preview/studio-calendar-preview.html`) is its design: each screen built here follows the preview's, and the preview stays the reference for screens not built yet.

Built like the client web app (`apps/web`): Vite, React 18, TypeScript and React Router, with no state library. Each page loads what it shows from the API, and the API decides what each role may see and do.

## What's built (stages 1 to 5a)

| Address | What |
|---|---|
| (any, signed out) | **Sign in:** email, then the 6-digit code (Supabase in production; locally the code is 000000). |
| (signed in, no studio chosen) | **Which studio**, for people on more than one team. Someone who's only a client is told to use the studio's app; someone on no team is told to ask their owner for an invitation, or to book a walkthrough if they're new to Skedoo. |
| `/` | **Home** (instructors: **My day**). Today (people booked, how full, up next), today's classes with what needs doing, needs attention, the week ahead, and how it's going. On phones, what needs attention comes straight after Today. |
| `/schedule` | **Schedule** (instructors: **My schedule**, their own classes only). Day, week and month, location and instructor filters, Show cancelled, and the class-type key (tap a type to show only it). It looks like the preview: the week (on computers) and the day are hour by hour, each class placed at its time and as tall as it is long, side by side when they overlap, with the red line for now. A class's full name always shows (names wrap; a short block drops its second line, then grows over the grid). Week blocks show the time, name, who teaches and how full; day blocks add the room and a fill bar. Warnings (double-booked, no instructor) show as a small mark. The month grid shows each class's time and teacher. Phones get the week as a list and the month as a grid of days with dots and the chosen day's classes. The view, date, filters and types are in the address. The schedule uses the whole width of the screen, ultrawide included; Home and a class's page stop at 1680px, centred, so lists stay easy to read. |
| `/cover` | **Cover requests** (owners, admins and instructors; not Front of House). Owners and admins: **Needs attention** (every class needing cover: who asked and why, who was asked and each reply, with **Approve** for each instructor who offered, **Assign someone**, **Cancel request** and **Open class**) and **Covered** (filled requests for classes still to come). The heading says how the studio gives cover (first to accept, or approved by an owner or admin). Instructors: **Asked of you** (**I can cover** / **I can't**, then what they said) and **Your requests** (with **Cancel request**). `GET /substitute-requests` (with `?status=filled&upcoming=true` for Covered) now includes the class's time and colour, names, who was asked with their replies, and the viewer's own reply. |
| `/packages` | **Packages** (owners and admins; the API's `managePackages`), as in the preview. **Extension requests** (who, how many days, why, valid until, with the attachment opened in a new tab; **Approve…** with days, fee and a note, or **Decline…** with a reason) and **Orders to confirm** (pay-at-the-desk orders; **Mark paid…** with how they paid, or **Cancel order**) wait at the top. An "unused" notice lists package types no one's using that haven't sold for six months. **Current** / **Archived (n)**, then package types grouped by category, each card with its status (On sale, Not on sale, Archived), Recurring, price, description, terms (`terms` from the API, the same lines clients read), "N clients are using it · last sold …", an "Archive?" chip when unused, and **Edit**, **Copy**, **Archive** (or **Restore**) and **Delete** (type the name to confirm; Archive offered instead). **New package type** and **Categories** in the header; **Manage** on each category. |
| `/clients` | **Clients** (owners and admins only; the API's `viewClientDetails`). Everyone, as in the preview's table: name (and ClassPass), waiver (when the studio asks for one), health notes, the packages they can use with classes left, classes attended (or New), last class, nett spend and tags. Search by name, email or phone, filter by a tag, sort by name, classes, last class or spend (`GET /clients/overview`). On phones each client is a card with a Sort menu, showing only what's worth seeing (a done waiver or an empty column is left out). |
| `/clients/:id` | **A client:** attended, no-shows and late cancels; phone and email (tap to call or write); whether they show on class lists; waiver, health notes and tags; packages (usable first, past ones folded away); classes coming up and their history, each linking to the class; fees (`GET /clients/:id`, `GET /clients/:id/packages`). Owners and admins can **Mark done** (or **Undo**, with a reason) the waiver, **+ Add** a health note or mark one **Resolved**, edit **tags** (or make a new one), **Sell a package** paid at the desk (package, how they paid, a note; `POST /clients/:id/packages`), and **Waive** a pending fee with a reason. |
| `/classes/:id` | **A class:** when and where, who teaches, booked, waiting, checked in; who's coming with their flags (first class, no waiver, health notes, pinned tags); **check-in** (Check in, No-show, tap again to undo; everyone not marked; everyone not here as no-show); the waitlist; cancellations. Owners and admins also get **Edit**, **Duplicate to next week**, **Arrange cover** (or **Change cover** and **End cover** on a covered class) and **Cancel class**, and book clients in (below). An instructor gets **Ask for cover** on their own upcoming classes. Once cover is requested, the page says so and links to Cover requests (`coverRequest` on `GET /sessions/:id`). |

On every page:
- **The menu:** on the left on computers, behind ☰ on phones. It holds the pages above (Cover requests for owners, admins and instructors; Clients for owners and admins only; Packages under **Studio**, owners and admins), **Help centre** (a signed 12-hour link from `GET /help/link`, in a new tab), the studio switcher (for people on more than one team), and Sign out.
- **The trial bar,** while the studio is on a free trial: days left and what the trial doesn't include.

**Adding and changing classes (owners and admins; `components/ClassForm.tsx`).** The preview's class form, as a dialog on computers and a sheet from the bottom on phones. It opens from **+ New class** on Home and the Schedule, or by double-clicking an empty time on the week or day (that day, to the quarter hour).
- **New class:** start from a template (most details filled in) or none (choose the length); the class, date, start, instructor (or TBC), room (or anywhere at a location), spots, waitlist, ClassPass spots, and cancelling automatically if not enough people book. **Repeat** every week, 2 weeks or 4 weeks on chosen days, ending after a number of classes, on a date, or keeping going; the form says how many classes it will make and when. One class is `POST /sessions`; a repeat is `POST /series`, which skips days the studio is closed.
- **Edit** (from a class's page): the same fields, without the template and repeat. Moving the start keeps the length. A new instructor can be marked as covering. For a repeating class, choose this class only, this and later ones, or every upcoming one. Only what changed is sent (`PATCH /sessions/:id`); anyone booked is told by the API.
- **Duplicate to next week:** the same class seven days on (`POST /sessions/:id/duplicate`).
- **Cancel class:** what booked clients get back (their class, or nothing), a message for them, whether to tell them, and for a repeating class how many to cancel (`POST /sessions/:id/cancel`).
- The form checks the obvious first (spots, the room's limit, ClassPass and the auto-cancel minimum within the spots). Everything else, such as clashes, a possible duplicate or people already booked, is asked by the API in its own words.

**Booking clients (owners and admins; `components/Bookings.tsx`).** On a class's page, as in the preview. Instructors and Front of House don't see these (the API's `manageBookings`).
- **+ Add client** (until the class ends): search by name, email or phone (`GET /clients?q=`); people already booked or waiting aren't listed. Picking someone shows how it will be paid (`GET /sessions/:id/package-options`): **Pay with** their packages that cover the class, the one that runs out soonest first. With no package, it says so before booking: they can still be booked in as “Pay at studio” (the API asks first), unless the studio only allows bookings with a package. **Complimentary** books them in free. **Send a confirmation** is on by default. **Book in** is `POST /bookings`.
- **A full class:** Add client puts them on the **waitlist** instead (`POST /waitlist`; when the studio lets clients choose, staff pick “book in automatically” or “ask first”). The waitlist on the page has **Remove** for each person (`DELETE /waitlist/:id`).
- **Move** (upcoming classes): the classes in the next eight days, with spots left (full ones can't be picked); their package is used for the new class if it covers it, and the API asks first if not, or if it's inside the late-cancellation window (`POST /bookings/:id/move`). ClassPass bookings are changed in ClassPass.
- **Cancel booking** (upcoming classes): starts from the studio's policy (inside the late-cancellation window it's late, the class isn't given back and the late fee applies), and each part can be changed: **Count as a late cancellation**, **Give the class back** to their pack, **Charge the late fee**; a reason, whether to tell them, and a line saying what will happen (`POST /bookings/:id/cancel`).
- **Refund** (after the class; not for complimentary or ClassPass bookings), with a reason (`POST /bookings/:id/refund`): paid from a class pack, the class goes back on the pack; otherwise (paid at the studio, or an unlimited membership) they get a **free class credit**: a free 1-class pack on their account, for any group class (or that appointment type), valid for 3 months.
- **Refunds from a class are class credits only.** Cancelling a class or a booking gives the class back, or nothing; a refund after the class gives the class back, or a free class credit. Money is refunded in Stripe or, later, on the Transactions page (the sale's refund), never from a class. The API enforces this: `original_payment` is refused on these endpoints.
- The class list now says how each person paid (`payment`, `packageName`, `packageKind` on `GET /sessions/:id`), so cancelling can offer the class back.

**Cover (`components/Cover.tsx`).** As in the preview.
- **Ask for cover** (an instructor, their own upcoming class): a reason or note; it goes to the class's teaching list and the admins are told (`POST /substitute-requests`).
- **Arrange cover** (owners and admins, on a class): every other instructor, marked if they teach this class or are busy then (`GET /sessions/:id/cover-options`). It opens on **Assign someone now**: pick one and **Assign cover**, and the class is theirs straight away with no request first (`POST /sessions/:id/cover`). Or **Ask instructors first**: the suggested ones are ticked, add a note, and **Send request** asks them (`POST /substitute-requests`).
- **Assign cover** (from Cover requests, or on a class that already has a request): pick one instructor; the class is theirs straight away. Also `POST /sessions/:id/cover`, which fills the open request (everyone who offered is told it's sorted), or records one as filled when there was none, so it shows under Covered. The API asks first if they're teaching at that time. Whoever did it isn't sent "cover sorted" about their own action.
- **Change cover** and **End cover** (owners and admins, on a covered class or its Covered card, until it starts). Change cover lists everyone but who's covering and the usual instructor, and gives the class to the one picked, still as cover (`POST /sessions/:id/cover`). End cover gives it back to the usual instructor (`POST /sessions/:id/cover/end`); it asks first if they now teach elsewhere then. Both tell whoever was covering, whoever takes over, and booked clients.
- **One cover record per class.** The class's "cover for" marker and its filled cover request always agree, however the instructor changes (approve, assign, change or end cover, or Edit): `substitutes/records.ts` keeps exactly one filled request while a class is covered and marks it `ended` once it isn't. Covered lists only classes still going ahead.
- **Edit and cover.** Picking another instructor in Edit asks "Is {them} covering?": **Cover for {usual}** (the default; just this class, so "Apply changes to" goes back to this class) or **New instructor** (not cover; can apply to later classes in a series). On a covered class Edit says who's covering; picking someone else changes the cover and picking the usual instructor ends it. It's all the same API (`PATCH /sessions/:id` with `asCover`), so the cover record stays in step. Through the API, Edit asks first (`cover_replaced`) before replacing someone covering with a new instructor, and (`cover_request_closed`) before closing a request that's being arranged: it's filled if the new instructor is cover, cancelled if not, and everyone else asked is told.
- **Several classes (`components/CoverMany.tsx`).** **Cover several classes** (owners and admins, on Cover requests and the Schedule): who's away and the dates list their classes (`GET /cover/plan`), each marked Needs cover, Cover requested or "{name} covering", with who could cover it. Either **Assign someone now** (one person for all, with "busy for N classes", or someone different per class, each marked "Busy then") via `POST /cover/assign`, or **Ask instructors first** (who's asked, minus anyone busy for each class) via `POST /substitute-requests/bulk`. Instructors get **Ask for cover on several classes** for their own, with one reason. All of it is one transaction: clashes are asked once, each named by class; nothing is saved unless all of it is. Up to 60 classes at a time.
- **Ending several.** Covered cards have a tick box; with some ticked, **End cover** gives them all back to their usual instructors (`POST /cover/end`).
- **One message per person.** Batches (assign, end and ask for several) run inside `inOneMessage` (`notifications/outbox.ts`): messages are gathered while the batch runs and written at the end as one per person and kind, with `data.many` holding each class's details. The wording for several classes is in `templates.ts` (`MANY`): one list of classes, and a note shown once if every class has the same one. A kind without its own wording lists each single message. A message about one class is sent as before.
- The app knows who's signed in (`userId` on `GET /me/studios`), for "your class" and "your requests".

**Package types (`components/PackageForm.tsx`).** New, Edit and Copy, as in the preview: name, description, photo (uploaded with `POST /files?purpose=package_photo` and shown through `fileUrl`, since files need the sign-in token), category (the first by default), price; one-time or recurring; class pack or unlimited; number of classes (or classes each period); valid for / renews every (class packs can not expire); carry-over and minimum term for recurring, with what leaving early costs; countdown start and first-booking deadline for one-time; More options: sharing, how classes are shared, weekly limit and which classes; On sale. "What clients see" uses the shared `describePackage`, so it reads exactly as the buying page. Editing fixes billing, kind, countdown start and sharing mode, sends only what changed (`PATCH /package-plans/:id`) and asks **Apply changes to**: new sales only, existing packages only, or both (with telling clients); the API asks first if clients' packages would change.

**Categories (`components/PackageCategories.tsx`).** One window, saved as you go: rename and describe (on leaving the field), reorder (`PUT /package-categories/order`), remove, add; each category's packages in order, with ↑ ↓, Take out and "+ Add a package…" (`PUT /package-categories/:id/packages`, keeping archived ones in place); "No category" with "Move to…".

**Anything unusual is asked first.** When the API asks before doing something unusual (`needs_confirmation`, such as checking everyone in before the class has started), the app shows the API's own words with **Yes, go ahead** and **No**. Yes sends the action again with that question answered (`components/Confirm.tsx`).

## Next (stage 2 and on)

The menu says more pages are on the way. In order:
1. ~~Adding and changing classes~~ (done). Still to come for classes: dragging a class to a new time, Edit many, Arrange cover, and appointments.
2. ~~Booking a client in, moving and cancelling bookings~~ (done). Still to come: picking a spot in rooms with spot booking, ClassPass bookings, and holding a spot from the waitlist by hand.
3. ~~Clients~~ (done). Still to come: the preview's filters and saved segments (with emailing them), which belong with Marketing.
4. ~~Cover requests~~ (done).
5. ~~Packages~~ (done). Sales next: transactions, invoices and receipts, taking payments and refunds, invoice design.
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

`e2e/run.mjs` runs the real API, seeded on a throwaway `_e2e` database, and the app, in a real browser on desktop and iPhone 13. 263 checks:
- **The owner:**
  - Home, with up next and the week ahead;
  - the week filling the screen at 1280, 1920, 2560 and 3440px wide (Home centred at a reading width);
  - the week hour by hour in equal columns, classes placed at their time, full names, the class-type key filtering and clearing; or as a list on phones;
  - the month in whole weeks with time and teacher, or as the phone grid;
  - the day view, hour by hour, with how full each class is;
  - a class starting soon: check in, undo, then everyone at once, asked first because it hasn't started;
  - adding a class (it shows straight away), a weekly class making 3 a week apart, editing the time (the length is kept), duplicating to next week, cancelling (class back or nothing, never money), and double-clicking 2pm to open the form at 2pm that day; the form fits the screen (a sheet on phones);
  - refunding yesterday's class for Ivy, who paid at the studio: Refund (not Move or Cancel) on a past class, and she gets a free class credit;
  - booking clients: Add client finds Zoe and picks her 5-class pack (a class is used); Leo has no package, which is explained, asked about, then booked as pay at the studio; moving Leo to the 5pm class the next day; cancelling Zoe in good time gives the class back; a full class offers the waitlist, and Remove takes her off it;
  - Clients: everyone listed with waiver, health, package, classes, last class, spend and tags, Zoe's pack on her row; sorting by classes (the Sort menu and cards on phones); search finding Zoe; her page with details, packages, classes and fees; adding a health note and marking it resolved; adding a new tag; selling her an unlimited membership paid in cash;
  - Help centre opening, signed in.
- **The instructor:** My day and My schedule, with no instructor filter; no Clients in the menu, and the Clients page doesn't open; Cover requests in the menu; no New class, no Edit or Cancel on a class, and no booking, moving or cancelling for clients.
- **Cover:** Ana asks for cover on her class with a reason and sees it under Your requests; Kai (a second instructor) sees it under Asked of you with her reason and offers; the owner sees it needs approval with Kai's reply, approves Kai, and the class is his; the owner gives another class to Kai in one step (Arrange cover starts on Assign someone now), and the class shows him covering for Ana, listed under Covered; on a third class the owner asks first (Kai ticked, as he's free), it shows as arranged for Ana, and Assign someone on Cover requests gives it to Kai. On the one-step class: Change cover and End cover replace Arrange cover; Edit shows Kai covering, read-only; Edit says Kai's covering, picking Sam asks if it's cover (starting on cover for Ana) and saves it as cover; Change cover then offers only Kai and gives it back to him; End cover on the Covered card gives it to Ana, and it leaves Covered. Ana asks for cover on two classes in one go with one reason. The owner covers a block of three of Ana's classes in one go (Kai for all, Sam for one; Kai is marked busy for the third), is asked once about the clash with the class named, and all three are covered; then ticks two under Covered and ends cover on both together.
- **Packages:** a client asks for an extension and another orders a pack to pay at the desk (set up through the API); both wait at the top; the owner approves the extension and marks the order paid (the pack is on their account); creates a package type (the form shows what clients see, with the countdown at the first booking), edits its price for new sales (billing is fixed), copies it, archives and restores the copy, deletes it after typing its name; adds a category and puts the new package in it, and the page groups it there.
- **A client's account:** pointed to the studio's app.
- **A new trial studio:** the trial bar.

Every page is checked for no sideways scrolling and no page errors. The local API runs with `RATE_LIMITS_OFF`, since the checks sign in and out many times a minute from one address; the API refuses to start with it in production. Screenshots go to `e2e/shots/`, which git ignores.
