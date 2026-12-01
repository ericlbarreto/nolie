# 07. Family and contacts

> Status: **[Proposal]**. Nothing built yet. Last updated: 2026-11-18. Owner: Robério (screens) with the API.

## Why

The alert has to reach the right people. The team called the family registration the **core of the platform**: register the family members and their phone numbers, and the system reaches them when something happens.

## What to register

| Entity | Fields *[Proposal]* |
|---|---|
| **Elderly person** | name, optional photo, home address (for the alert message), notes the family wants the responder to know |
| **Wristband** | id, which person it belongs to, status (online, battery, last seen) |
| **Family member / contact** | name, relationship, phone number, order of priority, whether they accept automated phone calls |
| **Responsible person (owner)** | the account holder who manages contacts and sees reports |

## Rules *[Proposal]*

- A contact can be called by the AI agent **only if they agreed** to be contacted by an automated agent (`04-alarms-and-escalation.md`, `10-privacy-lgpd-security.md`).
- Contacts have a **priority order**; if the first does not acknowledge in a set time, the next is tried.
- Phone numbers are personal data: store them securely, show them only to authorized users.
- For demos and tests use **only team members' numbers**, never real third parties.

## Screens *[Proposal]*

- Register or edit a person, a wristband and contacts.
- Pair a wristband with a person.
- Test notification ("send a test alert to this contact").

## Family screen (built)

Settings page `/config/:userId`, tab **Família** (`web/src/features/settings/`). It works at 375 px.

- **People:** add and remove family members (name, relation, phone). The owner cannot be removed.
- **Channels:** two switches per person, "Receber WhatsApp" and "Receber ligação automática". Switching on the call is the person's consent to automated calls.
- **Order of alerts:** the steps (who, by which channel), the wait before the next step and the delay before the app tells the family to call SAMU. Saved with one `PUT /api/persons/:personId/escalation-policy`; it applies to the next incident. `phone_call` is refused without consent to automated calls.
- Removing someone drops their steps and unassigns their open tasks.
- **Refusals (409):** `cannot_remove_owner`, `last_whatsapp` (someone must still receive WhatsApp), `last_step` (the order cannot become empty), `phone_in_use` (one phone per family, with or without the extra 9).
- "Editar família" on **Quem cuida** opens this tab.
- The same settings page has **Remédios** (name, dose, what it is for); see `27-active-listening-api.md`. There is no Médicos tab: the Nolie does not message doctors to book a visit (`message_doctor` was retired on 2026-11-30; old actions of that kind still read).

## Open

- **[Open]** Authentication for the dashboard (the Mento prototype had none; Nolie handles sensitive data and probably needs login).
- **[Open]** Multiple elderly people per family account?
- **[Open]** How a wristband is paired with a Wi-Fi network at the person's home (the wristband needs the home Wi-Fi name and password, and has no keyboard). A setup page or a pairing step is needed.
