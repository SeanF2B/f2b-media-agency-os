import test from "node:test";
import assert from "node:assert/strict";
import { applyOutcome, cleanDomain, cleanLocalPart, clientPrice, domainIdeas, dueStep, jobStatus, marketingHost, missingRecords, progress, renewalDue, resendRecords, splitName, stepsFor } from "../lib/client-email/core.mjs";
import { createResendDomains } from "../lib/client-email/resend-domains.mjs";

test("domains, addresses and names are cleaned before anything is bought", () => {
  assert.equal(cleanDomain("https://www.MurphyPlumbing.ie/contact"), "murphyplumbing.ie");
  assert.equal(cleanDomain("example.co.uk."), "example.co.uk");
  assert.equal(cleanDomain("not a domain"), "");
  assert.equal(cleanDomain("-bad.ie"), "");
  assert.equal(cleanLocalPart("Info"), "info");
  assert.equal(cleanLocalPart("aoife.murphy"), "aoife.murphy");
  assert.equal(cleanLocalPart("postmaster"), "");
  assert.equal(cleanLocalPart("a..b"), "");
  assert.equal(cleanLocalPart(".info"), "");
  assert.deepEqual(splitName("  Seán   O'Brien <x>"), { displayName: "Seán O'Brien x", firstName: "Seán", lastName: "O'Brien x" });
});

test("domain ideas put the local country first", () => {
  assert.deepEqual(domainIdeas("Murphy Plumbing Ltd").slice(0, 2), ["murphyplumbing.ie", "murphyplumbing.com"]);
  assert.equal(domainIdeas("Apex Ink", "GB")[0], "apexink.co.uk");
  assert.deepEqual(domainIdeas("!!"), []);
});

test("marketing mail uses a sub-address and Resend records become absolute DNS names", () => {
  assert.equal(marketingHost("murphyplumbing.ie"), "mail.murphyplumbing.ie");
  assert.equal(marketingHost("murphyplumbing.ie", "news"), "news.murphyplumbing.ie");
  const records = resendRecords([
    { record: "DKIM", name: "resend._domainkey.mail", type: "TXT", value: "p=MIG..." },
    { record: "SPF", name: "send.mail", type: "MX", value: "feedback-smtp.eu-west-1.amazonses.com", priority: 10 },
    { record: "SPF", name: "send.mail", type: "TXT", value: "v=spf1 include:amazonses.com ~all" },
  ], "murphyplumbing.ie");
  assert.deepEqual(records.map((r) => [r.type, r.name]), [["TXT", "resend._domainkey.mail.murphyplumbing.ie"], ["MX", "send.mail.murphyplumbing.ie"], ["TXT", "send.mail.murphyplumbing.ie"]]);
  assert.equal(records[1].priority, 10);
});

test("DNS: only missing records are created; other people's records are never overwritten", () => {
  const wanted = [
    { type: "TXT", name: "resend._domainkey.mail.x.ie", content: "p=abc" },
    { type: "MX", name: "send.mail.x.ie", content: "feedback.example.com", priority: 10 },
    { type: "TXT", name: "send.mail.x.ie", content: "v=spf1 include:amazonses.com ~all" },
    { type: "CNAME", name: "autodiscover.x.ie", content: "autodiscover.outlook.com" },
  ];
  const existing = [
    { type: "TXT", name: "resend._domainkey.mail.x.ie", content: "\"p=abc\"" },
    { type: "CNAME", name: "autodiscover.x.ie", content: "somewhere.else.com" },
  ];
  const plan = missingRecords(wanted, existing);
  assert.deepEqual(plan.ok.map((r) => r.name), ["resend._domainkey.mail.x.ie"]);
  assert.deepEqual(plan.create.map((r) => `${r.type} ${r.name}`), ["MX send.mail.x.ie", "TXT send.mail.x.ie"]);
  assert.equal(plan.conflicts.length, 1);
  assert.match(plan.conflicts[0].message, /autodiscover/);
  // A second SPF on the same name is a conflict, not a duplicate.
  const spf = missingRecords([{ type: "TXT", name: "x.ie", content: "v=spf1 include:a ~all" }], [{ type: "TXT", name: "x.ie", content: "v=spf1 include:b ~all" }]);
  assert.equal(spf.conflicts.length, 1);
  // An existing MX elsewhere means mail would split: conflict.
  const mx = missingRecords([{ type: "MX", name: "x.ie", content: "a.mail.protection.outlook.com", priority: 0 }], [{ type: "MX", name: "x.ie", content: "aspmx.l.google.com", priority: 1 }]);
  assert.equal(mx.conflicts.length, 1);
});

