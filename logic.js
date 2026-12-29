// The functions inside this workflow's Code steps, in one file so they are easy to read and test.
// n8n Code steps cannot import files, so each step in workflow.json carries its own copy.

function claudeBody(o) {
  const content = [];
  if (o.pdfBase64) content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: o.pdfBase64 } });
  const messages = (o.history || []).map((m) => ({ role: m.role, content: m.content }));
  const last = messages[messages.length - 1];
  if (last && last.role === 'user') { messages.pop(); content.push({ type: 'text', text: last.content }); } // keep roles alternating
  content.push({ type: 'text', text: o.user });
  messages.push({ role: 'user', content });
  return {
    model: o.model,
    max_tokens: o.maxTokens || 8000,
    system: o.system,
    output_config: { effort: o.effort || 'low', format: { type: 'json_schema', schema: o.schema } },
    fallbacks: 'default',
    messages,
  };
}

function readClaude(res) {
  if (!res || typeof res !== 'object') return { ok: false, problem: 'No answer from Claude' };
  if (res.type === 'error' || res.error) {
    const e = res.error;
    return { ok: false, problem: 'Claude API error: ' + ((e && (e.message || (typeof e === 'string' && e))) || 'unknown') };
  }
  if (res.stop_reason === 'refusal') return { ok: false, problem: 'Claude declined this request' };
  if (res.stop_reason === 'schema_enforcement_failed') return { ok: false, problem: 'Answer did not match the expected format' };
  if (res.stop_reason === 'max_tokens') return { ok: false, problem: 'Answer was cut off' };
  const block = (res.content || []).find((b) => b.type === 'text');
  if (!block) return { ok: false, problem: 'Answer had no text' };
  try { return { ok: true, data: JSON.parse(block.text) }; } catch (e) { return { ok: false, problem: 'Answer was not valid JSON' }; }
}

function ymd(d) {
  const x = new Date(d);
  return x.getUTCFullYear() + '-' + String(x.getUTCMonth() + 1).padStart(2, '0') + '-' + String(x.getUTCDate()).padStart(2, '0');
}

function addDays(dateText, days) {
  const d = new Date(dateText + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return ymd(d);
}

function money(n, cur) {
  const sym = { GBP: '£', USD: '$', EUR: '€' }[cur || 'GBP'] || '';
  return sym + Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function readMeeting(body, s) {
  const b = body || {};
  const invitees = b.calendar_invitees || [];
  const ours = (e) => String(e || '').toLowerCase().endsWith('@' + s.OUR_DOMAIN);
  const external = invitees.filter((i) => i.email && (i.is_external === true || !ours(i.email)))
    .map((i) => ({ name: i.name || '', email: String(i.email).toLowerCase() }));
  const start = Date.parse(b.recording_start_time || b.scheduled_start_time || '');
  const end = Date.parse(b.recording_end_time || b.scheduled_end_time || '');
  const minutes = start && end ? Math.round((end - start) / 60000) : 0;
  const lines = (b.transcript || []).map((t) => '[' + (t.timestamp || '') + '] ' + ((t.speaker && t.speaker.display_name) || 'Speaker') + ': ' + String(t.text || '').trim());
  const transcript = lines.join('\n').slice(0, s.MAX_TRANSCRIPT_CHARS);
  const meeting = {
    id: String(b.recording_id || ''), title: b.meeting_title || b.title || 'Call', date: ymd(start || Date.now()), minutes,
    url: b.share_url || b.url || '', rep: b.recorded_by || {}, external, transcript, summary: (b.default_summary && b.default_summary.markdown_formatted) || '',
  };
  if (!external.length) return { ok: false, reason: 'No external attendees, so this was an internal meeting', meeting };
  if (minutes < s.MIN_MINUTES) return { ok: false, reason: 'Call was shorter than ' + s.MIN_MINUTES + ' minutes', meeting };
  if (lines.length < 5) return { ok: false, reason: 'Transcript is missing or too short', meeting };
  return { ok: true, meeting };
}

function proposalSchema() {
  const str = { type: 'string' };
  const nstr = { type: ['string', 'null'] };
  const nnum = { type: ['number', 'null'] };
  const list = { type: 'array', items: str };
  return {
    type: 'object', additionalProperties: false,
    required: ['is_sales_call', 'client', 'summary', 'pains', 'goals', 'current_tools', 'budget', 'timeline', 'decision_makers', 'objections', 'recommended_items', 'next_steps', 'missing_info', 'confidence'],
    properties: {
      is_sales_call: { type: 'boolean' },
      client: { type: 'object', additionalProperties: false, required: ['company', 'contact_name', 'contact_role'], properties: { company: str, contact_name: str, contact_role: nstr } },
      summary: str,
      pains: list, goals: list, current_tools: list,
      budget: { type: 'object', additionalProperties: false, required: ['amount', 'currency', 'quote'], properties: { amount: nnum, currency: nstr, quote: nstr } },
      timeline: { type: 'object', additionalProperties: false, required: ['target_date', 'quote'], properties: { target_date: nstr, quote: nstr } },
      decision_makers: list, objections: list,
      recommended_items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['sku', 'qty', 'reason'], properties: { sku: str, qty: { type: 'integer' }, reason: str } } },
      next_steps: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['owner', 'task', 'due_date'], properties: { owner: { type: 'string', enum: ['us', 'client'] }, task: str, due_date: nstr } } },
      missing_info: list,
      confidence: { type: 'number' },
    },
  };
}

