// Run: node --experimental-strip-types --test tests/crm-contact-io.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { buildMatchIndex, emailKey, findDuplicateGroups, guessMapping, parseCsv, phoneKey, rowsFromCsv, toCsv } from "../lib/crm-contact-io.ts";

test("phone numbers match across formats", () => {
  assert.equal(phoneKey("087 123 4567"), phoneKey("+353 87 123 4567"));
  assert.equal(phoneKey("00353871234567"), phoneKey("(087) 1234567"));
  assert.equal(phoneKey("07700 900123"), phoneKey("+44 7700 900123"));
  assert.equal(phoneKey("123"), "");
  assert.equal(emailKey(" Pat@ProRoofers.ie "), "pat@proroofers.ie");
  assert.equal(emailKey("not an email"), "");
});

test("CSV parsing handles quotes, newlines, BOM and semicolons", () => {
  const rows = parseCsv('﻿Name,Email,Notes\r\n"Murphy, Sean",sean@x.ie,"line one\nline ""two"""\r\n,,\r\n');
  assert.deepEqual(rows, [["Name", "Email", "Notes"], ["Murphy, Sean", "sean@x.ie", 'line one\nline "two"']]);
  assert.deepEqual(parseCsv("a;b\n1;2"), [["a", "b"], ["1", "2"]]);
});

test("GoHighLevel export headers map automatically and full names split", () => {
  assert.deepEqual(guessMapping(["First Name", "Last Name", "Phone", "Email", "Business Name", "Tags", "Source", "Created"]), ["firstName", "lastName", "phone", "email", "company", "tags", "source", ""]);
  const map = guessMapping(["Name", "Mobile", "E-mail address"]);
  assert.deepEqual(map, ["fullName", "phone", "email"]);
  const rows = rowsFromCsv([["Aoife Mary Byrne", "087 000 1111", "AOIFE@X.IE"], ["", "", ""]], map);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].firstName, "Aoife"); assert.equal(rows[0].lastName, "Mary Byrne"); assert.equal(rows[0].email, "aoife@x.ie");
});

test("duplicates group by shared email or phone, transitively", () => {
  const contacts = [
    { id: "a", email: "pat@x.ie", phone: "" },
    { id: "b", email: "PAT@x.ie", phone: "+353 87 123 4567" },
    { id: "c", email: "other@x.ie", phone: "0871234567" },
    { id: "d", email: "solo@x.ie", phone: "0861112222" },
  ];
  const groups = findDuplicateGroups(contacts);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].contacts.map((c) => c.id).sort(), ["a", "b", "c"]);
  assert.equal(groups[0].reason, "Same email & phone");
  assert.equal(buildMatchIndex(contacts).find({ phone: "+353861112222" })?.id, "d");
  assert.equal(buildMatchIndex(contacts).find({ email: "nobody@x.ie" }), undefined);
});

test("CSV export neutralises formulas but keeps phone numbers", () => {
  const csv = toCsv(["Name", "Phone", "Notes"], [["=HYPERLINK(1)", "+353 87 123 4567", 'He said "hi", ok']]);
  assert.equal(csv, 'Name,Phone,Notes\r\n"\'=HYPERLINK(1)",+353 87 123 4567,"He said ""hi"", ok"');
  assert.deepEqual(parseCsv(csv)[1], ["'=HYPERLINK(1)", "+353 87 123 4567", 'He said "hi", ok']);
});
