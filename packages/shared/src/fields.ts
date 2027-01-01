/**
 * Plain-English labels and hover help for every field and option a user can see.
 *
 * The web and mobile apps both read from this file, so wording stays identical
 * everywhere and can be edited in one place (and later translated).
 * `help` is the short tooltip shown on hover (web) or on tapping the (i) icon (mobile).
 */
import type { FlagCode } from "./enums.js";

export interface FieldText {
  label: string;
  help: string;
}

export const FIELDS = {
  // Class types
  classTypeName: { label: "Class name", help: "What clients see on the schedule, e.g. “Reformer Pilates – Beginners”." },
  classTypeColor: { label: "Calendar colour", help: "Every class of this type shows in this colour on the calendar so you can spot it at a glance." },
  classTypeDescription: { label: "Description", help: "A short summary clients read before booking: what to expect, who it suits, what to bring." },

  // Locations & rooms
  locationName: { label: "Location name", help: "The studio or site where classes happen." },
  locationTimezone: { label: "Time zone", help: "Class times at this location are shown in this time zone, including daylight-saving changes." },
  roomName: { label: "Room", help: "The specific room or space inside a location, e.g. “Studio 2”." },
  roomCapacity: { label: "Room limit", help: "The most people this room can safely hold. Classes in this room can't be set higher." },

  // Templates & sessions
  templateName: { label: "Template name", help: "A name only your team sees, e.g. “Morning Flow – 60 min”. Use templates to create classes in a couple of clicks." },
  instructor: { label: "Instructor", help: "Who is teaching. They're notified by email and push when they're added, removed or the class changes." },
  date: { label: "Date", help: "The day the class runs, in the location's time zone." },
  startTime: { label: "Start time", help: "When the class begins, in the location's time zone." },
  durationMinutes: { label: "Length (minutes)", help: "How long the class runs. You can give this or an end time." },
  endTime: { label: "End time", help: "When the class finishes. We'll check it looks right, e.g. that 12am wasn't meant to be 12pm." },
  capacity: { label: "Spots available", help: "The most people who can book. Once it's full, new clients can join the waitlist." },
  waitlistEnabled: { label: "Allow waitlist", help: "When the class is full, clients can queue for a spot that opens up." },
  waitlistCapacity: { label: "Waitlist limit", help: "The most people who can wait for this class. Leave empty for no limit." },
  notes: { label: "Staff notes", help: "Private notes for your team. Clients never see these." },

  // Recurring classes
  daysOfWeek: { label: "Repeats on", help: "The days of the week this class runs." },
  everyNWeeks: { label: "Every … weeks", help: "1 means every week, 2 means every other week, and so on." },
  startDate: { label: "First class", help: "The date of the first class in the series." },
  endDate: { label: "Last class", help: "The series stops after this date. Leave empty to repeat until you stop it." },
  occurrences: { label: "Number of classes", help: "Stop after this many classes instead of on a date." },
  closureName: { label: "Name", help: "What clients will see, like “Hari Raya” or “Studio renovation”." },
  closureDates: { label: "Closed from … to", help: "The first and last days you're closed. Recurring classes skip these days." },
  closureLocation: { label: "Location", help: "Close one location, or all of them." },
  closureMessage: { label: "Message to clients", help: "Optional. Shown on the schedule and in the email, e.g. “Back on Monday!”." },
  closureCancelClasses: { label: "Cancel classes on these days", help: "Cancel the classes already on the schedule and tell everyone booked. Turn off to keep them, e.g. for a special event." },
  editScope: { label: "Apply changes to", help: "Change just this class, this and all later classes in the series, or the whole series." },

  // Bookings
  refundMethod: { label: "Refund", help: "Give the client their class back (a class credit), or nothing. Refund a payment in Stripe or on the Transactions page." },
  refundReason: { label: "Reason", help: "Kept on the client's history so your team knows why a refund was given." },
  attendance: { label: "Attendance", help: "Mark whether the client came. No-shows can be charged a fee if your policy allows it." },
  notifyClients: { label: "Tell clients", help: "Send booked clients an email and push notification about this change." },

  // Waitlist
  waitlistMode: { label: "When a spot opens", help: "“Book me in automatically” takes the spot for you. “Ask me first” holds it for you for a short time so you can confirm." },
  waitlistExpiry: { label: "Stop waiting", help: "If you haven't got a spot by this long before class, we'll take you off the waitlist so you're not booked last-minute." },
  waitlistModes: { label: "How waitlists work", help: "Let clients choose “Book me in automatically” or “Ask me first”, or use one way for everyone. People already waiting keep the choice they made." },
  waitlistHoldMinutes: { label: "Hold time", help: "How long a spot is held for someone who chose “Ask me first” before it goes to the next person." },
  waitlistExpiryOptions: { label: "Waitlist cut-off choices", help: "The three options clients can pick from for when to stop waiting, in hours before class." },

  // Substitutes
  subReason: { label: "Reason", help: "Optional. Shared with instructors you're asking to cover." },
  subInvitees: { label: "Ask", help: "Admins only. Instructors who'll be asked to cover. Leave empty to ask the class's teaching list (or everyone who teaches)." },
  subApprovalMode: { label: "Approving cover", help: "“Automatic” gives the class to the first instructor who accepts. “Manual” lets an admin choose from everyone who accepted." },

  // Studio policies
  lateCancelWindowHours: { label: "Late cancellation window", help: "Cancelling within this many hours of class counts as a late cancellation." },
  notifyClientsOnInstructorChange: { label: "Tell clients about instructor changes", help: "Let booked clients know when a different instructor will teach their class." },
  observesDaylightSaving: {
    label: "Adjust for daylight saving",
    help: "Turn on if your clocks change in summer (e.g. UK, Europe, Australia, North America). Classes then stay at the same local time all year. Not needed in most of Southeast Asia.",
  },
  // Booking rules
  bookingOpensDaysBefore: { label: "Booking opens", help: "How many days before class clients can start booking. 14 means a class on the 25th opens at midnight on the 11th." },
  bookingClosesMinutesBefore: { label: "Booking closes", help: "How many minutes before class online booking stops. Admins can still add people after this." },
  weeklyBookingLimit: { label: "Weekly class limit", help: "The most classes one client can have booked in a week (Monday–Sunday). Leave empty for unlimited, which suits most studios." },
  lateCancelFeeEnabled: { label: "Charge a late-cancellation fee", help: "Clients who cancel inside the late-cancellation window are charged this fee, on top of losing their credit." },
  lateCancelFee: { label: "Late-cancellation fee", help: "The amount charged for a late cancellation." },
  noShowFeeEnabled: { label: "Charge a no-show fee", help: "Clients marked as a no-show are charged this fee. It's removed automatically if attendance is corrected." },
  noShowFee: { label: "No-show fee", help: "The amount charged when a client doesn't turn up." },
  currency: { label: "Currency", help: "The currency your fees and prices are shown in, e.g. SGD." },
  feeWaiveReason: { label: "Reason for waiving", help: "Kept on the client's history so your team knows why the fee was removed." },
  asCover: { label: "Covering this class", help: "Tick if this instructor is standing in for the usual instructor. The calendar shows them as cover, and the usual instructor stays on future classes." },
  coverList: { label: "Who can teach this class", help: "The instructors who teach or cover this class type. Cover requests go to them first, and you'll be warned if someone else is assigned." },
  favouriteInstructor: { label: "Favourite instructor", help: "The instructor a client has taken the most classes with (at least 3)." },
  clientTags: { label: "Tags", help: "Your own labels for clients, e.g. “VIP” or “Teacher training”. Staff see them on class lists. Injuries and pregnancy go in health notes instead." },
  tagName: { label: "Tag name", help: "Keep it short so it fits on the class list, e.g. “VIP”." },
  tagColor: { label: "Tag colour", help: "Helps the tag stand out on the class list." },
  tagPinned: { label: "Show up front", help: "Shows this tag straight under the client's name on class lists. Other tags are tucked under “More” so the list stays easy to read." },
  spot: { label: "Spot", help: "The reformer, bike or mat the client will use. Clients pick theirs when booking." },
  spotBookingEnabled: {
    label: "Clients choose a spot",
    help: "Clients pick their reformer, bike or mat when they book. Turn off if people just take any spot: they'll still see who's coming and confirm before booking.",
  },

  // Waivers
  waiverRequired: {
    label: "Clients must sign a waiver",
    help: "Studio members sign your waiver in the app when they book their first class. Staff mark ClassPass clients' waivers as done. Turn off if you don't use waivers.",
  },
  waiverText: { label: "Your waiver", help: "The wording clients agree to. If you change it, existing signatures stay valid and new clients sign the new version." },
  waiverStatus: { label: "Waiver", help: "Whether this client has completed the studio's waiver. Clients without one are shown in red on class lists." },
  waiverSignedName: { label: "Type your full name", help: "Typing your name counts as your signature on the waiver." },
  waiverReverseReason: { label: "Why undo it?", help: "Kept on the client's record, e.g. “Marked by mistake – not signed yet”." },

  // Health notes
  healthNotes: {
    label: "Injuries & conditions",
    help: "Anything your instructor should know, like an injury or pregnancy. It stays on your profile until you mark it as resolved, so you don't need to add it every time you book.",
  },
  healthCategory: { label: "Type", help: "We suggest one from what you write. Change it if it's not right." },
  healthDescription: { label: "In a few words", help: "e.g. “Sore left knee, avoiding deep lunges” or “18 weeks pregnant”. Only your instructors and studio staff can see this." },

  spotLabels: { label: "Spots in this room", help: "Name each spot, e.g. “Reformer 1”. Clients choose one when they book. Leave empty if clients don't pick a spot." },
  showInAttendeeList: { label: "Show me on class lists", help: "Other studio members can see your first name, initial and photo on the classes you've booked. Turn off to stay hidden." },
  role: { label: "Access level", help: "Admin: sees and changes everything. Front of House: sees the full schedule and can take attendance. Instructor: sees and takes attendance for their own classes only." },
  acknowledge: { label: "Go ahead anyway", help: "You've seen the warnings and want to continue." },
  // Packages
  packageName: { label: "Package name", help: "What clients see, e.g. “10-class pack” or “Unlimited monthly”." },
  packageKind: { label: "Type", help: "“Class pack”: a set number of classes. “Unlimited”: as many classes as they like while it's valid." },
  packageCredits: { label: "Number of classes", help: "How many classes the package includes. Each booking uses one." },
  packagePrice: { label: "Price", help: "What the package costs. Clients can't pay online yet, so for now this is what staff charge at the desk." },
  packageValidity: { label: "Valid for", help: "How long the package lasts once the countdown starts. Leave empty for a class pack that never expires." },
  packageStartsOn: { label: "Countdown starts", help: "“When it's bought”: the validity period starts on the day of purchase (or the start date you choose). “At the first class”: it starts on the day of the earliest class they book with it, so nothing is wasted if they buy or book ahead. Either way, booking a class before the start moves the start back to that class instead of refusing it." },
  packageActivateWithin: { label: "First booking deadline", help: "If they haven't booked a class this many days after buying, the package expires. Leave empty for no deadline." },
  packageMaxUsers: { label: "Can be shared by", help: "How many people can use it, including the buyer. 1 means it can't be shared." },
  packageSharingMode: { label: "How credits are shared", help: "“One shared pool”: anyone sharing can use any of the classes. “Each gets their own share”: you or the buyer decide how many classes each person gets." },
  packageWeeklyLimit: { label: "Weekly limit", help: "The most classes each person can book in a week (Monday–Sunday) with this package. Handy for unlimited memberships. Leave empty for no limit." },
  packageClassTypes: { label: "Valid for", help: "The classes this package can be used for. Leave empty for every class." },
  packageOnSale: { label: "On sale", help: "Turn off to stop selling it. Packages people already have keep working." },
  packageStartDate: { label: "Start date", help: "For packages that start when they're bought: start the countdown on a later date instead, e.g. a membership from the 1st." },
  packageAdjustCredits: { label: "Add or remove classes", help: "Give extra classes (e.g. a goodwill class) or take some away. The reason is kept on the package's history." },
  packageValidUntil: { label: "Valid until", help: "The last day the package can be used. Change it to extend a package, e.g. after an injury." },
  packageDescription: { label: "Description", help: "What clients read before buying: who it's for, what's included, anything to know." },
  packagePhoto: { label: "Photo", help: "Shown on the package when clients browse and check out. JPG, PNG or WebP, up to 2 MB." },
  packageCategory: { label: "Category", help: "Groups packages on the buying page, e.g. “Class packs”, “Memberships”, “Intro offers”." },
  packageBilling: { label: "How it's paid", help: "“One-time”: bought once and used until it runs out or expires. “Recurring”: a membership that renews every period until it's cancelled." },
  packageRenewEvery: { label: "Renews every", help: "How often a recurring package renews (and is charged, once payments are on). Each period starts with a fresh set of classes." },
  packageRolloverCap: { label: "Unused classes carry over", help: "At renewal, up to this many unused classes carry into the next period. 0 means they don't carry over." },
  earlyCancelFee: {
    label: "Leaving before the minimum term",
    help: "“Not allowed”: if they stop, it keeps running until the minimum term ends. “A set fee”: they can leave at the end of the current period by paying this. “Charge the rest of the term”: they pay for the periods left in the minimum term.",
  },
  packageCommitment: { label: "Minimum term", help: "The fewest periods before a recurring package can be stopped, e.g. 3 months. Leave empty for none." },
  planEditScope: {
    label: "Apply changes to",
    help: "“New sales only”: packages bought from now on. “Existing packages only”: packages clients already have. “Both”. Price only ever affects new sales.",
  },
  extensionMode: {
    label: "Extension requests",
    help: "Clients can ask for more time on a package from their app. “Review each one”: an admin approves or declines. “Approve automatically”: short requests are approved straight away, once per package; anything longer is reviewed.",
  },
  extensionAutoDays: { label: "Approve automatically up to", help: "Requests up to this many days are approved straight away (once per package). Longer ones go to an admin." },
  extensionMaxDays: { label: "Longest a client can ask for", help: "The most days a client can ask for in one request. Admins can still extend by longer." },
  extensionAttachment: { label: "Ask for a document", help: "e.g. a doctor's note. “Optional”: clients can attach one. “Required”: they must." },
  extensionFee: { label: "Extension fee", help: "Free, a set fee per extension, or a fee per week added. It's shown to the client before they ask, and added as a fee when approved." },
  rolloverMode: { label: "Rolling classes over", help: "Moving unused classes from one package to a new one. “Staff only”: admins can do it. “Clients too”: clients can bring them across when they buy a new package." },
  rolloverMaxCredits: { label: "Most classes rolled over", help: "The most classes that can move across in one go. Leave empty for no limit." },
  rolloverWithinDays: { label: "From packages that ended up to", help: "How long after a package expires its unused classes can still be rolled over. 0 means only from packages that haven't expired." },
  extensionDays: { label: "How many extra days", help: "How much longer you'd like the package to last." },
  extensionReason: { label: "Reason", help: "e.g. “Knee injury, physio says 3 weeks off” or “Travelling for work”." },
  extensionAttachmentField: { label: "Attachment", help: "A doctor's note or similar, if you have one. JPG, PNG, WebP or PDF, up to 5 MB." },
  clientsNeedPackage: { label: "Clients need a package to book", help: "Clients must have a package that covers the class to book it. Turn off if clients can book and pay at the studio." },
  membersBookAhead: { label: "Members can book into their next period", help: "Members can book classes after their membership renews, before it does. The class is held and taken from the next period's classes when it renews, so members can plan ahead like anyone with a class pack. A held class cancelled in time is simply released." },
  allowBookingWithoutPackage: { label: "Allow bookings without a package", help: "Lets staff book someone who doesn't have a package that covers the class or appointment. It shows as “Pay at studio”, after a check. Turn off and a package is always needed (staff can still book someone in for free as complimentary)." },
  complimentary: { label: "Complimentary", help: "Book them in for free, without using a package. Shows as “Complimentary” on their history." },
  payWith: { label: "Pay with", help: "Which package this booking uses. We pick the one that runs out soonest so nothing goes to waste." },

  // Bookings made by staff
  lateCancel: { label: "Count as a late cancellation", help: "Late cancellations don't get the class credit back and may be charged a fee. We tick this automatically inside the late-cancellation window." },
  chargeLateFee: { label: "Charge the late-cancellation fee", help: "Untick to let them off the fee this time." },

  // Payroll
  payRateType: {
    label: "Pay type",
    help: "Per class: a flat amount. Per client: an amount for each client, with an optional base and minimum. Tiered: set amounts by class size. Hourly: paid on class length. Salary: a fixed amount each pay period.",
  },
  payAmount: { label: "Amount", help: "Per class, per hour or per pay period, depending on the pay type." },
  payBase: { label: "Base per class", help: "Paid for every class, whatever the size. Leave at 0 for none." },
  payPerClient: { label: "Per client", help: "Paid for each client who counts towards pay (see “Who counts” in the payroll settings)." },
  payClientsIncluded: { label: "Starting after", help: "Per-client pay starts after this many clients, e.g. 5 means the 6th client onwards. Leave at 0 to pay for every client." },
  payMinimum: { label: "Minimum per class", help: "The least a class pays, however few clients come. Leave empty for no minimum." },
  payTiers: { label: "Tiers", help: "The amount for a class depends on how many clients came. Each tier applies from its number of clients upwards." },
  payClassType: { label: "For", help: "Their usual rate applies to every class. Add a rate for particular class types to pay them differently. Pick several to group them at one rate, e.g. Reformer Pilates and Vinyasa Yoga." },
  payEffectiveFrom: { label: "Starting from", help: "Classes from this date use the new rate. Earlier classes keep the old one, so past pay doesn't change." },
  payAdjustment: { label: "Adjustment", help: "A one-off addition or deduction, e.g. a workshop, a bonus or a reimbursement. Use a minus sign for a deduction." },
  payPeriod: { label: "Pay period", help: "How often you pay staff. The payroll report is split into these periods." },
  payPeriodAnchor: { label: "Fortnights start on", help: "Any date a pay fortnight starts on. Later fortnights follow on from it." },
  payHeadcount: { label: "Who counts towards pay", help: "For per-client and tiered pay: only clients who attended, or everyone who was booked (no-shows included). Late cancellations never count." },
  instructorsSeeOwnPay: { label: "Instructors can see their own pay", help: "Instructors see their classes and earnings for each pay period. They never see anyone else's." },

  theme: { label: "Appearance", help: "Light or dark colours. “Match my device” follows your phone or computer's own setting. Saved to your account, so it's the same on every device." },
} as const satisfies Record<string, FieldText>;