function proposalPrompt(s) {
  return [
    'You read sales call transcripts for ' + s.COMPANY + ', a web design and automation agency, and turn them into the facts a proposal needs.',
    'Price book (recommend only these SKUs, never invent one):',
    s.PRICE_BOOK.map((p) => '- ' + p.sku + ': ' + p.name + ' (' + money(p.price, s.CURRENCY) + (p.monthly ? ' per month' : '') + ')').join('\n'),
    'Rules:',
    '- Use only what the client actually said. Quote their words for budget and timeline. If they gave no budget, amount is null.',
    '- Dates are YYYY-MM-DD, worked out from the meeting date. Use null when no date was given or implied.',
    '- next_steps: one line per promise made on the call, owner "us" for our team and "client" for theirs.',
    '- missing_info: anything a proposal still needs that the call did not settle.',
    '- is_sales_call is false for support, internal or recruitment calls.',
  ].join('\n');
}

function proposalUser(m, deals) {
  return 'Meeting date: ' + m.date + '\nMeeting: ' + m.title + ' (' + m.minutes + ' minutes)\nClient attendees: ' + m.external.map((e) => e.name + ' <' + e.email + '>').join(', ') +
    '\nOpen deals for this contact: ' + (deals.length ? deals.map((d) => d.properties.dealname + ' (' + d.properties.dealstage + ')').join('; ') : 'none') +
    '\n\nTranscript:\n' + m.transcript;
}

