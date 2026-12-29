# Sales Call to Proposal

Turns a call transcript into a priced Google Docs proposal, a HubSpot deal and follow-up tasks.

Built by Divine Iweajunwa with **Claude Code** and **n8n**.

## How it works

Fathom posts every finished call to **/webhook/fathom-meeting-ready**. Internal meetings and very short calls are skipped.
- the contact and their open deal are found in HubSpot
- Claude reads the transcript and pulls out pains, goals, budget (with the client's own words), go-live date, decision makers, objections and promised next steps
- recommended items must come from the **price book in Settings**; unknown items are dropped and totals are worked out in code, never by the model
- a copy of the proposal template is filled in (Google Docs), the deal gets the amount, stage and close date, and our next steps become HubSpot tasks
- the rep gets a Slack summary with the draft link and anything to check (over budget, missing info, low confidence)

## Flow

Pink steps start the workflow. Orange steps use AI.

```mermaid
flowchart TD
  n1(["Fathom: meeting ready"]):::trigger
  n2["Settings"]
  n3["Read meeting"]
  n4{"External sales call?"}
  n5["Skip: internal or short call"]
  n6["HubSpot: find contact"]
  n7["HubSpot: open deals"]
  n8["Prepare Claude request"]
  n9["Claude: read the call"]:::ai
  n10["Build proposal"]
  n11{"Proposal ready?"}
  n12["Slack: flag for the rep"]
  n13["Drive: copy template"]
  n14["Docs: fill in proposal"]
  n15{"Deal exists?"}
  n16["HubSpot: update deal"]
  n17["HubSpot: create deal"]
  n18["Task list"]
  n19["HubSpot: create tasks"]
  n20["Slack message"]
  n21["Slack: post to sales"]
  n1 --> n2
  n2 --> n3
  n3 --> n4
  n4 -->|yes| n6
  n4 -->|no| n5
  n6 --> n7
  n7 --> n8
  n8 --> n9
  n9 --> n10
  n10 --> n11
  n11 -->|yes| n13
  n11 -->|no| n12
  n13 --> n14
  n14 --> n15
  n15 -->|yes| n16
  n15 -->|no| n17
  n16 --> n18
  n17 --> n18
  n18 --> n19
  n19 --> n20
  n20 --> n21
  classDef trigger fill:#fde8e4,stroke:#ea4b71,color:#1f1f1f
  classDef ai fill:#f6e7d8,stroke:#d97757,color:#1f1f1f
```

## Connections it needs

| Credential | n8n type | Used by |
| --- | --- | --- |
| HubSpot private app token | HubSpot App Token | HubSpot: find contact, HubSpot: open deals, HubSpot: update deal, HubSpot: create deal, HubSpot: create tasks |
| Claude API key (x-api-key) | Header Auth | Claude: read the call |
| Slack bot token (Bearer) | Header Auth | Slack: flag for the rep, Slack: post to sales |
| Google Drive (client account) | Google Drive OAuth2 | Drive: copy template |
| Google Docs (proposals account) | Google Docs OAuth2 | Docs: fill in proposal |

## Setup

1. Download [`workflow.json`](workflow.json).
2. In n8n, create a new workflow, open the **⋯** menu and choose **Import from file**.
3. Open each step that is missing a credential and choose your own.
4. Open the **Settings** step and replace the sample company details, ids and limits.
5. The file includes pinned sample data for the trigger and the outside services (11 steps), so you can see what each step receives.
6. Check the results, then switch the workflow on.

**What to prepare:** Fathom webhook, HubSpot private app, Google Drive + Docs OAuth2, Slack bot, Claude key. Template placeholders: {{CLIENT_COMPANY}}, {{SCOPE}}, {{ONE_OFF_TOTAL}} and the rest in **Build proposal**.

The workflow was built on n8n 2.50. It comes switched off, with sample company details and no saved credentials.

## Code and tests

| File | What is in it |
| --- | --- |
| [`workflow.json`](workflow.json) | The importable workflow (21 steps) |
| [`logic.js`](logic.js) | The functions inside the Code steps |
| [`test.js`](test.js) | 8 tests on fictional sample data, with mocked API answers |
| [`samples.json`](samples.json) | The sample data |

```bash
npm test
```
