import type { WhatsAppClient } from "../alerts/escalation/providers/whatsapp-client.js";
import type { Repository } from "../db/repository.js";
import type { SymptomAlert, WeeklySummary } from "./summary.js";
import { weeklySummaryText } from "./summary.js";

export interface NotifierDeps {
  repo: Repository;
  whatsapp: WhatsAppClient;
  /** Names of the approved templates. */
  templates: { symptom: string; weekly: string };
  language?: string;
}

export interface NotifyResult {
  caregiver_id: string;
  ok: boolean;
  error?: string;
}

/**
 * Messages that are not part of a fall: a symptom the voice side heard, and the weekly summary.
 * They go only to caregivers who listed WhatsApp as a channel (the same consent the fall alert uses).
 */
export class Notifier {
  constructor(private readonly deps: NotifierDeps) {}

  private async send(personId: string, template: string, params: (caregiverName: string) => string[]): Promise<NotifyResult[]> {
    const { repo, whatsapp, language = "pt_BR" } = this.deps;
    const memberships = (await repo.listMemberships(personId)).filter((m) => m.channels.includes("whatsapp_message"));
    const results: NotifyResult[] = [];
    for (const membership of memberships) {
      const caregiver = await repo.getCaregiver(membership.caregiver_id);
      if (!caregiver) continue;
      const sent = await whatsapp.sendTemplate({
        to: caregiver.phone,
        template,
        language,
        params: params(caregiver.name),
      });
      results.push(sent.ok ? { caregiver_id: caregiver.caregiver_id, ok: true } : { caregiver_id: caregiver.caregiver_id, ok: false, error: sent.error });
    }
    return results;
  }

  /** Template body: {{1}} person, {{2}} symptom and detail. */
  async symptomAlert(alert: SymptomAlert): Promise<NotifyResult[] | undefined> {
    const person = await this.deps.repo.getPerson(alert.person_id);
    if (!person) return undefined;
    const what = alert.detail ? `${alert.symptom} (${alert.detail})` : alert.symptom;
    return this.send(alert.person_id, this.deps.templates.symptom, () => [person.display_name, what]);
  }

  /** Template body: {{1}} person, {{2}} period, {{3}} the week in one line. */
  async weeklySummary(summary: WeeklySummary): Promise<NotifyResult[] | undefined> {
    const person = await this.deps.repo.getPerson(summary.person_id);
    if (!person) return undefined;
    const period = `${summary.period_start} a ${summary.period_end}`;
    return this.send(summary.person_id, this.deps.templates.weekly, () => [person.display_name, period, weeklySummaryText(summary)]);
  }
}
