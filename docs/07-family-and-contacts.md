# 07. Family and contacts

> Status: **[Proposal]**. Nothing built yet. Last updated: 2026-11-18. Owner: Roberto (screens) with the API.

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

## Open

- **[Open]** Authentication for the dashboard (the Mento prototype had none; Nolie handles sensitive data and probably needs login).
- **[Open]** Multiple elderly people per family account?
- **[Open]** How a wristband is paired with a Wi-Fi network at the person's home (the wristband needs the home Wi-Fi name and password, and has no keyboard). A setup page or a pairing step is needed.
