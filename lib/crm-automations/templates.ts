// Ready-made automation templates for every account (agency or any client sub-account).
// Rebuilt from the F2B GoHighLevel "Demo Account" snapshot (Nov 2026), tidied up:
// - one version per job instead of copies per ad source / offer ("Service / Offer 1, 2, 3…")
// - wording is generic and uses merge fields, so it works for any client without editing names
// - only portable steps: tags, emails, alerts, tasks, waits and tag checks (no client-specific
//   pipelines or calendars baked in, so nothing breaks when a template is used in a new account)
// - every template is created switched OFF so the wording can be checked first.
// Only erasable TypeScript syntax is used so `node --test` can load this file directly.

import type { AutomationDefinition, AutomationEdge, AutomationNode, Branch, ConditionSet } from "./model.ts";

export type TemplateCategory = "leads" | "reputation" | "nurture" | "promotions" | "scheduling" | "payments" | "phone" | "recruitment" | "admin" | "outreach";

export const TEMPLATE_CATEGORIES: Array<{ key: TemplateCategory; label: string; help: string }> = [
  { key: "leads", label: "Incoming leads", help: "Reply fast and follow up until they book." },
  { key: "reputation", label: "Reviews & referrals", help: "Get more Google reviews and referrals, catch unhappy customers early." },
  { key: "nurture", label: "Nurture", help: "Stay in touch with leads who aren't ready yet." },
  { key: "promotions", label: "Offers & promotions", help: "Birthday treats, limited-time offers and claimed offers." },
  { key: "scheduling", label: "Appointments", help: "Confirmations, reminders, no-shows and cancellations." },
  { key: "payments", label: "Payments", help: "Thank paying customers and chase failed payments." },
  { key: "phone", label: "Phone", help: "Never lose a lead from a missed call." },
  { key: "recruitment", label: "Recruitment", help: "Handle job applications and interviews." },
  { key: "admin", label: "Admin & clean-up", help: "Keep contacts tidy and stop messaging the wrong people." },
  { key: "outreach", label: "Cold outreach", help: "Simple cold follow-up for a tagged list." },
];

/** Bump when templates are added, so every account gets the new ones (existing ones are never touched). */
export const TEMPLATE_VERSION = 2; // v2: every template that emails a contact is a drip (mandatory follow-up rule)
/** Folder name a template lands in, numbered like the GoHighLevel snapshot ("01. Incoming leads"). */
export function folderFor(category: TemplateCategory) {
  const index = TEMPLATE_CATEGORIES.findIndex((item) => item.key === category);
  return `${String(index + 1).padStart(2, "0")}. ${TEMPLATE_CATEGORIES[index]?.label || "Other"}`;
}
export const TEMPLATE_FOLDERS = TEMPLATE_CATEGORIES.map((item) => folderFor(item.key));

export type AutomationTemplate = { key: string; category: TemplateCategory; name: string; help: string; build: () => AutomationDefinition };

// ---------- tiny flow builder ----------
type StepSpec = { type: AutomationNode["type"]; config: Record<string, unknown> } | { if: ConditionSet; yes: StepSpec[]; no?: StepSpec[] };

function flow(trigger: Record<string, unknown>, steps: StepSpec[]): AutomationDefinition {
  const nodes: AutomationNode[] = [{ id: "trigger", type: "trigger", config: trigger }];
  const edges: AutomationEdge[] = [];
  let count = 0;
  const add = (list: StepSpec[], parent: string, branch?: Branch) => {
    let prev = parent, prevBranch = branch;
    for (const step of list) {
      const id = `s${++count}`;
      if ("if" in step) nodes.push({ id, type: "if_else", config: { conditions: step.if } });
      else nodes.push({ id, type: step.type, config: step.config });
      edges.push({ id: `e${count}`, source: prev, target: id, ...(prevBranch ? { branch: prevBranch } : {}) });
      if ("if" in step) {
        add(step.yes, id, "yes");
        if (step.no?.length) add(step.no, id, "no");
        return; // an If / Else ends this path; anything after belongs inside its branches
      }
      prev = id; prevBranch = undefined;
    }
  };
  add(steps, "trigger");
  return { nodes, edges };
}

