// Runs the workflow logic on the fictional sample data in samples.json. Run: node test.js
const assert = require('assert');
const L = require('./logic');
const S = require('./samples.json');
S.claude = (data) => ({ type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(data) }] });

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok  ' + name); };

const s1 = S.settings;
const r1 = L.readMeeting(S.fathomHook.body, s1);
test('meeting is a 31-minute external call', () => { assert.ok(r1.ok); assert.strictEqual(r1.meeting.minutes, 31); assert.deepStrictEqual(r1.meeting.external.map((e) => e.email), ['daniel@greenfieldlandscapes.example']); });
test('internal meetings are skipped', () => {
  const b = { ...S.fathomHook.body, calendar_invitees: S.fathomHook.body.calendar_invitees.filter((i) => !i.is_external) };
  assert.strictEqual(L.readMeeting(b, s1).ok, false);
});
const p1 = L.buildProposal(L.readClaude(S.proposalAnswer), r1.meeting, S.hubspotDeals.results[0], S.hubspotContact.results[0], s1);
test('proposal totals come from the price book', () => { assert.strictEqual(p1.one_off, 6600); assert.strictEqual(p1.monthly, 120); assert.strictEqual(p1.close_date, '2027-02-28'); });
test('existing deal is updated, tasks only for our side', () => { assert.strictEqual(p1.deal_request.found, true); assert.strictEqual(p1.tasks.length, 2); assert.ok(p1.tasks[0].hs_timestamp.startsWith('2026-12-30')); });
test('unknown SKUs are dropped and over-budget is flagged', () => {
  const bad = JSON.parse(S.proposalAnswer.content[0].text);
  bad.recommended_items.push({ sku: 'APP-BUILD', qty: 1, reason: 'x' }, { sku: 'SEO-MONTHLY', qty: 1, reason: 'y' });
  bad.budget.amount = 5000;
  const p = L.buildProposal(L.readClaude(S.claude(bad)), r1.meeting, null, S.hubspotContact.results[0], s1);
  assert.ok(p.flags.some((f) => f.includes('APP-BUILD'))); assert.ok(p.flags.some((f) => f.includes('above the stated budget'))); assert.strictEqual(p.deal_request.found, false);
});
const docs = L.docsRequests(p1.replacements);
test('every template field is replaced', () => assert.strictEqual(docs.requests.length, 12));
const slack1 = L.proposalSlack(p1, r1.meeting, S.driveCopy.id, '29011223344', s1);
test('slack summary has the doc link and checks', () => { assert.ok(slack1.includes(S.driveCopy.id)); assert.ok(slack1.includes('Still to confirm')); });

test('the workflow file is wired correctly, switched off and holds no saved credential', () => {
  const wf = require('./workflow.json');
  const names = new Set(wf.nodes.map((n) => n.name));
  assert.equal(names.size, wf.nodes.length, 'step names are unique');
  assert.equal(wf.active, false);
  for (const [from, outputs] of Object.entries(wf.connections)) {
    assert.ok(names.has(from), 'unknown step ' + from);
    for (const target of outputs.main.flat()) assert.ok(names.has(target.node), 'unknown step ' + target.node);
  }
  for (const n of wf.nodes) for (const c of Object.values(n.credentials || {})) assert.equal(c.id, null, n.name + ' carries a saved credential');
});

console.log('\n' + passed + ' tests passed');