/** Short titles for the "please check" warnings. The full message comes with each warning. */
export const FLAG_TITLES: Record<FlagCode, string> = {
  instructor_double_booked: "Instructor double-booked",
  room_double_booked: "Room already in use",
  possible_duplicate: "Looks like a duplicate",
  client_double_booked: "Client already booked at this time",
  ends_after_midnight: "Ends after midnight",
  unusually_long: "Unusually long class",
  unusually_short: "Unusually short class",
  unusual_start_time: "Unusual start time",
  duration_differs_from_usual: "Different length from usual",
  in_the_past: "Date is in the past",
  far_future: "Date is over a year away",
  over_room_limit: "More spots than the room holds",
  adds_spot: "This adds a spot",
  skips_queue: "Others are ahead in the queue",
  clients_affected: "Booked clients will be affected",
  waitlist_affected: "Waitlisted clients will be affected",
  short_notice: "Short notice",
  no_refund: "No refund",
  already_happened: "Class has already happened",
  many_classes: "Lots of classes at once",
  delete_template: "Delete this template?",
  feature_off: "Switch this off?",
  setup_changes: "Use these settings?",
  plan_changes: "Change this studio's plan?",
  extra_location_cost: "This adds to the monthly price",
  migration_warnings: "Import with these warnings?",
  pass_on_fees: "Pass the fee on to clients?",
  refund_online: "Refund to how they paid?",
  attendance_locked: "Attendance is locked",
  fee_not_final: "Attendance can still change",
  closed_day: "The studio is closed that day",
  closure_cancels_classes: "Classes will be cancelled",
  closure_skips_classes: "Some dates skipped",
  no_instructor: "No instructor yet",
  instructor_not_listed: "Not on this class's teaching list",
  late_booking: "Class has already started",
  outside_booking_window: "Outside the booking window",
  over_weekly_limit: "Over the weekly limit",
  late_cancel: "Late cancellation",
  no_free_cancel: "No free cancellation",
  late_move: "Late change",
  fee_applies: "Fee applies",
  already_refunded: "Already refunded",
  refund_after_attending: "Client attended",
  class_not_started: "Class hasn't started yet",
  room_has_classes: "This room has classes coming up",
  room_smaller: "Classes are bigger than the room",
  spots_removed: "Some booked spots will go",
  send_to_many: "Before it goes out",
  people_skipped: "Some people won't get this",
  looks_like_offer: "This looks like an offer",
  journey_starts: "This journey will start running",
  waiver_missing: "Waiver not signed",
  confirm_waiver_complete: "Check the waiver first",
  appointment_no_client: "No client added",
  delete_class_type: "Delete this class type?",
  whatsapp_charge: "Meta charges for this message",
  classpass_reduced: "Fewer ClassPass spots than already booked",
  no_package: "No package for this class",
  package_expired: "Package has expired",
  pay_already_marked_paid: "Pay already marked as paid",
  period_not_over: "Pay period hasn't finished",
  existing_packages_affected: "Clients' packages will change",
  packages_would_expire: "Some packages would expire",
  cover_replaced: "This ends the cover",
  cover_request_closed: "Cover was being arranged",
  plan_runs_two_ways: "One package type, two ways",
  packs_become_unlimited: "Packs become unlimited",
  sharing_removed: "People sharing lose access",
  sharers_over_limit: "More people sharing than the new limit",
  shares_merged: "Separate shares become one pool",
  countdowns_start: "Countdowns start today",
  countdown_unchanged: "Packages already sold keep their dates",
  memberships_stop: "Memberships stop renewing",
  bookings_break_rules: "Booked classes break the new rules",
};

