import type { Repository } from "../db/repository.js";
import { updateIncidentWithRetry } from "../db/update.js";
import type { Incident, TriageVerdict } from "../db/types.js";
import type { TriageClassifier, TriageInput } from "./classifier.js";

/** The classifier may take a while (speech to text); after this it is abandoned. */
export const TRIAGE_TIMEOUT_MS = 60_000;

const LABEL: Record<TriageVerdict, string> = {
  ok: "Triagem: disse que está bem",
  needs_help: "Triagem: pediu ajuda",
  no_response: "Triagem: sem resposta",
  unclear: "Triagem: não foi possível entender",
};

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export interface TriageServiceDeps {
  repo: Repository;
  classifier: TriageClassifier;
  /** Tells the dashboards the incident changed. */
  publish: (incident: Incident, now: Date) => void;
  clock?: () => Date;
  timeoutMs?: number;
  logger?: { warn: (message: string) => void };
}

/**
 * Runs the classifier on the clip of an incident and writes its answer on the incident (`triage`) and in
 * the timeline. **Advisory only**: the clip is complete 30 s after the impact, later than the 20 s the
 * person has to answer, and an automatic "he is fine" must never switch off an alert. So the answer is
 * shown to the caregivers ("Triagem, não diagnóstico") and changes no status.
 */
export class TriageService {
  constructor(private readonly deps: TriageServiceDeps) {}

  /** Never throws: a classifier that fails or is slow just means there is no triage. */
  async onClip(incidentId: string, clip: TriageInput["clip"]): Promise<void> {
    const { repo, classifier, publish, logger } = this.deps;
    let result;
    try {
      result = await withTimeout(classifier.classify({ incident_id: incidentId, clip }), this.deps.timeoutMs ?? TRIAGE_TIMEOUT_MS);
    } catch (error) {
      logger?.warn(`triage of ${incidentId} failed: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (!result) return;
    const now = (this.deps.clock ?? (() => new Date()))();
    const stored = await updateIncidentWithRetry(repo, incidentId, (current) => {
      const next = structuredClone(current);
      next.triage = { verdict: result.verdict, at: now };
      if (result.transcript) next.triage.transcript = result.transcript;
      if (result.explanation) next.triage.explanation = result.explanation;
      next.updated_at = now;
      next.timeline.push({
        at: now,
        kind: "triage",
        actor: "system",
        text: `${LABEL[result.verdict]} (não é diagnóstico)`,
        data: { verdict: result.verdict },
      });
      return next;
    });
    if (stored) publish(stored, now);
  }
}
