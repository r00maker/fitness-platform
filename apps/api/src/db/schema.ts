/**
 * Database schema. Every business table carries `org_id` so one studio can
 * never read or change another studio's data (multi-tenant isolation).
 * All timestamps are stored in UTC (`timestamptz`); local times are worked out
 * from each location's time zone.
 */
import type { AppTheme } from "@studio/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  bigserial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  date,
  time,
  customType,
} from "drizzle-orm/pg-core";
import {
  ATTENDANCE,
  FEE_STATUSES,
  FEE_TYPES,
  HEALTH_CATEGORIES,
  HEALTH_NOTE_STATUSES,
  THEMES,
  BOOKING_PAYMENTS,
  PACKAGE_KINDS,
  PACKAGE_LEDGER_REASONS,
  PACKAGE_STARTS,
  PAY_HEADCOUNTS,
  PAY_PERIODS,
  PAY_RATE_TYPES,
  SHARING_MODES,
  VALIDITY_UNITS,
  type PayTier,
  type ClassTypeKind,
  type CancelledVia,
  type WaitlistModeSetting,
  type FeedbackCategory,
  type FeedbackStatus,
  EXTENSION_ATTACHMENT,
  EXTENSION_FEE_MODES,
  EXTENSION_MODES,
  EXTENSION_STATUSES,
  FILE_PURPOSES,
  ORDER_STATUSES,
  PACKAGE_BILLING,
  ROLLOVER_MODES,
  EARLY_CANCEL_FEE_MODES,
  WAIVER_METHODS,
  MEMBER_SOURCES,
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  NOTIFICATION_CHANNELS,
  REFUND_METHODS,
  ROLES,
  SESSION_STATUSES,
  SUB_APPROVAL_MODES,
  SUB_REQUEST_STATUSES,
  WAITLIST_MODES,
  WAITLIST_STATUSES,
  ACQUISITION_CHANNELS,
  CAMPAIGN_STATUSES,
  EMAIL_PURPOSES,
  GIFT_CARD_STATUSES,
  BANNER_PLACEMENTS,
  BANNER_LINKS,
  type EmailDesign,
  type JourneyDefinition,
  type Reward,
  type SegmentDefinition,
} from "@studio/shared";
import type { AgentDefinition, InvoiceSettingsInput, InvoiceSource, InvoiceStatus, PaymentMethod } from "@studio/shared";

export const roleEnum = pgEnum("role", ROLES);
export const sessionStatusEnum = pgEnum("session_status", SESSION_STATUSES);
export const bookingStatusEnum = pgEnum("booking_status", BOOKING_STATUSES);
export const bookingSourceEnum = pgEnum("booking_source", BOOKING_SOURCES);
export const attendanceEnum = pgEnum("attendance", ATTENDANCE);
export const waitlistModeEnum = pgEnum("waitlist_mode", WAITLIST_MODES);
export const waitlistStatusEnum = pgEnum("waitlist_status", WAITLIST_STATUSES);
export const subApprovalEnum = pgEnum("sub_approval_mode", SUB_APPROVAL_MODES);
export const subStatusEnum = pgEnum("sub_request_status", SUB_REQUEST_STATUSES);
export const refundMethodEnum = pgEnum("refund_method", REFUND_METHODS);
export const channelEnum = pgEnum("notification_channel", NOTIFICATION_CHANNELS);
export const memberSourceEnum = pgEnum("member_source", MEMBER_SOURCES);
export const feeTypeEnum = pgEnum("fee_type", FEE_TYPES);
export const feeStatusEnum = pgEnum("fee_status", FEE_STATUSES);
export const waiverMethodEnum = pgEnum("waiver_method", WAIVER_METHODS);
export const healthCategoryEnum = pgEnum("health_category", HEALTH_CATEGORIES);
export const healthNoteStatusEnum = pgEnum("health_note_status", HEALTH_NOTE_STATUSES);
export const themeEnum = pgEnum("theme", THEMES);
export const packageKindEnum = pgEnum("package_kind", PACKAGE_KINDS);
export const validityUnitEnum = pgEnum("validity_unit", VALIDITY_UNITS);
export const packageStartEnum = pgEnum("package_start", PACKAGE_STARTS);
export const sharingModeEnum = pgEnum("sharing_mode", SHARING_MODES);
export const ledgerReasonEnum = pgEnum("package_ledger_reason", PACKAGE_LEDGER_REASONS);
export const bookingPaymentEnum = pgEnum("booking_payment", BOOKING_PAYMENTS);
export const payRateTypeEnum = pgEnum("pay_rate_type", PAY_RATE_TYPES);
export const payPeriodEnum = pgEnum("pay_period", PAY_PERIODS);
export const payHeadcountEnum = pgEnum("pay_headcount", PAY_HEADCOUNTS);
export const packageBillingEnum = pgEnum("package_billing", PACKAGE_BILLING);
export const extensionModeEnum = pgEnum("extension_mode", EXTENSION_MODES);
export const extensionAttachmentEnum = pgEnum("extension_attachment", EXTENSION_ATTACHMENT);
export const extensionFeeModeEnum = pgEnum("extension_fee_mode", EXTENSION_FEE_MODES);
export const extensionStatusEnum = pgEnum("extension_status", EXTENSION_STATUSES);
export const rolloverModeEnum = pgEnum("rollover_mode", ROLLOVER_MODES);
export const filePurposeEnum = pgEnum("file_purpose", FILE_PURPOSES);
export const orderStatusEnum = pgEnum("order_status", ORDER_STATUSES);
export const earlyCancelFeeModeEnum = pgEnum("early_cancel_fee_mode", EARLY_CANCEL_FEE_MODES);
const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
export const notificationStatusEnum = pgEnum("notification_status", ["pending", "sent", "failed"]);
export const acquisitionEnum = pgEnum("acquisition_channel", ACQUISITION_CHANNELS);
export const emailPurposeEnum = pgEnum("email_purpose", EMAIL_PURPOSES);
export const campaignStatusEnum = pgEnum("campaign_status", CAMPAIGN_STATUSES);
export const journeyStatusEnum = pgEnum("journey_status", ["draft", "live", "paused"]);
export const enrollmentStatusEnum = pgEnum("enrollment_status", ["active", "completed", "exited"]);
export const giftCardStatusEnum = pgEnum("gift_card_status", GIFT_CARD_STATUSES);
export const creditReasonEnum = pgEnum("credit_reason", ["granted", "used", "returned", "expired", "adjusted"]);
export const creditSourceEnum = pgEnum("credit_source", ["gift_card", "referral", "journey", "studio", "loyalty"]);
export const referralStatusEnum = pgEnum("referral_status", ["pending", "rewarded", "capped", "expired", "void"]);
export const orderKindEnum = pgEnum("order_kind", ["package", "gift_card", "product"]);
export const bannerPlacementEnum = pgEnum("banner_placement", BANNER_PLACEMENTS);
export const bannerLinkEnum = pgEnum("banner_link", BANNER_LINKS);

const pk = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const ts = (name: string) => timestamp(name, { withTimezone: true });