const email = (subject: string, body: string): StepSpec => ({ type: "send_email", config: { subject, body } });
const tag = (name: string): StepSpec => ({ type: "add_tag", config: { tag: name } });
const untag = (name: string): StepSpec => ({ type: "remove_tag", config: { tag: name } });
const wait = (amount: number, unit: "minutes" | "hours" | "days" = "days"): StepSpec => ({ type: "wait", config: { amount, unit } });
const notify = (message: string): StepSpec => ({ type: "notify", config: { message, email: true } });
const task = (title: string, notes = "", dueInDays = 0): StepSpec => ({ type: "create_task", config: { title, notes, dueInDays } });
const lacks = (...tags: string[]): ConditionSet => ({ match: "all", rules: tags.map((value) => ({ field: "tag", op: "has_not", value })) });
/** Keep going only while the contact still hasn't booked, bought or opted out. */
const stillOpen = (yes: StepSpec[]): StepSpec => ({ if: lacks("booked", "customer", "do not contact"), yes });

const SIGN = "\n\nThanks,\nThe team";

// ---------- templates ----------
export const AUTOMATION_TEMPLATES: AutomationTemplate[] = [
  // Incoming leads
  { key: "lead-speed", category: "leads", name: "New lead: reply fast + follow up", help: "Any website form: tags the lead, alerts you, emails them straight away, sets a call task, then follows up on day 1 and day 3 until they book.",
    build: () => flow({ type: "form_lead" }, [
      tag("New lead"), notify("New lead: {{contact.full_name}} · {{contact.phone}} · {{contact.email}}"),
      email("Thanks {{contact.first_name}}, we got your enquiry", "Hi {{contact.first_name}},\n\nThanks for getting in touch. We've got your details and someone will be in contact very shortly.\n\nIf it's easier, just reply to this email with a good time to call." + SIGN),
      task("Call {{contact.first_name}} now (new lead)", "New website lead. Calling within 5 minutes makes a big difference."),
      wait(1), stillOpen([
        email("Did you still need a hand, {{contact.first_name}}?", "Hi {{contact.first_name}},\n\nJust following up on your enquiry. Have you a few minutes this week for a quick chat? Reply here and we'll work around you." + SIGN),
        wait(2), stillOpen([
          email("Quick one, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nWe don't want your enquiry to slip through the cracks. If you'd still like to go ahead, just reply and we'll get you sorted." + SIGN),
          task("Second call attempt: {{contact.full_name}}", "No booking yet, 3 days after their enquiry.", 0),
        ]),
      ]),
    ]) },
  { key: "lead-simple", category: "leads", name: "New lead: instant reply + alert", help: "Lighter version: tag, alert you, send a thank-you email and one follow-up 2 days later if they haven't booked.",
    build: () => flow({ type: "form_lead" }, [
      tag("New lead"), notify("New lead: {{contact.full_name}} · {{contact.phone}}"),
      email("Thanks {{contact.first_name}}, we got your enquiry", "Hi {{contact.first_name}},\n\nThanks for your enquiry. We'll be in touch very soon." + SIGN),
      wait(2), stillOpen([email("Still looking for help, {{contact.first_name}}?", "Hi {{contact.first_name}},\n\nJust checking in on your enquiry. Reply here with a good time and we'll give you a call." + SIGN)]),
    ]) },
  { key: "lead-value", category: "leads", name: "Lead value estimate from form answers", help: "Sets the opportunity value from the form answers (marked as an estimate). Fill in your own prices before switching on.",
    build: () => flow({ type: "form_lead" }, [
      { type: "set_value", config: { table: "Small job = 500\nMedium job = 1500\nLarge job = 4000\nUrgent = +15%" } },
      notify("{{contact.full_name}} · estimated value {{contact.deal_value}}"),
    ]) },
  { key: "lead-magnet", category: "leads", name: "Lead magnet: send the offer", help: "When a contact is tagged \"lead magnet\": email the download or offer link, remind them after 2 days, and set a call task if they haven't booked.",
    build: () => flow({ type: "tag_added", tag: "lead magnet" }, [
      email("Here's your free guide, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nAs promised, here it is: [add your link here]\n\nAny questions, just reply to this email." + SIGN),
      tag("Offer sent"), wait(2), stillOpen([
        email("Did you get a chance to look?", "Hi {{contact.first_name}},\n\nJust checking you got the guide. If you'd like help putting it into practice, reply and we'll set up a quick call." + SIGN),
        wait(3), stillOpen([task("Call {{contact.first_name}} about the offer", "Downloaded the lead magnet 5 days ago, no booking yet.")]),
      ]),
    ]) },

  // Reviews & referrals
  { key: "review-request", category: "reputation", name: "Review request after the job", help: "Tag a contact \"job complete\": thanks them, asks for a Google review, and sends one gentle reminder after 3 days if they haven't left one.",
    build: () => flow({ type: "tag_added", tag: "job complete" }, [
      tag("Customer"), tag("Review requested"), wait(2, "hours"),
      email("Thanks for choosing us, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nThanks again for choosing us. If you were happy with everything, a quick Google review would mean a lot to a small business like ours.\n\n[Add your Google review link here]\n\nIf anything wasn't right, just reply and tell us, we'll fix it." + SIGN),
      wait(3), { if: lacks("reviewed"), yes: [
        email("A quick favour, {{contact.first_name}}?", "Hi {{contact.first_name}},\n\nIf you have 30 seconds, we'd really appreciate a review: [Add your Google review link here]\n\nThank you!" + SIGN),
      ] },
    ]) },
  { key: "review-thanks", category: "reputation", name: "Review left: thank you + stop reminders", help: "Tag \"reviewed\": stops review reminders and sends a thank-you (add an optional discount for next time).",
    build: () => flow({ type: "tag_added", tag: "reviewed" }, [
      untag("Review requested"),
      email("Thank you so much, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nThank you for taking the time to leave us a review. It really helps.\n\n[Optional: as a thank-you, here's 10% off your next booking: CODE]" + SIGN),
      wait(30), { if: lacks("do not contact"), yes: [email("Ready for your next booking, {{contact.first_name}}?", "Hi {{contact.first_name}},\n\nThanks again for your review last month. Whenever you need us again, just reply and we'll get you booked in." + SIGN)] },
    ]) },
  { key: "negative-feedback", category: "reputation", name: "Unhappy customer: call them today", help: "Tag \"negative feedback\": alerts you straight away, creates a same-day call task and sends a short apology.",
    build: () => flow({ type: "tag_added", tag: "negative feedback" }, [
      untag("Review requested"), notify("Unhappy customer: {{contact.full_name}} · {{contact.phone}}. Call them today."),
      task("Call {{contact.full_name}} today to put things right", "They told us they weren't happy. Listen first, then agree a fix."),
      email("We're sorry, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nThanks for telling us, and we're sorry things weren't right. Someone from the team will call you today to sort it out." + SIGN),
      wait(2), { if: lacks("do not contact"), yes: [email("Did we get it sorted, {{contact.first_name}}?", "Hi {{contact.first_name}},\n\nJust checking we've put things right for you. If anything still isn't as it should be, reply here and we'll look after it." + SIGN)] },
    ]) },
  { key: "review-received", category: "reputation", name: "New review: reply within a day", help: "Tag \"new review\": alerts you and adds a task to reply to the review.",
    build: () => flow({ type: "tag_added", tag: "new review" }, [
      notify("New review from {{contact.full_name}}. Reply to it today."),
      task("Reply to {{contact.full_name}}'s review", "Thank them by name and mention the job. Keep it short and friendly."),
    ]) },
  { key: "referral-ask", category: "reputation", name: "Ask happy customers for referrals", help: "Two days after a contact is tagged \"reviewed\", asks if they know anyone who'd like the same.",
    build: () => flow({ type: "tag_added", tag: "reviewed" }, [
      wait(2), tag("Referral asked"),
      email("Know anyone who'd like the same, {{contact.first_name}}?", "Hi {{contact.first_name}},\n\nMost of our work comes from word of mouth. If you know a friend or neighbour who could use us, just reply with their name and number (with their permission) and we'll look after them.\n\n[Optional: we'll send you a thank-you for every referral that books.]" + SIGN),
      wait(5), { if: lacks("do not contact"), yes: [email("Thanks again, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nJust a quick reminder: if anyone you know needs a hand, send them our way and we'll look after them like we did for you." + SIGN)] },
    ]) },
  { key: "referral-received", category: "reputation", name: "New referral: contact them within a day", help: "Tag a new contact \"referral\": alerts you, creates a call task and sends them a warm intro email.",
    build: () => flow({ type: "tag_added", tag: "referral" }, [
      notify("New referral: {{contact.full_name}} · {{contact.phone}}"),
      task("Call referral {{contact.full_name}}", "Referred by an existing customer. Mention who sent them."),
      email("Hi {{contact.first_name}}, a friend recommended us", "Hi {{contact.first_name}},\n\nOne of our customers passed on your details and thought we could help. We'll give you a quick call, or reply here with a time that suits." + SIGN),
      wait(2), stillOpen([email("Still happy to help, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nWe tried to catch you about your friend's recommendation. Reply with a good time and we'll give you a call." + SIGN)]),
    ]) },

  // Nurture
  { key: "nurture-short", category: "nurture", name: "Short-term nurture (2 weeks)", help: "Tag \"nurture\": five helpful emails over two weeks, stopping as soon as they book. Then moves them to long-term nurture.",
    build: () => flow({ type: "tag_added", tag: "nurture" }, [
      email("A few things worth knowing, {{contact.first_name}}", "Hi {{contact.first_name}},\n\n[Share your top tip or the most common question you get.]" + SIGN),
      wait(2), stillOpen([email("What our customers ask most", "Hi {{contact.first_name}},\n\n[Answer one common question: price, timing or how it works.]" + SIGN),
        wait(3), stillOpen([email("A recent job we're proud of", "Hi {{contact.first_name}},\n\n[Short before/after story with a photo link.]" + SIGN),
          wait(3), stillOpen([email("Is now a good time, {{contact.first_name}}?", "Hi {{contact.first_name}},\n\nIf you're still thinking about it, we'd be happy to talk it through, no pressure. Just reply." + SIGN),
            wait(6), stillOpen([email("We're here when you're ready", "Hi {{contact.first_name}},\n\nWe'll stop filling your inbox now, but we're only a reply away whenever you need us." + SIGN),
              untag("Nurture"), tag("Long-term nurture")])])])]),
    ]) },
  { key: "nurture-long", category: "nurture", name: "Long-term nurture (monthly for a year)", help: "Tag \"long-term nurture\": one friendly email a month for 12 months, stopping when they book. Replaces the old 52-week email/SMS sequences.",
    build: () => {
      const months = ["Checking in", "Seasonal tips", "A recent project", "Common mistakes to avoid", "Your questions answered", "What's new with us", "Summer checklist", "Behind the scenes", "Autumn checklist", "Customer story", "Getting ready for winter", "A year on"];
      let next: StepSpec[] = [untag("Long-term nurture")];
      for (let i = months.length - 1; i >= 0; i--) {
        const mail = email(`${months[i]}, {{contact.first_name}}`, `Hi {{contact.first_name}},\n\n[${months[i]}: write 3 short, useful lines for your customers.]\n\nIf there's anything we can help with, just reply.` + SIGN);
        next = i === months.length - 1 ? [mail, ...next] : [mail, wait(30), stillOpen(next)];
      }
      const steps = next;
      return flow({ type: "tag_added", tag: "long-term nurture" }, steps);
    } },
  { key: "nurture-seasonal", category: "nurture", name: "Seasonal check-ins (every 3 months)", help: "Tag \"seasonal\": a check-in email every season for past customers and leads.",
    build: () => flow({ type: "tag_added", tag: "seasonal" }, [
      email("Time for a seasonal check, {{contact.first_name}}?", "Hi {{contact.first_name}},\n\n[What should customers think about this season?] Reply to book in." + SIGN),
      wait(90), { if: lacks("do not contact"), yes: [email("Season's changing, {{contact.first_name}}", "Hi {{contact.first_name}},\n\n[Next season's tip.] Reply to book in." + SIGN),
        wait(90), { if: lacks("do not contact"), yes: [email("Quick seasonal reminder", "Hi {{contact.first_name}},\n\n[Next season's tip.] Reply to book in." + SIGN),
          wait(90), { if: lacks("do not contact"), yes: [email("Getting ready for the year ahead", "Hi {{contact.first_name}},\n\n[Next season's tip.] Reply to book in." + SIGN), untag("Seasonal")] }] }] },
    ]) },

  // Offers & promotions
  { key: "promo-offer", category: "promotions", name: "Limited-time offer (3 emails)", help: "Tag \"promo\": announces the offer, reminds after 2 days, last chance after 4. Use for Black Friday, Meta ad offers or any custom deal.",
    build: () => flow({ type: "tag_added", tag: "promo" }, [
      email("A special offer for you, {{contact.first_name}}", "Hi {{contact.first_name}},\n\n[Describe the offer, what it includes and when it ends.]\n\nReply to claim it." + SIGN),
      wait(2), stillOpen([email("Reminder: your offer ends soon", "Hi {{contact.first_name}},\n\nJust a reminder, the offer ends on [date]. Reply and we'll lock it in for you." + SIGN),
        wait(2), stillOpen([email("Last chance, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nToday's the last day for the offer. Reply before midnight to claim it." + SIGN), untag("Promo")])]),
    ]) },
  { key: "promo-birthday", category: "promotions", name: "Birthday treat", help: "Tag \"birthday\": sends a birthday offer and a reminder 5 days later.",
    build: () => flow({ type: "tag_added", tag: "birthday" }, [
      email("Happy birthday, {{contact.first_name}}!", "Hi {{contact.first_name}},\n\nHappy birthday from all of us! As a treat, here's [your birthday offer], valid for the next 2 weeks." + SIGN),
      wait(5), email("Your birthday treat is waiting", "Hi {{contact.first_name}},\n\nDon't forget your birthday offer. Reply to book it in." + SIGN), untag("Birthday"),
    ]) },
  { key: "promo-claimed", category: "promotions", name: "Offer claimed: confirm + alert", help: "Tag \"offer claimed\": confirms to the customer, alerts you and creates a task to book them in.",
    build: () => flow({ type: "tag_added", tag: "offer claimed" }, [
      notify("Offer claimed: {{contact.full_name}} · {{contact.phone}}"),
      email("You're in, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nGreat news, your offer is claimed. We'll be in touch shortly to get you booked in." + SIGN),
      task("Book in {{contact.full_name}} (offer claimed)"),
      wait(2), stillOpen([email("Let's get your offer booked in, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nYour offer is still waiting for you. Reply with a day and time that suits and we'll lock it in." + SIGN)]),
    ]) },

  // Appointments
  { key: "booked", category: "scheduling", name: "New booking: confirm + alert me", help: "Confirms the booking to the customer, tags them and alerts you.",
    build: () => flow({ type: "appointment_booked" }, [
      tag("Booked"), notify("New booking: {{contact.full_name}} · {{appointment.service}} on {{appointment.date}} at {{appointment.time}}"),
      email("You're booked in, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nYou're booked in for {{appointment.service}} on {{appointment.date}} at {{appointment.time}}.\n\nNeed to change it? {{appointment.manage_link}}" + SIGN),
      wait(1), { if: lacks("do not contact"), yes: [email("Anything we can help with before your {{appointment.service}}?", "Hi {{contact.first_name}},\n\nLooking forward to seeing you on {{appointment.date}} at {{appointment.time}}. Any questions before then, just reply.\n\nNeed to move it? {{appointment.manage_link}}" + SIGN)] },
    ]) },
  { key: "reminder", category: "scheduling", name: "Reminders 24 hours + 3 hours before", help: "A short reminder the day before, then a final one 3 hours before, each with a reschedule link.",
    build: () => flow({ type: "appointment_before", hours: 24 }, [
      email("See you tomorrow, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nA quick reminder about your {{appointment.service}} tomorrow at {{appointment.time}}.\n\nCan't make it? Reschedule here: {{appointment.manage_link}}" + SIGN),
      wait(21, "hours"), email("See you shortly, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nSee you at {{appointment.time}} today for your {{appointment.service}}.\n\nRunning late or can't make it? {{appointment.manage_link}}" + SIGN),
    ]) },
  { key: "prep", category: "scheduling", name: "Prep email 2 days before", help: "What to expect and how to prepare 2 days before, then a reminder the day before, with a link to reschedule.",
    build: () => flow({ type: "appointment_before", hours: 48 }, [
      email("Getting ready for your {{appointment.service}} on {{appointment.date}}", "Hi {{contact.first_name}},\n\nJust a note before your {{appointment.service}} on {{appointment.date}} at {{appointment.time}}.\n\n[Add anything they should know or prepare.]\n\nIf anything changes, you can reschedule or cancel here: {{appointment.manage_link}}\n\nSee you soon!" ),
      wait(1), email("See you tomorrow, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nA quick reminder about your {{appointment.service}} tomorrow at {{appointment.time}}.\n\nCan't make it? {{appointment.manage_link}}" + SIGN),
    ]) },
  { key: "review", category: "scheduling", name: "Review request after the appointment", help: "Thanks them 2 hours after it ends, asks for a Google review and sends one reminder 3 days later if they haven't left one.",
    build: () => flow({ type: "appointment_after", hours: 2 }, [
      tag("Customer"), tag("Review requested"),
      email("Thanks for coming in, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nThanks for choosing us for your {{appointment.service}} today. If you were happy, a quick Google review would mean a lot to us.\n\n[Add your Google review link here]\n\nThank you!"),
      wait(3), { if: lacks("reviewed", "do not contact"), yes: [email("A quick favour, {{contact.first_name}}?", "Hi {{contact.first_name}},\n\nIf you have 30 seconds, a review would really help us: [Add your Google review link here]\n\nThank you!" + SIGN)] },
    ]) },
  { key: "completed", category: "scheduling", name: "Appointment completed: mark as customer", help: "When an appointment is marked completed: tags them as a customer and alerts you to update the deal value.",
    build: () => flow({ type: "appointment_completed" }, [
      tag("Customer"), untag("Booked"), notify("{{contact.full_name}} completed their {{appointment.service}}. Update the deal value and mark it won."),
    ]) },
  { key: "noshow", category: "scheduling", name: "No-show: rebook", help: "Sends a friendly rebook link and adds a call-back task for the team.",
    build: () => flow({ type: "appointment_no_show" }, [
      untag("Booked"),
      email("We missed you, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nSorry we missed you for your {{appointment.service}} today. No problem at all, you can pick a new time here: {{appointment.booking_link}}\n\nTalk soon!"),
      task("Call {{contact.first_name}} to rebook (no-show)", "Missed their {{appointment.service}} on {{appointment.date}}."),
      wait(2), stillOpen([email("Still want to get booked in?", "Hi {{contact.first_name}},\n\nJust checking in. Whenever suits, you can grab a new time here: {{appointment.booking_link}}" + SIGN)]),
    ]) },
  { key: "cancel", category: "scheduling", name: "Cancelled: win back", help: "Waits a day, invites them to book again, then one last nudge 5 days later.",
    build: () => flow({ type: "appointment_cancelled" }, [
      untag("Booked"), wait(1),
      stillOpen([email("Still want to book your {{appointment.service}}?", "Hi {{contact.first_name}},\n\nWe saw your appointment was cancelled. Whenever suits you, you can book a new time here: {{appointment.booking_link}}" + SIGN),
        wait(5), stillOpen([email("We'd love to see you, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nJust a last note in case you'd still like your {{appointment.service}}. Pick a time that suits here: {{appointment.booking_link}}" + SIGN)])]),
    ]) },

  // Payments
  { key: "paid", category: "payments", name: "Payment received: thank you", help: "After an online payment: tags them as a customer, thanks them and alerts you.",
    build: () => flow({ type: "checkout_completed" }, [
      tag("Customer"), tag("Paid"), notify("Payment received from {{contact.full_name}}."),
      email("Thanks for your payment, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nThanks, your payment has come through. We'll be in touch with next steps." + SIGN),
      wait(3), { if: lacks("do not contact"), yes: [email("How is everything going, {{contact.first_name}}?", "Hi {{contact.first_name}},\n\nJust checking everything is going well since your payment. Any questions at all, reply here and we'll help." + SIGN)] },
    ]) },
  { key: "payment-failed", category: "payments", name: "Payment failed: chase politely", help: "Lets the customer know, alerts you, and creates a follow-up task if it's still not sorted after 2 days.",
    build: () => flow({ type: "payment_failed" }, [
      tag("Payment failed"), notify("Payment failed for {{contact.full_name}}."),
      email("A problem with your payment", "Hi {{contact.first_name}},\n\nYour recent payment didn't go through. It's usually an expired card. Could you update your details or reply and we'll help?" + SIGN),
      wait(2), { if: lacks("paid"), yes: [
        email("Reminder: please update your payment details", "Hi {{contact.first_name}},\n\nJust a reminder that your last payment didn't go through. Could you update your card or reply and we'll sort it with you?" + SIGN),
        task("Chase payment: {{contact.full_name}}", "Payment failed 2 days ago and hasn't been sorted."),
      ] },
    ]) },

  // Phone
  { key: "missed-call", category: "phone", name: "Missed call: text-back + call-back task", help: "When a call to the business number is missed: emails the caller, alerts you and creates a call-back task, then follows up the next day if they haven't booked. (Swap the emails for SMS once texting is live.)",
    build: () => flow({ type: "missed_call" }, [
      tag("Missed call"), notify("Missed call from {{contact.full_name}} · {{contact.phone}}. Call them back."),
      email("Sorry we missed your call, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nSorry we couldn't take your call. We'll ring you back shortly, or reply here and let us know how we can help." + SIGN),
      task("Call back {{contact.full_name}} (missed call)", "", 0),
      wait(1), stillOpen([email("Did you still need us, {{contact.first_name}}?", "Hi {{contact.first_name}},\n\nWe tried to get back to you after your call. Reply here with a good time and we'll ring you." + SIGN)]),
    ]) },

  // Recruitment
  { key: "job-application", category: "recruitment", name: "Job application received", help: "Tag \"job applicant\": thanks the applicant, alerts you, creates a review task and sends an update after 4 days unless tagged \"application reviewed\".",
    build: () => flow({ type: "tag_added", tag: "job applicant" }, [
      notify("New job application: {{contact.full_name}}"),
      email("Thanks for applying, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nThanks for your application. We'll review it and get back to you within a few days." + SIGN),
      task("Review application: {{contact.full_name}}", "", 2),
      wait(4), { if: lacks("application reviewed", "do not contact"), yes: [email("An update on your application", "Hi {{contact.first_name}},\n\nThanks for your patience. We're still going through applications and will be in touch as soon as we can." + SIGN)] },
    ]) },
  { key: "interview-reminder", category: "recruitment", name: "Interview reminder", help: "Reminds candidates the day before and again 3 hours before. Pick your interview calendar on the trigger.",
    build: () => flow({ type: "appointment_before", hours: 24 }, [
      email("Your interview tomorrow", "Hi {{contact.first_name}},\n\nLooking forward to meeting you tomorrow at {{appointment.time}}.\n\nNeed to move it? {{appointment.manage_link}}" + SIGN),
      wait(21, "hours"), email("See you shortly, {{contact.first_name}}", "Hi {{contact.first_name}},\n\nSee you at {{appointment.time}} today for your interview.\n\nNeed to move it? {{appointment.manage_link}}" + SIGN),
    ]) },

  // Admin
  { key: "spam", category: "admin", name: "Spam / do not contact: stop everything", help: "Tag \"spam\": removes them from every follow-up and nurture list and marks them do-not-contact.",
    build: () => flow({ type: "tag_added", tag: "spam" }, [
      tag("Do not contact"), untag("New lead"), untag("Nurture"), untag("Long-term nurture"), untag("Seasonal"), untag("Promo"), untag("Review requested"),
    ]) },

  // Cold outreach
  { key: "cold-email", category: "outreach", name: "Cold email follow-up (3 emails)", help: "Tag \"cold outreach\": three short emails over a week, stopping if they reply (tag \"replied\") or book. For bigger campaigns use Leads → Outreach.",
    build: () => flow({ type: "tag_added", tag: "cold outreach" }, [
      email("Quick question, {{contact.first_name}}", "Hi {{contact.first_name}},\n\n[One line on why you're getting in touch and the result you help with.]\n\nWorth a quick chat?" + SIGN),
      wait(3), { if: lacks("replied", "booked", "do not contact"), yes: [email("Re: quick question", "Hi {{contact.first_name}},\n\nJust bumping this up in case it got buried. Would a 10-minute call this week work?" + SIGN),
        wait(4), { if: lacks("replied", "booked", "do not contact"), yes: [email("Should I close your file?", "Hi {{contact.first_name}},\n\nI haven't heard back, so I'll assume now isn't the right time. If that changes, just reply." + SIGN), untag("Cold outreach")] }] },
    ]) },
];

/** Old keys still work (scheduling templates created before the library existed). */
export function findTemplate(key: string) { return AUTOMATION_TEMPLATES.find((t) => t.key === key); }