/** Friendly wording for option values shown in dropdowns and badges. */
export const OPTION_LABELS = {
  waitlistMode: { automatic: "Book me in automatically", manual: "Ask me first" },
  feedbackCategory: { facilities: "Facilities and comfort", classes: "Classes and schedule", instructors: "Instructors", app: "App and booking", prices: "Prices and packages", other: "Something else" },
  feedbackStatus: { new: "New", in_progress: "Replied", resolved: "Sorted" },
  waitlistModes: { both: "Clients choose", automatic: "Always book in automatically", manual: "Always ask first" },
  subApprovalMode: { automatic: "First to accept gets it", manual: "Admin chooses" },
  refundMethod: { none: "Nothing back", credit: "Return class credit" },
  attendance: { unmarked: "Not marked", present: "Attended", no_show: "No-show" },
  editScope: { this: "This class only", following: "This and later classes", all: "Every class in the series" },
  bookingStatus: { confirmed: "Booked", cancelled: "Cancelled", late_cancelled: "Late cancel" },
  cancelledVia: { self: "Cancelled by the client", staff: "Cancelled by the studio", class_cancelled: "Class cancelled", moved: "Moved to another class", membership_ended: "Membership ended" },
  waitlistStatus: {
    waiting: "On waitlist",
    offered: "Spot held for you",
    enrolled: "Booked from waitlist",
    expired: "Waitlist ended",
    offer_lapsed: "Hold expired",
    declined: "Spot declined",
    left: "Left waitlist",
    closed: "Waitlist closed",
  },
  role: { owner: "Owner", admin: "Admin", front_desk: "Front of House", instructor: "Instructor", client: "Client" },
  feeType: { late_cancel: "Late-cancellation fee", no_show: "No-show fee", package_extension: "Extension fee", early_cancellation: "Early cancellation fee" },
  feeStatus: { pending: "To be collected", waived: "Waived", charged: "Paid" },
  memberSource: { direct: "Studio member", classpass: "ClassPass" },
  waiverStatus: { complete: "Waiver done", missing: "No waiver", not_required: "No waiver needed" },
  waiverMethod: { signed_by_client: "Signed in the app", confirmed_by_staff: "Marked done by staff" },
  healthCategory: {
    injury: "Injury",
    pregnancy: "Pregnancy",
    postnatal: "Postnatal",
    recent_surgery: "Recent surgery",
    medical_condition: "Medical condition",
    other: "Other",
  },
  bookingWindow: { not_open_yet: "Booking not open yet", open: "Open for booking", closed: "Booking closed" },
  theme: { system: "Match my device", light: "Light", dark: "Dark" },
  packageKind: { credits: "Class pack", unlimited: "Unlimited" },
  validityUnit: { days: "days", weeks: "weeks", months: "months" },
  packageStartsOn: { purchase: "When it's bought", first_booking: "At the first class" },
  sharingMode: { pool: "One shared pool", allocated: "Each gets their own share" },
  packageState: { not_started: "Not started", active: "Active", used_up: "Used up", expired: "Expired", cancelled: "Cancelled" },
  bookingPayment: { package: "Package", complimentary: "Complimentary", pay_later: "Pay at studio", classpass: "ClassPass" },
  classTypeKind: { class: "Class", appointment: "Appointment" },
  payRateType: { per_class: "Per class", per_client: "Per client", tiered: "Tiered by class size", hourly: "Hourly", salary: "Salary" },
  payPeriod: { weekly: "Weekly", fortnightly: "Every two weeks", twice_monthly: "Twice a month (1st–15th, 16th–end)", monthly: "Monthly" },
  payHeadcount: { attended: "Clients who attended", booked: "Everyone booked (including no-shows)" },
  packageBilling: { one_time: "One-time", recurring: "Recurring (membership)" },
  earlyCancelFeeMode: { none: "Not allowed: runs to the end of the term", flat: "A set fee", remaining: "Charge the rest of the term" },
  planEditScope: { new: "New sales only", existing: "Existing packages only", both: "New sales and existing packages" },
  extensionMode: { off: "Off: admins extend packages themselves", review: "Review each one", auto: "Approve automatically up to a limit" },
  extensionAttachment: { off: "Don't ask", optional: "Optional", required: "Required" },
  extensionFeeMode: { free: "Free", flat: "A set fee per extension", per_week: "A fee per week added" },
  extensionStatus: { pending: "Waiting for the studio", approved: "Approved", declined: "Declined", withdrawn: "Withdrawn" },
  rolloverMode: { off: "Off", staff: "Staff only", clients: "Staff, and clients when they buy" },
  orderStatus: { pending: "Waiting for payment", paid: "Paid", cancelled: "Cancelled" },
  timeOfDay: { morning: "Morning (before 12pm)", afternoon: "Afternoon (12–5pm)", evening: "Evening (after 5pm)" },
} as const;