test("setup steps run in order, wait, retry and stop for a human", () => {
  const steps = stepsFor("inbox", { buy: true });
  assert.equal(steps[0].key, "purchase");
  assert.equal(stepsFor("inbox").some((s) => s.key === "purchase"), false);
  assert.deepEqual(stepsFor("marketing").map((s) => s.key), ["zone", "sender", "dns", "verify"]);
  const t0 = Date.parse("2026-11-22T10:00:00Z");
  let r = applyOutcome(steps, "purchase", { ok: true }, t0);
  assert.equal(dueStep(r.steps, t0).key, "zone");
  r = applyOutcome(r.steps, "zone", { waiting: true, retryInMinutes: 10 }, t0);
  assert.equal(r.status, "setup");
  assert.equal(dueStep(r.steps, t0 + 5 * 60_000), null);
  assert.equal(dueStep(r.steps, t0 + 11 * 60_000).key, "zone");
  r = applyOutcome(r.steps, "zone", { ok: false, permanent: true, message: "nope" }, t0);
  assert.equal(r.status, "failed");
  assert.equal(dueStep(r.steps, t0 + 3_600_000), null);
  // Ordinary errors retry a few times before stopping.
  let s2 = stepsFor("marketing");
  for (let i = 0; i < 3; i += 1) s2 = applyOutcome(s2, "zone", { ok: false, message: "blip" }, t0).steps;
  assert.equal(jobStatus(s2), "setup");
  s2 = applyOutcome(s2, "zone", { ok: false, message: "blip" }, t0).steps;
  assert.equal(jobStatus(s2), "failed");
  const all = stepsFor("marketing").map((s) => ({ ...s, status: "done" }));
  assert.equal(jobStatus(all), "active");
  assert.equal(progress(all), 100);
});

test("prices use the same maths as rebilling; renewals fall due each anniversary month", () => {
  assert.equal(clientPrice(10, 0.92, 100), 18.4);
  assert.equal(clientPrice(4, 1, 0), 4);
  assert.equal(renewalDue("2026-03-14T10:00:00Z", new Date("2026-03-20")), false);
  assert.equal(renewalDue("2026-03-14T10:00:00Z", new Date("2027-03-01")), true);
  assert.equal(renewalDue("2026-03-14T10:00:00Z", new Date("2027-04-01")), false);
});

test("Resend: an existing domain is reused, a sending-only key gets a clear message", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(`${init.method} ${String(url).replace("https://api.resend.com", "")}`);
    if (String(url).endsWith("/domains") && init.method === "GET") return new Response(JSON.stringify({ data: [{ id: "d1", name: "mail.x.ie", status: "pending" }] }), { status: 200 });
    if (String(url).endsWith("/domains/d1")) return new Response(JSON.stringify({ id: "d1", name: "mail.x.ie", status: "verified", records: [{ type: "TXT", name: "resend._domainkey.mail", value: "p=1" }] }), { status: 200 });
    return new Response("{}", { status: 500 });
  };
  const d = await createResendDomains("re_x", { fetchImpl }).ensure("mail.x.ie");
  assert.equal(d.id, "d1");
  assert.equal(d.status, "verified");
  assert.deepEqual(calls, ["GET /domains", "GET /domains/d1"]);
  const restricted = createResendDomains("re_x", { fetchImpl: async () => new Response(JSON.stringify({ message: "This API key is restricted to only send emails" }), { status: 401 }) });
  await assert.rejects(restricted.list(), /full-access key/);
});