// ---------------------------------------------------------------------------
// Studios, people and access
// ---------------------------------------------------------------------------
export const organizations = pgTable("organizations", {
  id: pk(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("UTC"),
  substituteApproval: subApprovalEnum("substitute_approval").notNull().default("manual"),
  /** Clients are asked to review classes they came to. */
  reviewsEnabled: boolean("reviews_enabled").notNull().default(true),
  /** The studio's Google "write a review" link, offered to everyone after they review in the app. */
  googleReviewUrl: text("google_review_url"),
  /** Celebration pop-ups for staff (fortnightly recaps and milestones), and whether recaps use AI. */
  celebrationsEnabled: boolean("celebrations_enabled").notNull().default(true),
  aiRecaps: boolean("ai_recaps").notNull().default(true),
  /** Which waitlist choices clients get: both, or always automatic / always "ask me first". */
  waitlistModes: text("waitlist_modes").$type<WaitlistModeSetting>().notNull().default("both"),
  waitlistHoldMinutes: integer("waitlist_hold_minutes").notNull().default(10),
  waitlistExpiryOptionsHours: integer("waitlist_expiry_options_hours")
    .array()
    .notNull()
    .default(sql`'{5,3,1}'::integer[]`),
  lateCancelWindowHours: integer("late_cancel_window_hours").notNull().default(12),
  notifyClientsOnInstructorChange: boolean("notify_clients_on_instructor_change").notNull().default(true),
  /** Off by default: most of Southeast Asia has no daylight saving, so a fixed offset is used. */
  observesDaylightSaving: boolean("observes_daylight_saving").notNull().default(false),
  // Booking rules
  /** Calendar days before the class date that booking opens (at local midnight). */
  bookingOpensDaysBefore: integer("booking_opens_days_before").notNull().default(14),
  bookingClosesMinutesBefore: integer("booking_closes_minutes_before").notNull().default(60),
  /** Null = unlimited (the default). */
  weeklyBookingLimit: integer("weekly_booking_limit"),
  currency: text("currency").notNull().default("SGD"),
  lateCancelFeeEnabled: boolean("late_cancel_fee_enabled").notNull().default(false),
  lateCancelFeeCents: integer("late_cancel_fee_cents").notNull().default(0),
  noShowFeeEnabled: boolean("no_show_fee_enabled").notNull().default(false),
  noShowFeeCents: integer("no_show_fee_cents").notNull().default(0),
  // Waivers
  /** Business details from the welcome form (for invoices, receipts and the studio's profile). */
  legalName: text("legal_name"),
  /** Singapore Unique Entity Number, or the business registration number elsewhere. */
  uen: text("uen"),
  /** Set when GST-registered: shown on invoices and receipts. */
  gstNumber: text("gst_number"),
  address: text("address"),
  phone: text("phone"),
  website: text("website"),
  instagram: text("instagram"),
  // Booking on the web: the public booking page (<app>/s/<slug>) and the website widget.
  slug: text("slug").unique(),
  bookingPageEnabled: boolean("booking_page_enabled").notNull().default(true),
  bookingIntro: text("booking_intro"),
  bookingAccent: text("booking_accent"),
  // Online payments (Stripe Connect: the studio's own Stripe account; it's the seller).
  stripeAccountId: text("stripe_account_id").unique(),
  stripeChargesEnabled: boolean("stripe_charges_enabled").notNull().default(false),
  stripePayoutsEnabled: boolean("stripe_payouts_enabled").notNull().default(false),
  stripeDetailsSubmitted: boolean("stripe_details_submitted").notNull().default(false),
  /** What Stripe still needs from the studio (field names, shown as a count and a link). */
  stripeRequirements: text("stripe_requirements").array().notNull().default(sql`'{}'::text[]`),
  stripeDisabledReason: text("stripe_disabled_reason"),
  onlinePayments: boolean("online_payments").notNull().default(true),
  payAtDesk: boolean("pay_at_desk").notNull().default(true),
  /** Add the processing fee for cards and GrabPay (never PayNow). */
  passOnFees: boolean("pass_on_fees").notNull().default(false),
  cardFeeBps: integer("card_fee_bps").notNull().default(340),
  cardFeeFixedCents: integer("card_fee_fixed_cents").notNull().default(50),
  grabpayFeeBps: integer("grabpay_fee_bps").notNull().default(330),
  waiverRequired: boolean("waiver_required").notNull().default(true),
  /** The studio's own wording. Null = a short standard waiver is shown until the studio adds theirs. */
  waiverText: text("waiver_text"),
  /** Goes up by one each time the wording changes, so each signature records which version was signed. */
  waiverVersion: integer("waiver_version").notNull().default(1),
  /** Studio-wide switch for choosing a spot when booking (rooms also need named spots). */
  spotBookingEnabled: boolean("spot_booking_enabled").notNull().default(true),
  /** Clients need a package that covers the class to book it (off = book now, pay at the studio). */
  clientsNeedPackage: boolean("clients_need_package").notNull().default(true),
  /** Staff may book someone without a package that covers it (as "pay at studio"). Off = a package (or complimentary) is always needed. */
  allowBookingWithoutPackage: boolean("allow_booking_without_package").notNull().default(true),
  /**
   * Members can book classes in their membership's next period before it renews. The class is held
   * and taken from that period's classes when it renews, so members aren't stuck waiting while
   * pack holders book ahead.
   */
  membersBookAhead: boolean("members_book_ahead").notNull().default(true),
  // Payroll
  payPeriod: payPeriodEnum("pay_period").notNull().default("monthly"),
  /** Fortnightly pay: any date a pay fortnight starts on. */
  payPeriodAnchor: date("pay_period_anchor"),
  payHeadcount: payHeadcountEnum("pay_headcount").notNull().default("attended"),
  instructorsSeeOwnPay: boolean("instructors_see_own_pay").notNull().default(true),
  // Package extensions and rollovers
  extensionMode: extensionModeEnum("extension_mode").notNull().default("review"),
  extensionAutoDays: integer("extension_auto_days").notNull().default(14),
  extensionMaxDays: integer("extension_max_days").notNull().default(60),
  extensionAttachment: extensionAttachmentEnum("extension_attachment").notNull().default("optional"),
  extensionFeeMode: extensionFeeModeEnum("extension_fee_mode").notNull().default("free"),
  extensionFeeCents: integer("extension_fee_cents").notNull().default(0),
  rolloverMode: rolloverModeEnum("rollover_mode").notNull().default("off"),
  rolloverMaxCredits: integer("rollover_max_credits"),
  rolloverWithinDays: integer("rollover_within_days").notNull().default(30),
  // Loyalty
  loyaltyEnabled: boolean("loyalty_enabled").notNull().default(false),
  loyaltyName: text("loyalty_name").notNull().default("Point"),
  loyaltyNamePlural: text("loyalty_name_plural").notNull().default("Points"),
  loyaltyEarn: text("loyalty_earn").notNull().default("classes"),
  loyaltyPointsPerClass: integer("loyalty_points_per_class").notNull().default(10),
  loyaltyPointsPerUnit: integer("loyalty_points_per_unit").notNull().default(1),
  loyaltyExpiry: text("loyalty_expiry").notNull().default("inactivity"),
  loyaltyExpiryMonths: integer("loyalty_expiry_months").notNull().default(12),
  loyaltyIncludeClasspass: boolean("loyalty_include_classpass").notNull().default(false),
  /** When several banners show in the same place, each stays this long before the next. */
  bannerRotateSeconds: integer("banner_rotate_seconds").notNull().default(6),
  // Gift cards
  giftCardsEnabled: boolean("gift_cards_enabled").notNull().default(false),
  giftCardAmounts: integer("gift_card_amounts").array().notNull().default(sql`'{5000,10000,20000}'::integer[]`),
  giftCardCustomMinCents: integer("gift_card_custom_min_cents"),
  giftCardCustomMaxCents: integer("gift_card_custom_max_cents"),
  /** How long a gift card can be used once it's given (or kept). */
  giftCardValidityDays: integer("gift_card_validity_days").notNull().default(365),
  /** How long a bought gift card can wait to be given before it's added to the buyer's own credit. */
  giftCardGiveWithinDays: integer("gift_card_give_within_days").notNull().default(90),
  // Referrals
  referralsEnabled: boolean("referrals_enabled").notNull().default(false),
  /** Pause every agent at once (each agent can also be switched off on its own). */
  agentsPaused: boolean("agents_paused").notNull().default(false),
  /** Features the studio has switched off (see FEATURES in @studio/shared). Features with their own setting aren't listed here. */
  featuresOff: text("features_off").array().notNull().default(sql`'{}'::text[]`),
  /** Setup by studio type: the kind of studio chosen (independent, boutique, multi) and when. */
  studioType: text("studio_type").$type<"independent" | "boutique" | "multi">(),
  setupDoneAt: ts("setup_done_at"),
  /** The plan our staff set (see PLAN_INFO in @studio/shared). Studios from before plans keep everything (signature). */
  plan: text("plan").$type<"essentials" | "growth" | "signature">().notNull().default("signature"),
  /** Growth only: the branded app add-on. Signature always includes the app. */
  brandedApp: boolean("branded_app").notNull().default(false),
  /**
   * The free trial (see trial.ts in shared). `trialKind` is set while the studio is on a trial or
   * was on one: "new" (a real studio, with limits) or "existing" (a test studio with sample data).
   */
  trialKind: text("trial_kind").$type<"new" | "existing">(),
  /** A studio of sample data to look around in (sample-studio.ts): nothing is ever sent to anyone. */
  isSample: boolean("is_sample").notNull().default(false),
  trialStartedAt: ts("trial_started_at"),
  trialEndsAt: ts("trial_ends_at"),
  /** When they started paying (or our team converted it); the limits lift then. */
  trialConvertedAt: ts("trial_converted_at"),
  /** The owner asked to start their plan (our team follows up and turns payments on). */
  trialPlanRequest: jsonb("trial_plan_request").$type<{ plan: string; brandedApp: boolean; note: string | null; at: string; by: string }>(),
  trialTermsVersion: text("trial_terms_version"),
  /** The client app's look (colours, typefaces, corners, celebrations, milestones). Used with the branded app. */
  appTheme: jsonb("app_theme").$type<Partial<AppTheme>>(),
  /** Where the studio is with us (HQ): onboarding, live, paused or cancelled. Studios from before HQ are live. */
  lifecycle: text("lifecycle").$type<"onboarding" | "live" | "paused" | "cancelled">().notNull().default("live"),
  referralQualify: text("referral_qualify").notNull().default("classes_attended"),
  referralQualifyValue: integer("referral_qualify_value").notNull().default(3),
  referralQualifyWithinDays: integer("referral_qualify_within_days").notNull().default(60),
  referrerReward: jsonb("referrer_reward").$type<Reward>().notNull().default({ type: "free_classes", classes: 1, validDays: 60 }),
  refereeReward: jsonb("referee_reward").$type<Reward | null>(),
  referralCodeWindowDays: integer("referral_code_window_days").notNull().default(7),
  referralMonthlyCap: integer("referral_monthly_cap"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A person. One login can belong to several studios via memberships. */
export const users = pgTable(
  "users",
  {
    id: pk(),
    email: text("email").notNull(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    phone: text("phone"),
    /** Profile photo, stored in private file storage and served through short-lived links. */
    photoUrl: text("photo_url"),
    /** Light/dark colours, kept on the account so web and mobile match. */
    theme: themeEnum("theme").notNull().default("system"),
    /**
     * The sign-in provider's id for this person, when it isn't the same as ours: accounts made
     * before the person first signed in (an owner set up by our team, staff a studio added, a
     * client added at the desk). Linked on their first sign-in with that confirmed email.
     */
    authSubject: uuid("auth_subject").unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_lower_uq").on(sql`lower(${t.email})`)],
);

/**
 * A staff member who's been added but hasn't set their password yet. The email link carries a
 * random token; only its hash is stored. Links last 7 days and can be re-sent.
 */
export const staffInvites = pgTable(
  "staff_invites",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: roleEnum("role").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: ts("expires_at").notNull(),
    acceptedAt: ts("accepted_at"),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("staff_invites_token_uq").on(t.tokenHash), index("staff_invites_org_idx").on(t.orgId, t.userId)],
);

export const memberships = pgTable(
  "memberships",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: roleEnum("role").notNull(),
    active: boolean("active").notNull().default(true),
    /** Clients only: direct studio member, or booked in through ClassPass (integration to come). */
    source: memberSourceEnum("source").notNull().default("direct"),
    /** Clients only: whether other members can see them on class lists. */
    showInAttendeeList: boolean("show_in_attendee_list").notNull().default(true),
    /** Clients only: agreed to marketing emails / pushes (never assumed; off until they say yes). */
    marketingEmail: boolean("marketing_email").notNull().default(false),
    marketingPush: boolean("marketing_push").notNull().default(false),
    marketingWhatsapp: boolean("marketing_whatsapp").notNull().default(false),
    marketingConsentAt: ts("marketing_consent_at"),
    /** Secret for the unsubscribe link in marketing emails. */
    unsubscribeToken: text("unsubscribe_token").notNull().default(sql`replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')`),
    referralCode: text("referral_code"),
    acquisition: acquisitionEnum("acquisition").notNull().default("direct"),
    /** Loyalty: last time they came to a class, earned or redeemed (for "expire after a stretch without visits"). */
    loyaltyActiveAt: ts("loyalty_active_at"),
    /** Loyalty: when we last warned them their points were about to expire. */
    loyaltyWarnedAt: ts("loyalty_warned_at"),
    attribution: jsonb("attribution").$type<Record<string, string>>(),
    /** Clients: no review pop-ups until then (they chose "don't ask me for N weeks" with a review). */
    reviewSnoozeUntil: ts("review_snooze_until"),
    /** Staff: turned off celebration pop-ups for themselves. */
    celebrationsOff: boolean("celebrations_off").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("memberships_org_user_uq").on(t.orgId, t.userId),
    uniqueIndex("memberships_unsubscribe_uq").on(t.unsubscribeToken),
    uniqueIndex("memberships_referral_code_uq").on(t.orgId, t.referralCode).where(sql`${t.referralCode} is not null`),
  ],
);

export const pushTokens = pgTable(
  "push_tokens",
  {
    id: pk(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    platform: text("platform").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("push_tokens_token_uq").on(t.token)],
);

// ---------------------------------------------------------------------------
// Places and class definitions
// ---------------------------------------------------------------------------
export const locations = pgTable("locations", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  timezone: text("timezone").notNull(),
  address: text("address"),
  archivedAt: ts("archived_at"),
  createdAt: createdAt(),
});

export const rooms = pgTable("rooms", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  locationId: uuid("location_id").notNull().references(() => locations.id),
  name: text("name").notNull(),
  capacity: integer("capacity"),
  /** Named spots ("Reformer 1", "Bike 12"…). When set, clients pick a spot when booking. */
  spotLabels: text("spot_labels").array(),
  /** Spots per row in the booking screen's room layout (null = worked out automatically). */
  spotColumns: integer("spot_columns"),
  archivedAt: ts("archived_at"),
  createdAt: createdAt(),
});

export const classTypes = pgTable("class_types", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  color: text("color").notNull(),
  defaultDurationMinutes: integer("default_duration_minutes"),
  /** "class" (public schedule, clients book) or "appointment" (private: hidden, the studio books the client in). */
  kind: text("kind").$type<ClassTypeKind>().notNull().default("class"),
  archivedAt: ts("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Who can teach (and cover) each class type. Empty = anyone who teaches. */
export const classTypeInstructors = pgTable(
  "class_type_instructors",
  {
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    classTypeId: uuid("class_type_id").notNull().references(() => classTypes.id, { onDelete: "cascade" }),
    instructorId: uuid("instructor_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("class_type_instructor_uq").on(t.classTypeId, t.instructorId)],
);

// ---------------------------------------------------------------------------
// Packages
// ---------------------------------------------------------------------------
/**
 * Uploaded files (package photos, extension attachments). Kept in the database for now,
 * size-limited and type-checked; they can move to object storage later behind the same API.
 */
export const files = pgTable(
  "files",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    uploadedBy: uuid("uploaded_by").notNull().references(() => users.id, { onDelete: "cascade" }),
    purpose: filePurposeEnum("purpose").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    data: bytea("data").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("files_org_idx").on(t.orgId)],
);

/** Groups on the buying page ("Class packs", "Memberships", "Intro offers"…). */
export const packageCategories = pgTable("package_categories", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
});

/** A package the studio sells (its terms). Changes reach packages already sold only if the admin chooses. */
export const packagePlans = pgTable("package_plans", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  photoFileId: uuid("photo_file_id").references(() => files.id, { onDelete: "set null" }),
  categoryId: uuid("category_id").references(() => packageCategories.id, { onDelete: "set null" }),
  /** Position within its category on the buying page. */
  sortOrder: integer("sort_order").notNull().default(0),
  billing: packageBillingEnum("billing").notNull().default("one_time"),
  rolloverCap: integer("rollover_cap"),
  commitmentCycles: integer("commitment_cycles"),
  earlyCancelFeeMode: earlyCancelFeeModeEnum("early_cancel_fee_mode").notNull().default("none"),
  earlyCancelFeeCents: integer("early_cancel_fee_cents"),
  /** Hidden and no longer sold; packages already sold keep working. */
  archivedAt: ts("archived_at"),
  kind: packageKindEnum("kind").notNull(),
  credits: integer("credits"),
  priceCents: integer("price_cents").notNull().default(0),
  validityValue: integer("validity_value"),
  validityUnit: validityUnitEnum("validity_unit"),
  startsOn: packageStartEnum("starts_on").notNull().default("purchase"),
  activateWithinDays: integer("activate_within_days"),
  maxUsers: integer("max_users").notNull().default(1),
  sharingMode: sharingModeEnum("sharing_mode"),
  weeklyLimit: integer("weekly_limit"),
  /** Empty = every class. */
  classTypeIds: uuid("class_type_ids").array().notNull().default(sql`'{}'::uuid[]`),
  onSale: boolean("on_sale").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A package a client owns: a copy of the terms at the time it was sold, plus its balance and dates. */
export const clientPackages = pgTable(
  "client_packages",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    planId: uuid("plan_id").references(() => packagePlans.id),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: packageKindEnum("kind").notNull(),
    creditsTotal: integer("credits_total"),
    /** Credit packs: classes left for everyone sharing it. Null for unlimited. */
    creditsLeft: integer("credits_left"),
    validityValue: integer("validity_value"),
    validityUnit: validityUnitEnum("validity_unit"),
    startsOn: packageStartEnum("starts_on").notNull(),
    /** Countdown starts at the first booking: it expires if nothing is booked by then. */
    activateBy: ts("activate_by"),
    /**
     * One-time packages start on the day of the earliest class booked with them. For packages that
     * start "when it's bought", this is the start set at sale (purchase or the chosen date): booking an
     * earlier class moves the start back, and cancelling that class moves it forward again, never past this.
     */
    plannedStartAt: ts("planned_start_at"),
    startedAt: ts("started_at"),
    /** First moment it can no longer be used. Null = never expires (or not started yet). */
    expiresAt: ts("expires_at"),
    /** Days added beyond the validity (extensions, admin changes), kept when the start moves. */
    extraDays: integer("extra_days").notNull().default(0),
    maxUsers: integer("max_users").notNull().default(1),
    sharingMode: sharingModeEnum("sharing_mode"),
    weeklyLimit: integer("weekly_limit"),
    classTypeIds: uuid("class_type_ids").array().notNull().default(sql`'{}'::uuid[]`),
    billing: packageBillingEnum("billing").notNull().default("one_time"),
    rolloverCap: integer("rollover_cap"),
    commitmentCycles: integer("commitment_cycles"),
    /** Recurring: classes each period gives. */
    creditsPerCycle: integer("credits_per_cycle"),
    /** Recurring: which period it's in (1 = the first). */
    cycle: integer("cycle").notNull().default(1),
    /** Recurring: set when it's been stopped; it ends at the end of the current period (or minimum term). */
    stopsRenewingAt: ts("stops_renewing_at"),
    /** Stopped during the minimum term with the early cancellation fee: ends at the end of the current period. */
    endsEarly: boolean("ends_early").notNull().default(false),
    /** The early cancellation terms agreed at purchase. */
    earlyCancelFeeMode: earlyCancelFeeModeEnum("early_cancel_fee_mode").notNull().default("none"),
    earlyCancelFeeCents: integer("early_cancel_fee_cents"),
    pricePaidCents: integer("price_paid_cents").notNull().default(0),
    /**
     * Recurring memberships whose renewal payment failed are held: they can't be used to book.
     * The card is tried twice more over 7 days; if both fail, the membership is forfeited.
     */
    paymentHeldAt: ts("payment_held_at"),
    paymentRetries: integer("payment_retries").notNull().default(0),
    nextPaymentRetryAt: ts("next_payment_retry_at"),
    forfeitedAt: ts("forfeited_at"),
    currency: text("currency").notNull(),
    soldBy: uuid("sold_by").references(() => users.id),
    note: text("note"),
    purchasedAt: ts("purchased_at").notNull().defaultNow(),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("client_packages_owner_idx").on(t.orgId, t.ownerId), check("client_packages_credits_ok", sql`${t.creditsLeft} is null or ${t.creditsLeft} >= 0`)],
);

/** Everyone who can use a package, the buyer included. `allocatedCredits` = their own share left (allocated sharing only). */
export const clientPackageMembers = pgTable(
  "client_package_members",
  {
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    packageId: uuid("package_id").notNull().references(() => clientPackages.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    allocatedCredits: integer("allocated_credits"),
    addedBy: uuid("added_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("package_member_uq").on(t.packageId, t.userId), index("package_member_user_idx").on(t.orgId, t.userId), check("package_member_alloc_ok", sql`${t.allocatedCredits} is null or ${t.allocatedCredits} >= 0`)],
);

/** Every change to a package's credits, so staff and clients can see where each class went. */
export const packageLedger = pgTable(
  "package_ledger",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    packageId: uuid("package_id").notNull().references(() => clientPackages.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id),
    bookingId: uuid("booking_id"),
    change: integer("change").notNull(),
    reason: ledgerReasonEnum("reason").notNull(),
    note: text("note"),
    details: jsonb("details").$type<Record<string, unknown>>(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("package_ledger_pkg_idx").on(t.packageId, t.createdAt)],
);

export const classTemplates = pgTable("class_templates", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  classTypeId: uuid("class_type_id").notNull().references(() => classTypes.id),
  locationId: uuid("location_id").notNull().references(() => locations.id),
  roomId: uuid("room_id").references(() => rooms.id),
  instructorId: uuid("instructor_id").references(() => users.id),
  capacity: integer("capacity").notNull(),
  durationMinutes: integer("duration_minutes").notNull(),
  /** Default local start time, e.g. 07:30 */
  startTime: time("start_time"),
  waitlistEnabled: boolean("waitlist_enabled").notNull().default(true),
  waitlistCapacity: integer("waitlist_capacity"),
  classpassEnabled: boolean("classpass_enabled").notNull().default(false),
  classpassSpots: integer("classpass_spots"),
  /** Auto-cancel when fewer than autoCancelMin are booked autoCancelHours before the start (both null = off). */
  autoCancelHours: integer("auto_cancel_hours"),
  autoCancelMin: integer("auto_cancel_min"),
  archivedAt: ts("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------------
/** A recurring rule ("every Mon & Wed at 07:00"). It generates sessions. */
export const classSeries = pgTable("class_series", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  templateId: uuid("template_id").references(() => classTemplates.id),
  classTypeId: uuid("class_type_id").notNull().references(() => classTypes.id),
  locationId: uuid("location_id").notNull().references(() => locations.id),
  roomId: uuid("room_id").references(() => rooms.id),
  instructorId: uuid("instructor_id").references(() => users.id),
  capacity: integer("capacity").notNull(),
  durationMinutes: integer("duration_minutes").notNull(),
  waitlistEnabled: boolean("waitlist_enabled").notNull(),
  waitlistCapacity: integer("waitlist_capacity"),
  startTime: time("start_time").notNull(),
  daysOfWeek: smallint("days_of_week").array().notNull(),
  everyNWeeks: smallint("every_n_weeks").notNull().default(1),
  startDate: date("start_date").notNull(),
  endDate: date("end_date"),
  occurrences: integer("occurrences"),
  classpassEnabled: boolean("classpass_enabled").notNull().default(false),
  classpassSpots: integer("classpass_spots"),
  autoCancelHours: integer("auto_cancel_hours"),
  autoCancelMin: integer("auto_cancel_min"),
  /** Appointments: clients booked into every session the series makes. */
  clientIds: uuid("client_ids").array().notNull().default(sql`'{}'::uuid[]`),
  notes: text("notes"),
  /** Who set it up: repeating appointments book clients in on their behalf as new dates are added. */
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  /** Sessions have been generated up to (and including) this local date. */
  generatedThrough: date("generated_through"),
  endedAt: ts("ended_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** One class on the calendar. */
export const classSessions = pgTable(
  "class_sessions",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    seriesId: uuid("series_id").references(() => classSeries.id),
    templateId: uuid("template_id").references(() => classTemplates.id),
    classTypeId: uuid("class_type_id").notNull().references(() => classTypes.id),
    locationId: uuid("location_id").notNull().references(() => locations.id),
    roomId: uuid("room_id").references(() => rooms.id),
    instructorId: uuid("instructor_id").references(() => users.id),
    /** Set when the instructor is covering: who usually teaches this class. */
    coverForInstructorId: uuid("cover_for_instructor_id").references(() => users.id),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    capacity: integer("capacity").notNull(),
    waitlistEnabled: boolean("waitlist_enabled").notNull().default(true),
    waitlistCapacity: integer("waitlist_capacity"),
    status: sessionStatusEnum("status").notNull().default("scheduled"),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
    notes: text("notes"),
    /** True once this occurrence was edited on its own, so series-wide edits skip it. */
    detachedFromSeries: boolean("detached_from_series").notNull().default(false),
    /** ClassPass clients can book this class, up to classpassSpots of them. Unused ClassPass spots stay open to members. */
    classpassEnabled: boolean("classpass_enabled").notNull().default(false),
    classpassSpots: integer("classpass_spots"),
    /** Auto-cancel: checked once, at autoCancelHours before the start. */
    autoCancelHours: integer("auto_cancel_hours"),
    autoCancelMin: integer("auto_cancel_min"),
    autoCancelCheckedAt: ts("auto_cancel_checked_at"),
    /** Cancelled by the auto-cancel rule rather than by a person. */
    autoCancelled: boolean("auto_cancelled").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("sessions_org_start_idx").on(t.orgId, t.startsAt),
    index("sessions_instructor_start_idx").on(t.instructorId, t.startsAt),
    index("sessions_series_idx").on(t.seriesId, t.startsAt),
    check("sessions_end_after_start", sql`${t.endsAt} > ${t.startsAt}`),
    check("sessions_capacity_positive", sql`${t.capacity} > 0`),
  ],
);

/**
 * Days the studio is closed (holidays, renovations). Recurring classes skip these dates.
 * Dates are local to each location; no location means every location.
 */
export const closures = pgTable(
  "closures",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    /** Optional note shown to clients on the schedule and in the email, e.g. "Back on Monday!". */
    message: text("message"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("closures_org_dates_idx").on(t.orgId, t.endDate), check("closures_end_after_start", sql`${t.endDate} >= ${t.startDate}`)],
);

export const bookings = pgTable(
  "bookings",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").notNull().references(() => classSessions.id),
    clientId: uuid("client_id").notNull().references(() => users.id),
    status: bookingStatusEnum("status").notNull().default("confirmed"),
    attendance: attendanceEnum("attendance").notNull().default("unmarked"),
    source: bookingSourceEnum("source").notNull(),
    /** 1-based spot number in rooms with spot selection. */
    spot: integer("spot"),
    /** How it's paid for, and the package used (if any). */
    payment: bookingPaymentEnum("payment").notNull().default("pay_later"),
    clientPackageId: uuid("client_package_id").references(() => clientPackages.id),
    /**
     * Memberships: booked ahead into this future period. The class is taken from that period's
     * classes when the membership renews (then this is cleared).
     */
    heldForPeriod: integer("held_for_period"),
    bookedBy: uuid("booked_by").references(() => users.id),
    cancelledAt: ts("cancelled_at"),
    /** Who cancelled it (the client themselves, or a member of staff). */
    cancelledBy: uuid("cancelled_by").references(() => users.id, { onDelete: "set null" }),
    /** How it was cancelled, for the class's Cancellations tab. Null for bookings cancelled before this was recorded. */
    cancelledVia: text("cancelled_via").$type<CancelledVia>(),
    /** The reason given, if any. Staff only. */
    cancelReason: text("cancel_reason"),
    /** The client skipped the review pop-up for this class (the next class asks again). */
    reviewSkippedAt: ts("review_skipped_at"),
    attendanceMarkedAt: ts("attendance_marked_at"),
    attendanceMarkedBy: uuid("attendance_marked_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // A client can only hold one active booking per class.
    uniqueIndex("bookings_one_active_per_client")
      .on(t.sessionId, t.clientId)
      .where(sql`${t.status} = 'confirmed'`),
    uniqueIndex("bookings_one_client_per_spot")
      .on(t.sessionId, t.spot)
      .where(sql`${t.status} = 'confirmed' and ${t.spot} is not null`),
    index("bookings_session_idx").on(t.sessionId),
    index("bookings_client_idx").on(t.clientId),
  ],
);

export const refunds = pgTable("refunds", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id),
  method: refundMethodEnum("method").notNull(),
  amountCents: integer("amount_cents"),
  reason: text("reason"),
  /** Reference from the payment provider once the payments module is connected. */
  providerRef: text("provider_ref"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
});

/** The studio's own client labels, e.g. "Injury: lower back", "VIP", "Prenatal". */
export const clientTags = pgTable(
  "client_tags",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull().default("#64748b"),
    /** Shown straight under the client's name on class lists; other tags sit under "More". */
    pinned: boolean("pinned").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("client_tags_name_uq").on(t.orgId, sql`lower(${t.name})`)],
);

export const clientTagAssignments = pgTable(
  "client_tag_assignments",
  {
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id").notNull().references(() => clientTags.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("client_tag_assignment_uq").on(t.clientId, t.tagId), index("client_tag_assignment_org_idx").on(t.orgId, t.clientId)],
);

/**
 * Completed waivers. Rows are never deleted: undoing one (admins only) sets
 * `revokedAt`, so there's always a record of who signed or marked what, and when.
 */
export const clientWaivers = pgTable(
  "client_waivers",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    method: waiverMethodEnum("method").notNull(),
    /** Signed in the app: the name the client typed, and the waiver version they agreed to. */
    signedName: text("signed_name"),
    waiverVersion: integer("waiver_version"),
    recordedBy: uuid("recorded_by").notNull().references(() => users.id),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
    revokedAt: ts("revoked_at"),
    revokedBy: uuid("revoked_by").references(() => users.id),
    revokeReason: text("revoke_reason"),
  },
  (t) => [uniqueIndex("client_waivers_one_active").on(t.orgId, t.clientId).where(sql`${t.revokedAt} is null`)],
);

/**
 * Injuries and conditions a client has told the studio about. Visible to the
 * client, studio staff and the instructors of classes they're booked into.
 * Resolved notes are hidden from instructors; clients can delete theirs entirely.
 */
export const clientHealthNotes = pgTable(
  "client_health_notes",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    category: healthCategoryEnum("category").notNull(),
    description: text("description").notNull(),
    status: healthNoteStatusEnum("status").notNull().default("active"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    /** When the client last said it's still current (or added/changed it). */
    reviewedAt: ts("reviewed_at").notNull().defaultNow(),
    resolvedAt: ts("resolved_at"),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("health_notes_client_idx").on(t.orgId, t.clientId, t.status)],
);

/**
 * Late-cancellation and no-show fees. Recorded as "pending" now and collected
 * once the payments module is connected. Waiving keeps the record for history.
 */
export const fees = pgTable(
  "fees",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id),
    /** The booking a late-cancel or no-show fee is for; null for package fees (e.g. extensions). */
    bookingId: uuid("booking_id").references(() => bookings.id),
    clientPackageId: uuid("client_package_id").references(() => clientPackages.id, { onDelete: "cascade" }),
    type: feeTypeEnum("type").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    status: feeStatusEnum("status").notNull().default("pending"),
    waivedBy: uuid("waived_by").references(() => users.id),
    waivedAt: ts("waived_at"),
    waivedReason: text("waived_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("fees_one_active_per_booking").on(t.bookingId, t.type).where(sql`${t.status} <> 'waived'`),
    index("fees_client_idx").on(t.clientId),
  ],
);

export const waitlistEntries = pgTable(
  "waitlist_entries",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").notNull().references(() => classSessions.id),
    clientId: uuid("client_id").notNull().references(() => users.id),
    mode: waitlistModeEnum("mode").notNull(),
    status: waitlistStatusEnum("status").notNull().default("waiting"),
    expiresHoursBeforeStart: integer("expires_hours_before_start"),
    /** When this entry stops being considered (class start minus the client's chosen cut-off). */
    expiresAt: ts("expires_at").notNull(),
    /** Manual mode: when the held spot is released to the next person. */
    offerExpiresAt: ts("offer_expires_at"),
    bookingId: uuid("booking_id").references(() => bookings.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("waitlist_one_active_per_client")
      .on(t.sessionId, t.clientId)
      .where(sql`${t.status} in ('waiting','offered')`),
    index("waitlist_queue_idx").on(t.sessionId, t.status, t.createdAt),
    index("waitlist_offer_expiry_idx").on(t.offerExpiresAt).where(sql`${t.status} = 'offered'`),
    index("waitlist_expiry_idx").on(t.expiresAt).where(sql`${t.status} = 'waiting'`),
  ],
);

export const substituteRequests = pgTable(
  "substitute_requests",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").notNull().references(() => classSessions.id),
    requestedBy: uuid("requested_by").notNull().references(() => users.id),
    originalInstructorId: uuid("original_instructor_id").references(() => users.id),
    reason: text("reason"),
    approvalMode: subApprovalEnum("approval_mode").notNull(),
    status: subStatusEnum("status").notNull().default("open"),
    /** Empty array = every active instructor was asked. */
    invitedInstructorIds: uuid("invited_instructor_ids").array().notNull().default(sql`'{}'::uuid[]`),
    filledBy: uuid("filled_by").references(() => users.id),
    resolvedAt: ts("resolved_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("sub_one_open_per_session")
      .on(t.sessionId)
      .where(sql`${t.status} in ('open','awaiting_approval')`),
  ],
);

export const substituteResponses = pgTable(
  "substitute_responses",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    requestId: uuid("request_id").notNull().references(() => substituteRequests.id, { onDelete: "cascade" }),
    instructorId: uuid("instructor_id").notNull().references(() => users.id),
    accepted: boolean("accepted").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sub_response_once").on(t.requestId, t.instructorId)],
);

/** A client asking for more time on a package. */
export const packageExtensionRequests = pgTable(
  "package_extension_requests",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    packageId: uuid("package_id").notNull().references(() => clientPackages.id, { onDelete: "cascade" }),
    requestedBy: uuid("requested_by").notNull().references(() => users.id, { onDelete: "cascade" }),
    days: integer("days").notNull(),
    reason: text("reason").notNull(),
    attachmentFileId: uuid("attachment_file_id").references(() => files.id, { onDelete: "set null" }),
    status: extensionStatusEnum("status").notNull().default("pending"),
    autoApproved: boolean("auto_approved").notNull().default(false),
    daysGranted: integer("days_granted"),
    feeCents: integer("fee_cents"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: ts("decided_at"),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
  },
  (t) => [
    index("extension_requests_org_idx").on(t.orgId, t.status),
    uniqueIndex("extension_one_pending").on(t.packageId).where(sql`${t.status} = 'pending'`),
  ],
);

/**
 * Checkout: a client's order for a package. It becomes a package once paid (by the payment
 * provider, when connected, or marked paid at the desk by an admin).
 */
export const orders = pgTable(
  "orders",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    planId: uuid("plan_id").references(() => packagePlans.id, { onDelete: "set null" }),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    status: orderStatusEnum("status").notNull().default("pending"),
    startDate: date("start_date"),
    rolloverFromPackageId: uuid("rollover_from_package_id").references(() => clientPackages.id, { onDelete: "set null" }),
    clientPackageId: uuid("client_package_id").references(() => clientPackages.id, { onDelete: "set null" }),
    provider: text("provider"),
    providerRef: text("provider_ref"),
    paidAt: ts("paid_at"),
    kind: orderKindEnum("kind").notNull().default("package"),
    giftCardId: uuid("gift_card_id"),
    /** Price before discounts and credit; amountCents is what's left to pay. */
    subtotalCents: integer("subtotal_cents"),
    discountCents: integer("discount_cents").notNull().default(0),
    creditCents: integer("credit_cents").notNull().default(0),
    voucherId: uuid("voucher_id"),
    /** Shop orders: what was bought (a snapshot, so later price changes don't alter it). */
    items: jsonb("items").$type<{ productId: string; name: string; option: string | null; quantity: number; unitCents: number }[]>(),
    /** Shop orders: handed over at the studio. */
    collectedAt: ts("collected_at"),
    collectedBy: uuid("collected_by").references(() => users.id, { onDelete: "set null" }),
    /** Online: the processing fee passed on to the client (added to the invoice once paid). */
    surchargeCents: integer("surcharge_cents").notNull().default(0),
    /** Online: how it was paid (card, paynow, grabpay, ...), from Stripe. */
    paidWith: text("paid_with"),
    /** Online: the Stripe Checkout page opened for it (expired if it's paid another way). */
    checkoutSessionId: text("checkout_session_id"),
    createdAt: createdAt(),
  },
  (t) => [index("orders_client_idx").on(t.orgId, t.clientId)],
);

// ---------------------------------------------------------------------------
// Payroll
// ---------------------------------------------------------------------------
/** How someone is paid. A new rate gets a new row from its start date, so past pay never changes. */
export const payRates = pgTable(
  "pay_rates",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Empty = their usual rate; otherwise the class types this rate covers (one or a group). */
    classTypeIds: uuid("class_type_ids").array().notNull().default(sql`'{}'::uuid[]`),
    type: payRateTypeEnum("type").notNull(),
    amountCents: integer("amount_cents"),
    perClientCents: integer("per_client_cents"),
    clientsIncluded: integer("clients_included"),
    minimumCents: integer("minimum_cents"),
    tiers: jsonb("tiers").$type<PayTier[]>(),
    effectiveFrom: date("effective_from").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("pay_rates_staff_idx").on(t.orgId, t.staffId, t.effectiveFrom)],
);

/** One-off additions or deductions: workshops, bonuses, reimbursements. */
export const payAdjustments = pgTable(
  "pay_adjustments",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    amountCents: integer("amount_cents").notNull(),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("pay_adjustments_idx").on(t.orgId, t.date)],
);

/** A pay period marked as paid: the figures at that moment, kept as they were. */
export const payRuns = pgTable(
  "pay_runs",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    totalCents: integer("total_cents").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    paidBy: uuid("paid_by").references(() => users.id),
    paidAt: ts("paid_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("pay_runs_period_uq").on(t.orgId, t.periodStart)],
);

// ---------------------------------------------------------------------------
// Notifications (transactional outbox) and audit trail
// ---------------------------------------------------------------------------
/**
 * Messages are written here in the same database transaction as the change
 * that caused them, then a background worker delivers them. If the email or
 * push provider is down, nothing is lost: the worker retries.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    /** Null for emails to people without an account yet (leads); then toEmail is used. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    toEmail: text("to_email"),
    channel: channelEnum("channel").notNull(),
    template: text("template").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    status: notificationStatusEnum("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    sendAfter: ts("send_after").notNull().defaultNow(),
    sentAt: ts("sent_at"),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_pending_idx").on(t.sendAfter).where(sql`${t.status} = 'pending'`)],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index("audit_entity_idx").on(t.entityType, t.entityId)],
);

// ---------------------------------------------------------------------------
// Marketing
// ---------------------------------------------------------------------------
/** A saved "clients who…" filter. Always worked out live, so it's never out of date. */
export const segments = pgTable("segments", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  definition: jsonb("definition").$type<SegmentDefinition>().notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** An email made in the builder (blocks, not HTML). */
export const emailDesigns = pgTable("email_designs", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  purpose: emailPurposeEnum("purpose").notNull().default("marketing"),
  category: text("category"),
  design: jsonb("design").$type<EmailDesign>().notNull(),
  archivedAt: ts("archived_at"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const emailCampaigns = pgTable("email_campaigns", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** Null once the email itself has been deleted; the name is kept for the campaign's history. */
  emailId: uuid("email_id").references(() => emailDesigns.id, { onDelete: "set null" }),
  emailName: text("email_name"),
  /** Null = every client. */
  segmentId: uuid("segment_id").references(() => segments.id, { onDelete: "set null" }),
  status: campaignStatusEnum("status").notNull().default("draft"),
  sendAt: ts("send_at"),
  sentAt: ts("sent_at"),
  recipients: integer("recipients").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const journeys = pgTable("journeys", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  category: text("category"),
  definition: jsonb("definition").$type<JourneyDefinition>().notNull(),
  reentry: text("reentry").notNull().default("once"),
  quietHours: boolean("quiet_hours").notNull().default(true),
  status: journeyStatusEnum("status").notNull().default("draft"),
  /** Goes up by one each time it's changed; people part-way through keep the version they started. */
  version: integer("version").notNull().default(1),
  liveSince: ts("live_since"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** One client's way through a journey. */
export const journeyEnrollments = pgTable(
  "journey_enrollments",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    journeyId: uuid("journey_id").notNull().references(() => journeys.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    /** The steps as they were when this client started. */
    definition: jsonb("definition").$type<JourneyDefinition>().notNull(),
    /** Where they are: indexes into the steps, e.g. [2, "yes", 0]. */
    path: jsonb("path").$type<(number | string)[]>().notNull(),
    status: enrollmentStatusEnum("status").notNull().default("active"),
    /** Reached the journey's goal (and so left it). */
    convertedAt: ts("converted_at"),
    /** When the next step runs (null while waiting for something to happen). */
    nextRunAt: ts("next_run_at"),
    /** A "wait for" step: what they're waiting for, and until when. */
    waitingFor: jsonb("waiting_for").$type<{ event: string; planIds?: string[]; until: string } | null>(),
    /** What started it (e.g. the package), so the same thing can't start it twice. */
    triggerRef: text("trigger_ref"),
    exitReason: text("exit_reason"),
    startedAt: createdAt(),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    index("journey_enrollments_due_idx").on(t.nextRunAt).where(sql`${t.status} = 'active'`),
    index("journey_enrollments_client_idx").on(t.orgId, t.clientId),
    uniqueIndex("journey_one_active_per_client").on(t.journeyId, t.clientId).where(sql`${t.status} = 'active'`),
  ],
);

/** Each step each client reached, for the journey's numbers ("120 got the email, 31 bought"). */
export const journeyStepLog = pgTable(
  "journey_step_log",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    journeyId: uuid("journey_id").notNull().references(() => journeys.id, { onDelete: "cascade" }),
    enrollmentId: uuid("enrollment_id").notNull().references(() => journeyEnrollments.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    stepId: text("step_id").notNull(),
    /** done, skipped, yes, no, failed */
    outcome: text("outcome").notNull(),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("journey_step_log_idx").on(t.journeyId, t.stepId)],
);

/** For "joins a segment" journeys: who matched last time we checked. */
export const journeySegmentMembers = pgTable(
  "journey_segment_members",
  {
    journeyId: uuid("journey_id").notNull().references(() => journeys.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("journey_segment_members_uq").on(t.journeyId, t.clientId)],
);

export const banners = pgTable("banners", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  subtitle: text("subtitle"),
  imageFileId: uuid("image_file_id").notNull().references(() => files.id),
  placement: bannerPlacementEnum("placement").notNull().default("home"),
  linkType: bannerLinkEnum("link_type").notNull().default("none"),
  linkTarget: text("link_target"),
  audience: text("audience").notNull().default("everyone"),
  segmentId: uuid("segment_id").references(() => segments.id, { onDelete: "set null" }),
  /** For "location" (people who come there) and "booked_at_location" (booked there in the next N days). */
  locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
  bookedWithinDays: integer("booked_within_days").notNull().default(7),
  startsAt: ts("starts_at"),
  endsAt: ts("ends_at"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  views: integer("views").notNull().default(0),
  clicks: integer("clicks").notNull().default(0),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const announcements = pgTable(
  "announcements",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    message: text("message").notNull(),
    importance: text("importance").notNull().default("info"),
    audience: text("audience").notNull().default("everyone"),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "cascade" }),
    bookedWithinDays: integer("booked_within_days").notNull().default(7),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    sendPush: boolean("send_push").notNull().default(true),
    pushedTo: integer("pushed_to"),
    endedEarlyAt: ts("ended_early_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("announcements_live_idx").on(t.orgId, t.endsAt)],
);

export const announcementDismissals = pgTable(
  "announcement_dismissals",
  {
    announcementId: uuid("announcement_id").notNull().references(() => announcements.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("announcement_dismissals_uq").on(t.announcementId, t.userId)],
);

export const giftCardDesigns = pgTable("gift_card_designs", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  fileId: uuid("file_id").notNull().references(() => files.id),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
});

export const giftCards = pgTable(
  "gift_cards",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    /** Shown on the card, e.g. GIFT-7K2P-9QXM. */
    code: text("code").notNull(),
    designId: uuid("design_id").references(() => giftCardDesigns.id, { onDelete: "set null" }),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    buyerId: uuid("buyer_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    recipientId: uuid("recipient_id").references(() => users.id, { onDelete: "set null" }),
    status: giftCardStatusEnum("status").notNull().default("pending_payment"),
    fromName: text("from_name"),
    message: text("message"),
    /** Unsent cards: give it by then, or it's added to the buyer's own credit. */
    giveBy: ts("give_by"),
    givenAt: ts("given_at"),
    creditGrantId: uuid("credit_grant_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("gift_cards_code_uq").on(t.orgId, t.code), index("gift_cards_buyer_idx").on(t.orgId, t.buyerId), index("gift_cards_recipient_idx").on(t.orgId, t.recipientId)],
);

/** Studio credit: money a client can spend in the online store. Each grant expires on its own date; the soonest is used first. */
export const creditGrants = pgTable(
  "credit_grants",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    amountCents: integer("amount_cents").notNull(),
    remainingCents: integer("remaining_cents").notNull(),
    currency: text("currency").notNull(),
    source: creditSourceEnum("source").notNull(),
    sourceId: uuid("source_id"),
    note: text("note"),
    expiresAt: ts("expires_at").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("credit_grants_client_idx").on(t.orgId, t.clientId), check("credit_remaining_ok", sql`${t.remainingCents} >= 0 and ${t.remainingCents} <= ${t.amountCents}`)],
);

export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    grantId: uuid("grant_id").references(() => creditGrants.id, { onDelete: "cascade" }),
    change: integer("change").notNull(),
    reason: creditReasonEnum("reason").notNull(),
    orderId: uuid("order_id"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("credit_ledger_client_idx").on(t.orgId, t.clientId, t.createdAt)],
);

/** A one-time discount (from a referral or a journey). */
export const vouchers = pgTable(
  "vouchers",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    percent: integer("percent"),
    amountCents: integer("amount_cents"),
    note: text("note"),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
    orderId: uuid("order_id"),
    createdAt: createdAt(),
  },
  (t) => [index("vouchers_client_idx").on(t.orgId, t.clientId)],
);

export const referrals = pgTable(
  "referrals",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    referrerId: uuid("referrer_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    refereeId: uuid("referee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    /** joined (code at sign-up), later (added within the window), staff (added by the studio) */
    via: text("via").notNull(),
    status: referralStatusEnum("status").notNull().default("pending"),
    rewardedAt: ts("rewarded_at"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("referrals_one_per_referee").on(t.orgId, t.refereeId), index("referrals_referrer_idx").on(t.orgId, t.referrerId)],
);

// ---------------------------------------------------------------------------
// Loyalty
// ---------------------------------------------------------------------------
/** Points earned together (a class, a purchase, an adjustment). Spent oldest first. */
export const loyaltyLots = pgTable(
  "loyalty_lots",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    remaining: integer("remaining").notNull(),
    earnedAt: ts("earned_at").notNull().defaultNow(),
  },
  (t) => [index("loyalty_lots_client_idx").on(t.orgId, t.clientId), check("loyalty_remaining_ok", sql`${t.remaining} >= 0 and ${t.remaining} <= ${t.amount}`)],
);

/** Every change to a client's points, with what caused it. */
export const loyaltyLedger = pgTable(
  "loyalty_ledger",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    change: integer("change").notNull(),
    /** earned, reversed, redeemed, refunded, expired, adjusted */
    reason: text("reason").notNull(),
    /** What it was for: booking, package, order, refund, redemption. */
    refType: text("ref_type"),
    refId: uuid("ref_id"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("loyalty_ledger_client_idx").on(t.orgId, t.clientId, t.createdAt), index("loyalty_ledger_ref_idx").on(t.refType, t.refId)],
);

export const loyaltyRewards = pgTable("loyalty_rewards", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  photoFileId: uuid("photo_file_id").references(() => files.id, { onDelete: "set null" }),
  cost: integer("cost").notNull(),
  kind: text("kind").notNull(),
  reward: jsonb("reward").$type<Reward | null>(),
  giftCardCents: integer("gift_card_cents"),
  /** How many are left to redeem (null = no limit). */
  stock: integer("stock"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  archivedAt: ts("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const loyaltyRedemptions = pgTable(
  "loyalty_redemptions",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    rewardId: uuid("reward_id").references(() => loyaltyRewards.id, { onDelete: "set null" }),
    rewardName: text("reward_name").notNull(),
    kind: text("kind").notNull(),
    cost: integer("cost").notNull(),
    /** done (given automatically), waiting (to hand over in person), given, cancelled (points returned) */
    status: text("status").notNull(),
    /** Short code to show at the desk for in-person rewards. */
    code: text("code"),
    handledBy: uuid("handled_by").references(() => users.id, { onDelete: "set null" }),
    handledAt: ts("handled_at"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("loyalty_redemptions_idx").on(t.orgId, t.status, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Ads funnel
// ---------------------------------------------------------------------------
/** One row per studio: ad platform connections (tokens encrypted) and lead follow-up. */
export const adsSettings = pgTable("ads_settings", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  metaPageId: text("meta_page_id"),
  metaPageToken: text("meta_page_token"),
  metaPixelId: text("meta_pixel_id"),
  metaCapiToken: text("meta_capi_token"),
  metaSendConversions: boolean("meta_send_conversions").notNull().default(false),
  metaLastError: text("meta_last_error"),
  googleKey: text("google_key").notNull(),
  googleFeedKey: text("google_feed_key").notNull(),
  googleFeedEnabled: boolean("google_feed_enabled").notNull().default(false),
  googleSignupName: text("google_signup_name").notNull().default("Studio sign-up"),
  googlePurchaseName: text("google_purchase_name").notNull().default("First purchase"),
  phoneCountryCode: text("phone_country_code").notNull().default("65"),
  leadFollowUp: boolean("lead_follow_up").notNull().default(false),
  leadFirstEmailId: uuid("lead_first_email_id").references(() => emailDesigns.id, { onDelete: "set null" }),
  leadReminderEmailId: uuid("lead_reminder_email_id").references(() => emailDesigns.id, { onDelete: "set null" }),
  leadReminderDays: integer("lead_reminder_days").notNull().default(3),
  leadNotifyTeam: boolean("lead_notify_team").notNull().default(true),
  updatedAt: updatedAt(),
});

/** Someone who filled in a lead form (or the studio added) but may not have an account yet. */
export const leads = pgTable(
  "leads",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    status: text("status").notNull().default("new"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    email: text("email"),
    phone: text("phone"),
    note: text("note"),
    /** The platform's id for the lead (Meta leadgen id, Google lead id), so a lead can't arrive twice. */
    externalId: text("external_id"),
    campaignName: text("campaign_name"),
    adName: text("ad_name"),
    formName: text("form_name"),
    gclid: text("gclid"),
    isTest: boolean("is_test").notNull().default(false),
    /** Secret for their sign-up link and for stopping follow-up emails. */
    token: text("token").notNull(),
    clientId: uuid("client_id").references(() => users.id, { onDelete: "set null" }),
    unsubscribed: boolean("unsubscribed").notNull().default(false),
    nextFollowUpAt: ts("next_follow_up_at"),
    joinedAt: ts("joined_at"),
    boughtAt: ts("bought_at"),
    firstPurchaseCents: integer("first_purchase_cents"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("leads_org_idx").on(t.orgId, t.createdAt),
    uniqueIndex("leads_external_uq").on(t.orgId, t.source, t.externalId).where(sql`${t.externalId} is not null`),
    uniqueIndex("leads_token_uq").on(t.token),
  ],
);

/** Results to report to an ad platform: a sign-up or a first purchase. */
export const adConversions = pgTable(
  "ad_conversions",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    /** signup or purchase */
    event: text("event").notNull(),
    clientId: uuid("client_id").references(() => users.id, { onDelete: "set null" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    valueCents: integer("value_cents"),
    currency: text("currency"),
    gclid: text("gclid"),
    fbclid: text("fbclid"),
    metaLeadId: text("meta_lead_id"),
    happenedAt: ts("happened_at").notNull(),
    /** pending, sent, failed (Meta); listed (Google reads them from the feed) */
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    sentAt: ts("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [index("ad_conversions_pending_idx").on(t.status, t.platform), uniqueIndex("ad_conversions_once").on(t.orgId, t.platform, t.event, t.clientId)],
);

/** The studio's WhatsApp Business connection (Cloud API). The token is encrypted (lib/secrets.ts). */
export const whatsappSettings = pgTable("whatsapp_settings", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  phoneNumberId: text("phone_number_id"),
  businessAccountId: text("business_account_id"),
  accessToken: text("access_token"),
  displayPhone: text("display_phone"),
  defaultCountryCode: text("default_country_code").notNull().default("65"),
  /** Approved message templates the studio can use: [{ name, language, body, category, variables }]. */
  templates: jsonb("templates").$type<{ name: string; language: string; body: string; category: string; variables: number }[]>().notNull().default([]),
  /** Connected through Meta's sign-up window, keeping the WhatsApp Business app on the phone (coexistence). */
  coexistence: boolean("coexistence").notNull().default(false),
  connectedAt: ts("connected_at"),
  lastError: text("last_error"),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------
// Communication inbox
// ---------------------------------------------------------------------------
/** One thread with one person on one channel (a WhatsApp number, later an email address). */
export const conversations = pgTable(
  "conversations",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    channel: text("channel").$type<"whatsapp" | "email">().notNull(),
    /** WhatsApp: the number in international form, digits only. */
    contact: text("contact").notNull(),
    contactName: text("contact_name"),
    clientId: uuid("client_id").references(() => users.id, { onDelete: "set null" }),
    status: text("status").$type<"open" | "closed">().notNull().default("open"),
    assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
    unread: integer("unread").notNull().default(0),
    /** WhatsApp: free replies are allowed for 24 hours after their last message. */
    lastInboundAt: ts("last_inbound_at"),
    lastMessageAt: ts("last_message_at"),
    lastPreview: text("last_preview"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("conversations_contact_uq").on(t.orgId, t.channel, t.contact), index("conversations_recent_idx").on(t.orgId, t.lastMessageAt)],
);

export const commsMessages = pgTable(
  "comms_messages",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    direction: text("direction").$type<"in" | "out">().notNull(),
    /** Who sent it: the client, staff here, staff on the phone app (coexistence), or a journey. */
    origin: text("origin").$type<"contact" | "platform" | "phone_app" | "journey" | "mailbox">().notNull(),
    kind: text("kind").$type<"text" | "template" | "media" | "other">().notNull().default("text"),
    body: text("body"),
    template: jsonb("template").$type<{ name: string; language: string; category: string; variables: string[] } | null>(),
    externalId: text("external_id"),
    status: text("status").$type<"queued" | "sent" | "delivered" | "read" | "failed" | "received">().notNull(),
    error: text("error"),
    sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
    /** Email: subject and the ids needed to reply in the same thread. */
    meta: jsonb("meta").$type<{ subject?: string; threadId?: string; messageId?: string | null; providerId?: string }>(),
    /** Message credits used (US cents); 0 when free or paid to Meta directly. */
    costCents: numeric("cost_cents", { precision: 10, scale: 2 }).notNull().default("0"),
    createdAt: createdAt(),
  },
  (t) => [index("comms_messages_conv_idx").on(t.conversationId, t.createdAt), uniqueIndex("comms_messages_external_uq").on(t.orgId, t.externalId).where(sql`${t.externalId} is not null`)],
);

/** How a studio pays for WhatsApp, and its message credit balance (US cents). */
export const commsBilling = pgTable("comms_billing", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  mode: text("mode").$type<"none" | "meta_direct" | "credits">().notNull().default("none"),
  metaPaymentConfirmedAt: ts("meta_payment_confirmed_at"),
  metaPaymentConfirmedBy: uuid("meta_payment_confirmed_by").references(() => users.id, { onDelete: "set null" }),
  balanceCents: numeric("balance_cents", { precision: 12, scale: 2 }).notNull().default("0"),
  updatedAt: updatedAt(),
});

export const messageCreditLedger = pgTable("message_credit_ledger", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  changeCents: numeric("change_cents", { precision: 12, scale: 2 }).notNull(),
  balanceAfterCents: numeric("balance_after_cents", { precision: 12, scale: 2 }).notNull(),
  reason: text("reason").$type<"purchase" | "message" | "refund" | "adjustment">().notNull(),
  note: text("note"),
  messageId: uuid("message_id").references(() => commsMessages.id, { onDelete: "set null" }),
  purchaseId: uuid("purchase_id"),
  createdAt: createdAt(),
});

/** A studio buying message credits from the platform. Credits are added only once payment is confirmed. */
export const creditPurchases = pgTable("message_credit_purchases", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  amountCents: integer("amount_cents").notNull(),
  status: text("status").$type<"pending" | "paid" | "cancelled">().notNull().default("pending"),
  provider: text("provider"),
  providerRef: text("provider_ref"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  paidAt: ts("paid_at"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------
/** A reminder agent a studio has set up (e.g. "Agnes" checks tomorrow's bookings at 10pm). */
export const agents = pgTable(
  "agents",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Which ready-made agent it started from, if any. */
    starter: text("starter"),
    definition: jsonb("definition").$type<AgentDefinition>().notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** Daily agents: when it next runs. Before-class agents are checked every few minutes instead. */
    nextRunAt: ts("next_run_at"),
    lastRunAt: ts("last_run_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("agents_org_name_uq").on(t.orgId, sql`lower(${t.name})`), index("agents_due_idx").on(t.nextRunAt)],
);

/** Each time an agent ran: what it found and how many people it told. */
export const agentRuns = pgTable(
  "agent_runs",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    status: text("status").$type<"sent" | "nothing" | "failed">().notNull(),
    summary: text("summary").notNull(),
    recipients: integer("recipients").notNull().default(0),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("agent_runs_agent_idx").on(t.agentId, t.createdAt)],
);

/** What an agent told each person (their in-app list of agent messages, alongside the push). */
export const agentMessages = pgTable(
  "agent_messages",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => agentRuns.id, { onDelete: "set null" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** Where tapping it goes, e.g. { screen: "schedule", date: "2026-11-14" }. */
    link: jsonb("link").$type<Record<string, unknown>>(),
    readAt: ts("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index("agent_messages_user_idx").on(t.userId, t.createdAt)],
);

/** Before-class agents: which classes each has already reminded about, so nobody is told twice. */
export const agentSessionLog = pgTable(
  "agent_session_log",
  {
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").notNull().references(() => classSessions.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.sessionId] })],
);

/** A staff member who's turned off one agent's messages for themselves. */
export const agentMutes = pgTable(
  "agent_mutes",
  {
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.userId] })],
);

/** The support assistant: on or off, who can use it, whether it may do simple things for people. */
export const assistantSettings = pgTable("assistant_settings", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(true),
  roles: text("roles").array().notNull().default(sql`'{owner,admin,front_desk,instructor}'::text[]`),
  allowActions: boolean("allow_actions").notNull().default(true),
  /** Replies included each month. Null = the platform default for the studio's plan. */
  monthlyAllowance: integer("monthly_allowance"),
  /** Bought top-ups: used after the month's allowance, and don't expire. */
  extraReplies: integer("extra_replies").notNull().default(0),
  updatedAt: updatedAt(),
});

export const assistantChats = pgTable(
  "assistant_chats",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** Who's asking and about which studio, fixed when the chat starts. */
    context: text("context").notNull(),
    turns: integer("turns").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("assistant_chats_user_idx").on(t.userId, t.updatedAt)],
);

/** Every message in a chat, exactly as sent to and from the model (so the chat can carry on). */
export const assistantMessages = pgTable(
  "assistant_messages",
  {
    id: pk(),
    /** Keeps messages in the exact order they happened (several are saved at once). */
    seq: bigserial("seq", { mode: "number" }).notNull(),
    chatId: uuid("chat_id").notNull().references(() => assistantChats.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    role: text("role").$type<"user" | "assistant">().notNull(),
    content: jsonb("content").$type<unknown>().notNull(),
    /** What the person sees; null for behind-the-scenes steps (looking things up). */
    text: text("text"),
    actionId: uuid("action_id"),
    createdAt: createdAt(),
  },
  (t) => [index("assistant_messages_chat_idx").on(t.chatId, t.seq)],
);

/** Something the assistant offered to do. Nothing happens until the person confirms it. */
export const assistantActions = pgTable("assistant_actions", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  chatId: uuid("chat_id").notNull().references(() => assistantChats.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").$type<"book_client" | "join_waitlist" | "cancel_booking">().notNull(),
  input: jsonb("input").$type<Record<string, string>>().notNull(),
  summary: text("summary").notNull(),
  status: text("status").$type<"proposed" | "done" | "declined" | "failed" | "expired">().notNull().default("proposed"),
  result: jsonb("result").$type<Record<string, unknown>>(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
});

/**
 * A draft from "Write it for me": one AI credit covers the draft and a few changes to it ("friendlier",
 * "shorter") for a short while. Only the person who drafted it can use its free changes.
 */
export const aiDraftSessions = pgTable("ai_draft_sessions", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** "announcement", or one of the "Write with AI" kinds (message, reply…). */
  kind: text("kind").notNull(),
  tweaksUsed: integer("tweaks_used").notNull().default(0),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
});

/** Assistant replies and model usage per studio per month (the plan allowance is counted in replies). */
export const assistantUsage = pgTable(
  "assistant_usage",
  {
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    replies: integer("replies").notNull().default(0),
    /** Of those, how many came out of bought top-ups. */
    fromTopUps: integer("from_top_ups").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    cachedTokens: integer("cached_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    warnedAt80: ts("warned_at_80"),
    warnedAt100: ts("warned_at_100"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.month] })],
);

export const assistantTopUps = pgTable("assistant_top_ups", {
  id: pk(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  replies: integer("replies").notNull(),
  priceCents: integer("price_cents").notNull(),
  status: text("status").$type<"pending" | "paid" | "cancelled">().notNull().default("pending"),
  provider: text("provider"),
  providerRef: text("provider_ref"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  paidAt: ts("paid_at"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Sales: invoices, receipts, refunds, and the shop
// ---------------------------------------------------------------------------
/** The studio's invoice design and its next invoice and receipt numbers. */
export const invoiceSettings = pgTable("invoice_settings", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  settings: jsonb("settings").$type<InvoiceSettingsInput>().notNull().default({}),
  nextInvoiceNo: integer("next_invoice_no").notNull().default(1),
  nextReceiptNo: integer("next_receipt_no").notNull().default(1),
  updatedAt: updatedAt(),
});

export const invoices = pgTable(
  "invoices",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    clientId: uuid("client_id").notNull().references(() => users.id),
    status: text("status").$type<InvoiceStatus>().notNull().default("open"),
    source: text("source").$type<InvoiceSource>().notNull(),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    clientPackageId: uuid("client_package_id").references(() => clientPackages.id, { onDelete: "set null" }),
    feeId: uuid("fee_id").references(() => fees.id, { onDelete: "set null" }),
    lines: jsonb("lines").$type<{ description: string; detail?: string; quantity: number; unitCents: number; amountCents: number }[]>().notNull(),
    subtotalCents: integer("subtotal_cents").notNull(),
    discountCents: integer("discount_cents").notNull().default(0),
    creditCents: integer("credit_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),
    /** Tax included in the total (when the studio shows tax). */
    taxCents: integer("tax_cents").notNull().default(0),
    taxLabel: text("tax_label"),
    currency: text("currency").notNull(),
    /** Who it's billed to and the studio's details, as they were when it was issued. */
    billTo: jsonb("bill_to").$type<{ name: string; email: string | null }>().notNull(),
    seller: jsonb("seller").$type<{ businessName: string; address: string; registrationLabel: string; registrationNumber: string; email: string; phone: string; website: string }>().notNull(),
    issuedAt: ts("issued_at").notNull().defaultNow(),
    paidAt: ts("paid_at"),
    paymentMethod: text("payment_method").$type<PaymentMethod>(),
    receiptNumber: text("receipt_number"),
    receiptSentAt: ts("receipt_sent_at"),
    refundedCents: integer("refunded_cents").notNull().default(0),
    voidedAt: ts("voided_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("invoices_number_uq").on(t.orgId, t.number),
    uniqueIndex("invoices_receipt_uq").on(t.orgId, t.receiptNumber).where(sql`${t.receiptNumber} is not null`),
    uniqueIndex("invoices_order_uq").on(t.orderId).where(sql`${t.orderId} is not null`),
    uniqueIndex("invoices_fee_uq").on(t.feeId).where(sql`${t.feeId} is not null`),
    index("invoices_org_issued_idx").on(t.orgId, t.issuedAt),
    index("invoices_client_idx").on(t.clientId),
  ],
);

export const invoiceRefunds = pgTable(
  "invoice_refunds",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
    amountCents: integer("amount_cents").notNull(),
    method: text("method").$type<"original_payment" | "credit">().notNull(),
    reason: text("reason").notNull(),
    undidSale: boolean("undid_sale").notNull().default(false),
    /** The payment provider's reference once payments are connected. */
    providerRef: text("provider_ref"),
    /** Stripe's refund status: pending, succeeded or failed (PayNow refunds settle later). */
    providerStatus: text("provider_status"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("invoice_refunds_invoice_idx").on(t.invoiceId)],
);

/** Things the studio sells in its shop (merch, drinks, mats). */
export const products = pgTable(
  "products",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    priceCents: integer("price_cents").notNull(),
    photoFileId: uuid("photo_file_id").references(() => files.id, { onDelete: "set null" }),
    /** Sizes or colours, each with its own stock (null = not tracked). */
    options: jsonb("options").$type<{ name: string; stock: number | null }[]>().notNull().default([]),
    /** Stock when there are no options (null = not tracked). */
    stock: integer("stock"),
    onSale: boolean("on_sale").notNull().default(true),
    category: text("category").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: ts("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("products_org_idx").on(t.orgId)],
);

/** A studio's connected mailbox (Gmail or Outlook) for the Communication inbox. Tokens are encrypted. */
export const emailAccounts = pgTable("email_accounts", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  provider: text("provider").$type<"gmail" | "outlook">().notNull(),
  address: text("address").notNull(),
  refreshToken: text("refresh_token").notNull(),
  accessToken: text("access_token"),
  accessExpiresAt: ts("access_expires_at"),
  lastSyncAt: ts("last_sync_at"),
  lastError: text("last_error"),
  connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
  connectedAt: ts("connected_at").notNull().defaultNow(),
});

/** One-time "connect your mailbox" requests: a random value we check when the provider sends them back. */
export const oauthStates = pgTable("oauth_states", {
  tokenHash: text("token_hash").primaryKey(),
  orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").$type<"gmail" | "outlook">().notNull(),
  expiresAt: ts("expires_at").notNull(),
});

// ---------------------------------------------------------------------------
// Reviews, feedback and celebrations
// ---------------------------------------------------------------------------
/** A client's review of a class they came to: 1 to 5 stars and an optional comment. */
export const reviews = pgTable(
  "reviews",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").notNull().references(() => classSessions.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Copied when the review is left, so later changes to the class don't move it. */
    instructorId: uuid("instructor_id").references(() => users.id, { onDelete: "set null" }),
    classTypeId: uuid("class_type_id").notNull().references(() => classTypes.id),
    locationId: uuid("location_id").notNull().references(() => locations.id),
    rating: smallint("rating").notNull(),
    comment: text("comment"),
    /** Google: when we offered the studio's Google review link, and whether they tapped it. */
    googleOfferedAt: ts("google_offered_at"),
    googleClickedAt: ts("google_clicked_at"),
    /** Low reviews: when staff looked at it, and any private reply sent to the client. */
    handledAt: ts("handled_at"),
    handledBy: uuid("handled_by").references(() => users.id, { onDelete: "set null" }),
    staffReply: text("staff_reply"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("reviews_booking_uq").on(t.bookingId),
    index("reviews_org_created_idx").on(t.orgId, t.createdAt),
    index("reviews_instructor_idx").on(t.instructorId),
    check("reviews_rating_range", sql`${t.rating} between 1 and 5`),
  ],
);

/** Feedback from a client: what they'd like the studio to know or change, in a category. */
export const feedback = pgTable(
  "feedback",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    category: text("category").$type<FeedbackCategory>().notNull(),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    message: text("message").notNull(),
    status: text("status").$type<FeedbackStatus>().notNull().default("new"),
    lastActivityAt: ts("last_activity_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("feedback_org_idx").on(t.orgId, t.category, t.status)],
);

export const feedbackReplies = pgTable(
  "feedback_replies",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    feedbackId: uuid("feedback_id").notNull().references(() => feedback.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    fromStudio: boolean("from_studio").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("feedback_replies_idx").on(t.feedbackId)],
);

/**
 * Celebration pop-ups for staff: a fortnightly recap or a milestone (e.g. 100 classes taught).
 * Made once per person per key, shown until they close it.
 */
export const moments = pgTable(
  "moments",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"recap" | "milestone">().notNull(),
    /** e.g. "recap:instructor:2026-11-02" or "milestone:classes_taught:100". */
    key: text("key").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    /** The words shown: a headline and fun lines, plus an AI review summary and self-care tips when on. */
    story: jsonb("story").$type<MomentStory>(),
    seenAt: ts("seen_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("moments_user_key_uq").on(t.orgId, t.userId, t.key), index("moments_user_idx").on(t.userId, t.seenAt)],
);
export interface MomentStory {
  headline: string;
  lines: { emoji: string; text: string }[];
  reviewSummary?: string | null;
  selfCare?: string[];
  byAi?: boolean;
}

// ---------------------------------------------------------------------------
// HQ: our own team's accounts, notes and support access (see modules/platform)
// ---------------------------------------------------------------------------
/** Our staff. Roles: owner (everything, including staff), onboarding (studios, plans, migrations), support (view, notes, support access). */
export const platformStaff = pgTable(
  "platform_staff",
  {
    id: pk(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<"owner" | "onboarding" | "support">().notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("platform_staff_user_uq").on(t.userId)],
);

/** Our internal notes on a studio (calls, issues, decisions). Studios never see these. */
export const platformNotes = pgTable(
  "platform_notes",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    kind: text("kind").$type<"note" | "call" | "issue">().notNull().default("note"),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("platform_notes_org_idx").on(t.orgId, t.createdAt)],
);

/** Time-limited, logged access by our staff to a studio's client data, with a reason. The studio sees every one. */
export const supportAccess = pgTable(
  "support_access",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    staffUserId: uuid("staff_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    endsAt: ts("ends_at").notNull(),
    endedAt: ts("ended_at"),
    createdAt: createdAt(),
  },
  (t) => [index("support_access_org_idx").on(t.orgId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Moving a studio from its old system (see modules/migration)
// ---------------------------------------------------------------------------
/** One move from an old system: the studio's form, our files, the latest check and the import. */
export const migrationJobs = pgTable(
  "migration_jobs",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    /** intake (form not sent) → submitted → files → checked → imported → verified; or undone. */
    status: text("status").$type<"intake" | "submitted" | "files" | "checked" | "imported" | "verified" | "undone">().notNull().default("intake"),
    sourcePlatform: text("source_platform"),
    /** The studio's answers (see MIGRATION_FORM in modules/migration/fields.ts). */
    intake: jsonb("intake").$type<Record<string, unknown>>().notNull().default({}),
    /** A temporary password for the old system, if the studio chose to share one: encrypted, deleted after the move or 7 days. */
    accessSecretEnc: text("access_secret_enc"),
    accessDeleteAfter: ts("access_delete_after"),
    /** How dates are written in the files: day first, month first, or worked out per column. */
    dateOrder: text("date_order").$type<"dmy" | "mdy" | "ymd">(),
    /**
     * The welcome form (in the studio app, on the owner's first sign-in): when it was first sent,
     * when updates were last sent, and the answers as last sent (to show what's changed since).
     */
    formSubmittedAt: ts("form_submitted_at"),
    formUpdatedAt: ts("form_updated_at"),
    sentIntake: jsonb("sent_intake").$type<Record<string, unknown>>(),
    lastCheck: jsonb("last_check").$type<Record<string, unknown>>(),
    checkedAt: ts("checked_at"),
    importedAt: ts("imported_at"),
    verifiedAt: ts("verified_at"),
    undoneAt: ts("undone_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("migration_jobs_org_idx").on(t.orgId, t.createdAt)],
);

/** A file from the old system, parsed into rows. Raw rows are deleted 30 days after the move is verified. */
export const migrationFiles = pgTable(
  "migration_files",
  {
    id: pk(),
    jobId: uuid("job_id").notNull().references(() => migrationJobs.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    format: text("format").$type<"csv" | "tsv" | "xlsx" | "html">().notNull(),
    sheet: text("sheet"),
    /** clients, packages, memberships, bookings, visits or ignore. */
    kind: text("kind").notNull(),
    kindDetected: text("kind_detected").notNull(),
    headerRow: integer("header_row").notNull(),
    headers: text("headers").array().notNull(),
    /** Our field → column number. Detected, and changeable by our staff. */
    mapping: jsonb("mapping").$type<Record<string, number>>().notNull(),
    rows: jsonb("rows").$type<string[][]>(),
    rowCount: integer("row_count").notNull(),
    sha256: text("sha256").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    purgedAt: ts("purged_at"),
    createdAt: createdAt(),
  },
  (t) => [index("migration_files_job_idx").on(t.jobId)],
);

/** What happened to every row: created, linked to an existing account, merged, or skipped with a reason. */
export const migrationRecords = pgTable(
  "migration_records",
  {
    id: pk(),
    jobId: uuid("job_id").notNull().references(() => migrationJobs.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    fileId: uuid("file_id").references(() => migrationFiles.id, { onDelete: "set null" }),
    rowNumber: integer("row_number").notNull(),
    entity: text("entity").notNull(),
    entityId: uuid("entity_id"),
    action: text("action").$type<"created" | "linked" | "merged" | "skipped">().notNull(),
    reason: text("reason"),
    createdAt: createdAt(),
  },
  (t) => [index("migration_records_job_idx").on(t.jobId, t.entity)],
);

/** Visit history moved from an old system: a summary per client (the old visits themselves aren't recreated). */
export const clientHistory = pgTable(
  "client_history",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    visits: integer("visits").notNull().default(0),
    firstVisitAt: ts("first_visit_at"),
    lastVisitAt: ts("last_visit_at"),
    memberSince: ts("member_since"),
    /** Kept as written in the old system, for staff: notes, emergency contact and date of birth. */
    notes: text("notes"),
    emergencyContact: text("emergency_contact"),
    dateOfBirth: text("date_of_birth"),
    source: text("source").notNull(),
    jobId: uuid("job_id").references(() => migrationJobs.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("client_history_org_client_uq").on(t.orgId, t.clientId)],
);


/** HQ assistant chats: our own team asking about studios, the product and technical issues. */
export const platformChats = pgTable(
  "platform_chats",
  {
    id: pk(),
    staffUserId: uuid("staff_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** The studio the chat started about, if any (it can look at others too). */
    orgId: uuid("org_id").references(() => organizations.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    turns: integer("turns").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    cachedTokens: integer("cached_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("platform_chats_staff_idx").on(t.staffUserId, t.updatedAt)],
);

export const platformChatMessages = pgTable(
  "platform_chat_messages",
  {
    id: pk(),
    seq: bigserial("seq", { mode: "number" }).notNull(),
    chatId: uuid("chat_id").notNull().references(() => platformChats.id, { onDelete: "cascade" }),
    role: text("role").$type<"user" | "assistant">().notNull(),
    /** Exactly as sent and received (thinking included), so the conversation can carry on unchanged. */
    content: jsonb("content").$type<unknown>().notNull(),
    text: text("text"),
    /** Which tools it used for this answer, for our own review. */
    tools: text("tools").array(),
    createdAt: createdAt(),
  },
  (t) => [index("platform_chat_messages_chat_idx").on(t.chatId, t.seq)],
);

// ---------------------------------------------------------------------------
// Online payments
// ---------------------------------------------------------------------------
/** A client as a customer in the studio's Stripe account, with the card kept for memberships. */
export const paymentCustomers = pgTable(
  "payment_customers",
  {
    id: pk(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** The Stripe account it belongs to (a studio that reconnects gets new customers). */
    stripeAccountId: text("stripe_account_id").notNull(),
    stripeCustomerId: text("stripe_customer_id").notNull(),
    cardPaymentMethodId: text("card_payment_method_id"),
    cardBrand: text("card_brand"),
    cardLast4: text("card_last4"),
    cardExpMonth: integer("card_exp_month"),
    cardExpYear: integer("card_exp_year"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("payment_customers_uq").on(t.orgId, t.userId, t.stripeAccountId)],
);

/** Stripe webhook events we've handled, so a repeat delivery does nothing. */
export const paymentEvents = pgTable("payment_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  account: text("account"),
  orgId: uuid("org_id").references(() => organizations.id, { onDelete: "set null" }),
  receivedAt: ts("received_at").notNull().defaultNow(),
});


/** A client's monthly class goal. A goal carries on into later months until they change it. */
export const clientGoals = pgTable(
  "client_goals",
  {
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** "2026-11": the month it starts from. */
    month: text("month").notNull(),
    classes: integer("classes").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("client_goals_uq").on(t.orgId, t.userId, t.month), check("client_goals_range", sql`${t.classes} between 1 and 60`)],
);

/** Celebrations a client has seen in the app (milestones, goals met, achievements), so each shows once. */
export const clientCelebrations = pgTable(
  "client_celebrations",
  {
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** e.g. "milestone:50", "goal:2026-11", "badge:explorer". */
    key: text("key").notNull(),
    seenAt: createdAt(),
  },
  (t) => [uniqueIndex("client_celebrations_uq").on(t.orgId, t.userId, t.key)],
);