/** How long the pointer must rest on something before its help note appears (desktop only). */
export const HELP_TIP_DELAY_MS = 1500;

/** Hover help for buttons and menu items, in the same plain-English voice as FIELDS. */
export const ACTION_HELP = {
  newClass: "Add a one-off class, or start from a template so most details are filled in for you.",
  selectClasses: "Pick several classes on the calendar, then change or cancel them all in one go.",
  editClass: "Change the time, instructor, room or spots. For a repeating class you can change just this one or the rest of the series.",
  duplicateClass: "Copy this class to the same time next week. You'll be warned if it clashes with anything.",
  askForCover: "Ask for this class to be covered. Your studio's admin arranges who covers it, and you'll be told once it's sorted.",
  chooseCover: "Choose who is asked to cover, or assign someone directly.",
  cancelClass: "Cancel this class. Booked clients are told and given the refund you choose.",
  markAllPresent: "Mark everyone not yet marked as attended. People already marked as a no-show stay that way.",
  attended: "Mark this client as attended.",
  noShow: "Mark this client as a no-show. A no-show fee is added if your studio charges one.",
  chooseSpot: "Pick where you'll be in the room. You'll check the details before anything is booked.",
  joinWaitlist: "Queue for a spot. We'll book you in or ask you first, depending on what you choose.",
  cancelBooking: "Cancel your place. You'll see whether you get your credit back before you confirm.",
  editTags: "Add or remove your studio's own labels for this client.",
  waiveFee: "Remove this fee. The reason is kept on the client's history.",
  markWaiverDone: "Mark that this client has completed the waiver, e.g. a ClassPass client who signed at the desk. You'll be asked to check first, and only an admin can undo it.",
  undoWaiver: "Admins only. Undo a waiver that was marked done by mistake.",
  signWaiver: "Read and sign the studio's waiver. You only need to do this once.",
  addHealthNote: "Tell your instructors about an injury, pregnancy or condition. It stays on your profile until you mark it resolved.",
  healthStillCurrent: "Still the same? One tap keeps it on your profile.",
  resolveHealthNote: "All better? Instructors stop seeing it straight away.",
  favouriteFilter: "Show only classes with your favourite instructor. Tap again to see everything.",
  addClientToClass: "Book a client into this class. You can go outside the booking rules; you'll be warned if anything looks off.",
  moveBooking: "Move this client to another class. Their package is used for the new class.",
  cancelForClient: "Cancel this client's booking. You choose whether they get their class back and whether a late fee applies.",
  refundBooking: "Give the class back after it's happened, e.g. if something went wrong. Use it for classes that weren't cancelled.",
  sellPackage: "Add a package to this client's account, e.g. one they've paid for at the desk.",
  adjustPackage: "Add or remove classes, or change the expiry date. The reason is kept on the package's history.",
  sharePackage: "Let someone else use this package. They need an account with the studio.",
  newPackageType: "Set up a package you sell: a class pack or an unlimited membership, with its own rules.",
  addPayRate: "Set how this person is paid. You can add a different rate for particular class types.",
  markPaid: "Lock this pay period's figures once you've paid everyone. Later changes show as differences rather than changing what was paid.",
  exportPay: "Download this period's pay as a spreadsheet (CSV) for your accountant or payroll provider.",
  requestExtension: "Ask the studio for more time on this package, e.g. after an injury. You'll see any fee before you send it.",
  approveExtension: "Extend the package. You can change the number of days or the fee first.",
  declineExtension: "Say no to this request. The client sees your note.",
  rolloverClasses: "Move unused classes from another package to this one, e.g. when renewing.",
  stopRenewing: "Stop this membership renewing. It keeps working until the end of the current period (or the minimum term).",
  archivePackageType: "Hide it from the Packages page and stop selling it. Clients who have it can keep using it. You can restore it any time.",
  deletePackageType: "Permanently delete this package type and every package sold from it, including clients' package history. This can't be undone.",
  checkout: "Review the package and pay. Your package is ready as soon as payment goes through.",
  today: "Jump back to today.",
  dayView: "One day, hour by hour.",
  weekView: "Monday to Sunday, hour by hour.",
  monthView: "The whole month at a glance. Tap a day to open it.",
} as const satisfies Record<string, string>;

