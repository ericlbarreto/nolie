import type { Clip } from "../services/clips.js";
import type { TriageVerdict } from "../db/types.js";

export interface TriageInput {
  incident_id: string;
  /** The 30 s recorded from the detection: 16 kHz, 16-bit, mono PCM unless `sample_rate` says otherwise. */
  clip: Pick<Clip, "clip_id" | "sample_rate" | "channels" | "bits" | "pcm">;
}

export interface TriageResult {
  verdict: TriageVerdict;
  /** What the person said, if the classifier transcribes. */
  transcript?: string;
  /** One line on why, for the caregiver. */
  explanation?: string;
}

/**
 * The hook for Mateus's voice work: listen to the clip and say what it means. Return `undefined` when
 * there is nothing to say. It is advisory (see TriageService): it never cancels or confirms an alert.
 */
export interface TriageClassifier {
  classify(input: TriageInput): Promise<TriageResult | undefined>;
}