function buildProposal(read, m, deal, contact, s) {
  if (!read.ok) return { ok: false, problem: read.problem };
  const d = read.data;
  if (!d.is_sales_call) return { ok: false, problem: 'Claude did not read this as a sales call' };
  const flags = [];
  const items = [];
  for (const r of d.recommended_items) {
    const p = s.PRICE_BOOK.find((x) => x.sku === r.sku);
    if (!p) { flags.push('Dropped unknown item ' + r.sku); continue; }
    const qty = Math.max(1, Math.round(r.qty || 1));
    items.push({ sku: p.sku, name: p.name, qty, price: p.price, monthly: !!p.monthly, total: p.price * qty, reason: r.reason });
  }
  if (!items.length) return { ok: false, problem: 'No items from the price book fit this call' };
  const oneOff = items.filter((i) => !i.monthly).reduce((a, i) => a + i.total, 0);
  const monthly = items.filter((i) => i.monthly).reduce((a, i) => a + i.total, 0);
  const budget = d.budget.amount;
  if (budget == null) flags.push('Budget not stated on the call');
  else if (oneOff > budget * (1 + s.BUDGET_SLACK)) flags.push('One-off total ' + money(oneOff, s.CURRENCY) + ' is above the stated budget of ' + money(budget, s.CURRENCY) + ': offer a phased start');
  const valid = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && x >= m.date;
  const close = valid(d.timeline.target_date) ? d.timeline.target_date : addDays(m.date, s.DEFAULT_CLOSE_DAYS);
  if (!valid(d.timeline.target_date)) flags.push('No usable go-live date, close date set ' + s.DEFAULT_CLOSE_DAYS + ' days out');
  if (d.confidence < s.MIN_CONFIDENCE) flags.push('Low confidence (' + d.confidence + '): check the notes before sending');
  for (const x of d.missing_info) flags.push('Still to confirm: ' + x);
  const bullets = (a) => a.map((x) => '• ' + x).join('\n');
  const scope = items.map((i) => '• ' + i.name + (i.qty > 1 ? ' x' + i.qty : '') + ' — ' + money(i.total, s.CURRENCY) + (i.monthly ? ' per month' : '') + '\n   ' + i.reason).join('\n');
  const steps = d.next_steps.map((n) => '• ' + (n.owner === 'us' ? s.COMPANY : d.client.company) + ': ' + n.task + (n.due_date ? ' (by ' + n.due_date + ')' : ''));
  const replacements = {
    '{{CLIENT_COMPANY}}': d.client.company,
    '{{CONTACT_NAME}}': d.client.contact_name,
    '{{PROPOSAL_DATE}}': m.date,
    '{{VALID_UNTIL}}': addDays(m.date, s.VALID_DAYS),
    '{{SUMMARY}}': d.summary,
    '{{CHALLENGES}}': bullets(d.pains),
    '{{GOALS}}': bullets(d.goals),
    '{{SCOPE}}': scope,
    '{{ONE_OFF_TOTAL}}': money(oneOff, s.CURRENCY),
    '{{MONTHLY_TOTAL}}': monthly ? money(monthly, s.CURRENCY) + ' per month' : 'None',
    '{{TIMELINE}}': d.timeline.quote ? '"' + d.timeline.quote + '"' + (valid(d.timeline.target_date) ? ' (target ' + d.timeline.target_date + ')' : '') : 'To agree',
    '{{NEXT_STEPS}}': steps.join('\n'),
  };
  const dealProps = {
    amount: String(oneOff), dealstage: s.STAGE_PROPOSAL, closedate: close + 'T12:00:00.000Z',
    description: d.summary.slice(0, 1000), hs_next_step: (d.next_steps.find((n) => n.owner === 'us') || {}).task || '',
  };
  const deal_request = deal
    ? { found: true, id: deal.id, properties: dealProps }
    : { found: false, properties: { ...dealProps, dealname: d.client.company + ' - Website & automation', pipeline: 'default' },
      associations: contact ? [{ to: { id: contact.id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] }] : [] };
  const tasks = d.next_steps.filter((n) => n.owner === 'us').map((n) => ({
    hs_task_subject: n.task.slice(0, 200), hs_task_body: 'From the call "' + m.title + '" on ' + m.date + '. ' + m.url,
    hs_timestamp: (valid(n.due_date) ? n.due_date : addDays(m.date, 2)) + 'T09:00:00.000Z', hs_task_status: 'NOT_STARTED', hs_task_priority: 'HIGH', hs_task_type: 'TODO',
  }));
  return {
    ok: true, client: d.client, items, one_off: oneOff, monthly, close_date: close, flags, replacements,
    doc_name: 'Proposal - ' + d.client.company + ' - ' + m.date, deal_request, tasks, next_steps: steps, summary: d.summary,
  };
}

function docsRequests(replacements) {
  return { requests: Object.entries(replacements).map(([find, text]) => ({ replaceAllText: { containsText: { text: find, matchCase: true }, replaceText: text } })) };
}

function proposalSlack(p, m, docId, dealId, s) {
  const lines = [
    '*Proposal draft ready: ' + p.client.company + '*',
    'Call: ' + m.title + ' (' + m.minutes + ' min, ' + m.date + ') ' + m.url,
    'Draft: https://docs.google.com/document/d/' + docId + '/edit',
    'HubSpot deal ' + dealId + ': ' + money(p.one_off, s.CURRENCY) + ' one-off' + (p.monthly ? ' + ' + money(p.monthly, s.CURRENCY) + '/month' : '') + ', close date ' + p.close_date,
    '',
    '*Scope*',
    ...p.items.map((i) => '• ' + i.name + ' — ' + money(i.total, s.CURRENCY) + (i.monthly ? '/month' : '')),
    '',
    '*Next steps*',
    ...p.next_steps,
  ];
  if (p.flags.length) lines.push('', '*Check before sending*', ...p.flags.map((f) => '• ' + f));
  return lines.join('\n');
}

module.exports = {
  claudeBody,
  readClaude,
  ymd,
  addDays,
  money,
  readMeeting,
  proposalSchema,
  proposalPrompt,
  proposalUser,
  buildProposal,
  docsRequests,
  proposalSlack,
};
