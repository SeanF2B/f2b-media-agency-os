import assert from "node:assert/strict";
import test from "node:test";
import { allowedClientIds, canSeeClient, isAgencyAdmin, isSubAccountMember, normalizeStaffClientAccess } from "../lib/client-scope.mjs";

const ws = {
  ownerId: "cloudflare-access:owner@agency.ie",
  settings: { adminEmail: "owner@agency.ie" },
  clients: [{ id: "c1" }, { id: "c2" }, { id: "c3" }],
  tasks: [{ id: "t1", clientId: "c2", assigneeId: "s-staff" }, { id: "t2", clientId: "", assigneeId: "s-staff" }],
  staff: [
    { id: "s-owner", email: "owner@agency.ie", role: "Owner" },
    { id: "s-admin", email: "admin@agency.ie", role: "Admin" },
    { id: "s-sub", email: "sub@client1.ie", role: "Sub-account Admin", staffType: "subaccount", clientAccessIds: ["c1"] },
    { id: "s-sub-nolist", email: "nolist@client.ie", role: "Sub-account User" },
    { id: "s-sub-typed", email: "typed@client.ie", role: "Admin", staffType: "subaccount" },
    { id: "s-am", email: "am@agency.ie", role: "Account Manager" },
    { id: "s-staff", email: "staff@agency.ie", role: "Staff" },
    { id: "bot", email: "", role: "AI agent", isBot: true },
  ],
};
const u = (email) => ({ userId: `cloudflare-access:${email}`, email });

test("owner, saved admin email and agency Admin see every client", () => {
  assert.equal(allowedClientIds(ws, u("owner@agency.ie")), null);
  assert.equal(allowedClientIds(ws, u("admin@agency.ie")), null);
  assert.equal(allowedClientIds({ ...ws, ownerId: "legacy-id" }, u("owner@agency.ie")), null);
});

test("sub-account staff only see their own client", () => {
  assert.deepEqual([...allowedClientIds(ws, u("sub@client1.ie"))], ["c1"]);
  assert.equal(canSeeClient(allowedClientIds(ws, u("sub@client1.ie")), "c2"), false);
});

test("a sub-account person with no client list sees nothing (fails closed)", () => {
  assert.equal(allowedClientIds(ws, u("nolist@client.ie")).size, 0);
});

test("staffType subaccount is never treated as an agency Admin, even with role Admin", () => {
  assert.equal(isAgencyAdmin(ws, u("typed@client.ie")), false);
  assert.equal(allowedClientIds(ws, u("typed@client.ie")).size, 0);
});

test("agency staff: Account Manager sees all clients, Staff only clients of their own tasks", () => {
  assert.equal(allowedClientIds(ws, u("am@agency.ie")).size, 3);
  assert.deepEqual([...allowedClientIds(ws, u("staff@agency.ie"))], ["c2"]);
});

test("strangers and spoofed ids get nothing", () => {
  assert.equal(allowedClientIds(ws, u("random@gmail.com")).size, 0);
  assert.equal(allowedClientIds(ws, { userId: "s-sub", email: "x@y.z" }).size, 1);
  assert.equal(isAgencyAdmin(ws, { userId: "bot", email: "" }), false);
});

test("blank client ids (agency-level items) are admin-only", () => {
  assert.equal(canSeeClient(null, ""), true);
  assert.equal(canSeeClient(new Set(["c1"]), ""), false);
  assert.equal(canSeeClient(new Set(["c1"]), undefined), false);
});

test("unknown client ids in a person's list are ignored", () => {
  const w = { ...ws, staff: [{ id: "x", email: "x@c.ie", role: "Sub-account User", clientAccessIds: ["c1", "deleted"] }] };
  assert.deepEqual([...allowedClientIds(w, u("x@c.ie"))], ["c1"]);
});

test("saving staff gives every sub-account person a client list", () => {
  const out = normalizeStaffClientAccess(ws.staff);
  assert.deepEqual(out.find((m) => m.id === "s-sub-nolist").clientAccessIds, []);
  assert.deepEqual(out.find((m) => m.id === "s-sub-typed").clientAccessIds, []);
  assert.deepEqual(out.find((m) => m.id === "s-sub").clientAccessIds, ["c1"]);
  assert.equal("clientAccessIds" in out.find((m) => m.id === "s-am"), false);
  assert.equal(isSubAccountMember(out.find((m) => m.id === "bot")), false);
});
