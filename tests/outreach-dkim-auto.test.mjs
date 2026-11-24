import test from "node:test";
import assert from "node:assert/strict";
import { createMicrosoftClient, DKIM_PERMISSION_HELP } from "../lib/outreach/providers/microsoft-graph.mjs";

const jwt = (roles) => `x.${Buffer.from(JSON.stringify({ roles })).toString("base64url")}.y`;

function fakeFetch({ roles = ["Exchange.ManageAsApp"], exists = false, cnameLive = true } = {}) {
  const calls = [];
  const state = { exists, enabled: false };
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (url.includes("/oauth2/v2.0/token")) return json(200, { access_token: String(init.body).includes("outlook.office365.com") ? jwt(roles) : "graph", expires_in: 3600 });
    if (url.includes("/organization")) return json(200, { value: [{ verifiedDomains: [{ name: "f2b.onmicrosoft.com", isInitial: true }] }] });
    if (url.includes("/InvokeCommand")) {
      const { CmdletInput: { CmdletName, Parameters } } = JSON.parse(init.body);
      const cfg = () => ({ Domain: "getacme.com", Enabled: state.enabled, Selector1CNAME: "selector1-getacme-com._domainkey.f2b.r-v1.dkim.mail.microsoft", Selector2CNAME: "selector2-getacme-com._domainkey.f2b.r-v1.dkim.mail.microsoft" });
      if (CmdletName === "Get-DkimSigningConfig") return state.exists ? json(200, { value: [cfg()] }) : json(400, { error: { message: "The operation couldn't be performed because object 'getacme.com' couldn't be found." } });
      if (CmdletName === "New-DkimSigningConfig") { assert.equal(Parameters.KeySize, 2048); state.exists = true; return json(200, { value: [cfg()] }); }
      if (CmdletName === "Set-DkimSigningConfig") { if (!cnameLive) return json(400, { error: { message: "CNAME record does not exist for this config." } }); state.enabled = true; return json(200, { value: [] }); }
    }
    return json(404, {});
  };
  return { fetchImpl, calls, state };
}

const creds = { tenantId: "t1", clientId: "c1", clientSecret: "s1" };

test("creates DKIM keys, then enables signing through the Exchange admin API", async () => {
  const fake = fakeFetch();
  const client = createMicrosoftClient(creds, { fetchImpl: fake.fetchImpl, sleepImpl: async () => {} });
  assert.equal(await client.dkimConfig("getacme.com"), null);
  const created = await client.dkimCreate("getacme.com");
  assert.match(created.Selector1CNAME, /^selector1-getacme-com\._domainkey\./);
  const enabled = await client.dkimEnable("getacme.com");
  assert.equal(enabled.Enabled, true);
  const invoke = fake.calls.find((call) => call.url.includes("/InvokeCommand"));
  assert.equal(invoke.url, "https://outlook.office365.com/adminapi/beta/t1/InvokeCommand");
  assert.match(invoke.init.headers["X-AnchorMailbox"], /^APP:SystemMailbox\{bb558c35-97f1-4cb9-8ff7-d53741dc928c\}@f2b\.onmicrosoft\.com$/);
});

test("CNAME not visible yet surfaces as an Exchange error (engine waits and retries)", async () => {
  const fake = fakeFetch({ exists: true, cnameLive: false });
  const client = createMicrosoftClient(creds, { fetchImpl: fake.fetchImpl, sleepImpl: async () => {} });
  await assert.rejects(client.dkimEnable("getacme.com"), (error) => /CNAME record does not exist/.test(error.message) && !error.needsExchangePermission);
});

test("missing Exchange.ManageAsApp gives the one-time permission instructions", async () => {
  const fake = fakeFetch({ roles: ["User.ReadWrite.All"] });
  const client = createMicrosoftClient(creds, { fetchImpl: fake.fetchImpl, sleepImpl: async () => {} });
  await assert.rejects(client.dkimConfig("getacme.com"), (error) => error.needsExchangePermission === true && error.message.includes("Exchange.ManageAsApp") && error.message === DKIM_PERMISSION_HELP);
});
