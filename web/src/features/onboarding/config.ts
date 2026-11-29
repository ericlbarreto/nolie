import { useQuery } from "@tanstack/react-query";
import { API_URL, apiGet } from "../../lib/api";

/** `GET /api/onboarding/config`: the mode, the free test slots and Nolie's WhatsApp number (E.164). */
export interface OnboardingConfig {
  required: boolean;
  slots_left: number | null;
  whatsapp_number: string | null;
}

export function useOnboardingConfig() {
  return useQuery({
    queryKey: ["onboarding-config"],
    enabled: API_URL !== undefined,
    queryFn: () => apiGet<OnboardingConfig>("/api/onboarding/config"),
  });
}
