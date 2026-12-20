/**
 * Requests from the website. "Book a walkthrough" sends the studio's details to our team
 * (TEAM_EMAIL), with Reply-To set to the person, so answering is just replying.
 */
import type { FastifyInstance } from "fastify";
import { walkthroughRequest } from "@studio/shared";
import { AppError } from "../../lib/errors.js";
import { parse } from "../../lib/validate.js";
import { providersFromConfig, type EmailProvider } from "../notifications/providers.js";

let mailer: ((app: FastifyInstance) => EmailProvider) | null = null;
/** Tests: see what would be sent. */
export const setTeamMailer = (f: typeof mailer) => (mailer = f);

export async function contactRoutes(app: FastifyInstance) {
  app.post("/public/walkthrough", { config: { public: true, rateLimit: { max: app.config.NODE_ENV === "test" ? 1000 : 5, timeWindow: "1 hour" } } }, async (req, reply) => {
    const r = parse(walkthroughRequest, req.body);
    // A bot filled in the hidden field: say thanks, send nothing.
    if (r.website) return reply.code(204).send();
    const lines = [
      `${r.name} from ${r.studio} would like a walkthrough.`,
      "",
      `Email: ${r.email}`,
      ...(r.phone ? [`Phone: ${r.phone}`] : []),
      ...(r.locations ? [`Locations: ${r.locations}`] : []),
      ...(r.current ? [`Uses today: ${r.current}`] : []),
      ...(r.message ? ["", r.message] : []),
      "",
      "Reply to this email to answer them. We said we'd reply within two working days.",
    ];
    const email = (mailer ?? ((a: FastifyInstance) => providersFromConfig(a.config).email))(app);
    try {
      await email.send({ to: app.config.TEAM_EMAIL, replyTo: r.email, subject: `Walkthrough request: ${r.studio}`, text: lines.join("\n") });
    } catch (e) {
      req.log.error({ err: e }, "walkthrough request not sent");
      throw new AppError(502, "not_sent", "That didn't go through. Please try again, or email hello@skedoo.io.");
    }
    return reply.code(204).send();
  });
}