/**
 * The menu. Related pages are grouped into one item with tabs, so the staff menu stays short
 * (about 12 items with everything switched on). `feature` hides an item or tab when that
 * feature is switched off (see features.ts); an item whose tabs are all hidden is hidden too.
 * `labels` gives a different name for some roles. Tab ids are the old page ids, so links to
 * them keep working (they open the item with that tab selected).
 */
export const NAV_ITEMS = [
  // Day to day
  { id: "home", label: "Home", labels: { instructor: "My day" }, group: "Day to day", roles: ["owner", "admin", "front_desk", "instructor"], help: "Today at a glance, what needs you, and how the studio is doing." },
  { id: "schedule", label: "Schedule", labels: { instructor: "My schedule", client: "Book a class" }, group: "Day to day", roles: ["owner", "admin", "front_desk", "instructor", "client"], help: "The class calendar." },
  { id: "my-bookings", label: "My bookings", group: "Day to day", roles: ["client"], help: "Classes you're booked into or waiting for." },
  { id: "cover", label: "Cover requests", group: "Day to day", roles: ["owner", "admin", "instructor"], help: "Classes that need another instructor, and requests waiting for you." },
  {
    id: "comms", label: "Communication", group: "Day to day", roles: ["owner", "admin", "front_desk"], help: "Client messages, and notices for everyone in the app.",
    tabs: [
      { id: "inbox", label: "Inbox", feature: "inbox", help: "Read and answer client WhatsApp messages." },
      { id: "announcements", label: "Announcements", help: "Quick notices for clients, e.g. a lift out of order, shown in the app and sent as a push notification." },
    ],
  },
  { id: "pickups", label: "Pickups", group: "Day to day", roles: ["front_desk"], feature: ["shop", "loyalty"], help: "Shop orders and rewards to hand over at the desk." },
  // Clients and money
  {
    id: "clients", label: "Clients", group: "Clients and money", roles: ["owner", "admin"], help: "Everyone who books with you, and people who might.",
    tabs: [
      { id: "clients", label: "Clients", help: "Contact details, history, tags and fees." },
      { id: "leads", label: "Leads", feature: "leads", help: "People who aren't paying members yet: ad enquiries, ClassPass clients and walk-ins." },
    ],
  },
  {
    id: "money", label: "Money", group: "Clients and money", roles: ["owner", "admin"], help: "Sales, fees to collect, the shop and gift cards.",
    tabs: [
      { id: "sales", label: "Sales", help: "Invoices, receipts and refunds." },
      { id: "fees", label: "Fees", help: "Late-cancellation and no-show fees to collect or waive." },
      { id: "shop", label: "Shop", feature: ["shop", "giftCards"], help: "Products, orders to hand over, and gift cards." },
    ],
  },
  { id: "packages", label: "Packages", group: "Clients and money", roles: ["owner", "admin"], help: "The packages and memberships you sell, and their rules." },
  // Grow
  {
    id: "marketing", label: "Marketing", group: "Grow", roles: ["owner", "admin"], help: "Reach clients and reward them for coming back.",
    tabs: [
      { id: "campaigns", label: "Emails and journeys", feature: "marketing", help: "Email campaigns and automatic journeys." },
      { id: "banners", label: "Banners", help: "Pictures with a link at the top of the client app." },
      { id: "referrals", label: "Refer a friend", feature: "referrals", help: "Rewards for clients who bring a friend." },
      { id: "loyalty", label: "Loyalty", feature: "loyalty", help: "Points for classes, and the rewards they buy." },
    ],
  },
  {
    id: "feedback", label: "Feedback", group: "Grow", roles: ["owner", "admin", "front_desk"], help: "What clients tell you, and how they rate their classes.",
    tabs: [
      { id: "feedback", label: "Feedback", help: "Messages from clients by topic, with replies." },
      { id: "reviews", label: "Reviews", feature: "reviews", roles: ["owner", "admin"], help: "Star ratings by class type and instructor." },
    ],
  },
  { id: "reports", label: "Reports", group: "Grow", roles: ["owner", "admin"], help: "Money in, sales, how full classes are, whether clients come back, and how new people convert." },
  // Team
  {
    id: "staff", label: "Staff and pay", group: "Team", roles: ["owner", "admin"], help: "Your team, their access levels and what each person is paid.",
    tabs: [
      { id: "staff", label: "Staff", help: "Your team and their access levels." },
      { id: "payroll", label: "Payroll", feature: "payroll", help: "Pay rates and what each person is owed for each pay period." },
    ],
  },
  { id: "agents", label: "Agents", group: "Team", roles: ["owner", "admin"], feature: "agents", help: "Automatic reminders and summaries for your staff." },
  // Setup
  {
    id: "setup", label: "Setup", group: "Setup", roles: ["owner", "admin"], help: "Your classes, locations, rules and which features you use.",
    tabs: [
      { id: "class-types", label: "Class types", help: "Your classes, their calendar colours and who can teach them." },
      { id: "templates", label: "Templates", help: "Saved class details so new classes take a couple of clicks." },
      { id: "locations", label: "Locations and rooms", help: "Your studios, their rooms and the spots in each room." },
      { id: "closures", label: "Closures and holidays", help: "Days the studio is closed, with the classes they cancel." },
      { id: "policies", label: "Studio rules", help: "Booking window, cancellations, fees, waivers, waitlist and cover settings." },
      { id: "features", label: "Features", help: "Switch on what your studio uses. Switching something off hides it; nothing is deleted." },
    ],
  },
  // Instructors
  { id: "my-reviews", label: "My reviews", group: "Day to day", roles: ["instructor"], feature: "reviews", help: "How clients rate your classes." },
  { id: "my-pay", label: "My pay", group: "Day to day", roles: ["instructor"], feature: "payroll", help: "Your classes and earnings for each pay period." },
  // Clients
  { id: "my-packages", label: "My packages", group: "Studio", roles: ["client"], help: "Your packages: classes left, expiry dates and who you share them with." },
  { id: "rewards", label: "Rewards", group: "Studio", roles: ["client"], feature: "loyalty", help: "Your points and the rewards you can swap them for." },
  { id: "refer", label: "Refer a friend", group: "Studio", roles: ["client"], feature: "referrals", help: "Your referral link and the rewards you've earned." },
  { id: "client-shop", label: "Shop", group: "Studio", roles: ["client"], feature: ["shop", "giftCards"], help: "Products and gift cards, and your studio credit." },
  { id: "my-feedback", label: "Feedback", group: "Studio", roles: ["client"], help: "Tell the studio what's working and what isn't." },
  { id: "health", label: "Injuries & conditions", group: "Account", roles: ["client"], help: "Let your instructors know about an injury, pregnancy or condition, and mark it resolved when you're better." },
  { id: "profile", label: "Profile & privacy", group: "Account", roles: ["client"], help: "Your details, your waiver and who can see you on class lists." },
  { id: "preferences", label: "Preferences", group: "Account", roles: ["owner", "admin", "front_desk", "instructor", "client"], help: "Appearance (light or dark) and other personal settings." },
] as const;
