import { useQuery } from "@tanstack/react-query";
import { API_URL, apiGet, PERSON_ID } from "../../lib/api";

/** What `GET .../integrations/google` answers. Shared by the Apps card, the signup's agenda step and the lock. */
export interface GoogleStatus {
  configured: boolean;
  mode: "oauth" | "service_account" | "env" | null;
  account_email: string | null;
  calendar_summary: string | null;
  oauth_mode: "app_calendar" | "primary" | null;
  needs_reconnect: boolean;
  oauth_available: boolean;
  can_store: boolean;
  redirect_uri: string;
  connected_at: string | null;
}

export const googleBase = `/api/voice/v1/elders/${PERSON_ID}/integrations/google`;
export const googleKey = ["voice", "google"] as const;

/** The reasons Google or the API give back, in words. */
export const GOOGLE_MSG: Record<string, string> = {
  denied: "Você cancelou no Google. Nada foi conectado.",
  missing_permission: "Faltou aceitar a permissão da agenda. Conecte de novo e deixe a opção de agenda marcada.",
  no_refresh_token: "O Google não devolveu a autorização duradoura. Tente de novo e aceite tudo.",
  reauthorize: "O Google recusou o código ou a autorização expirou. Tente de novo.",
  api_disabled: "A Google Calendar API não está ativada no projeto do app.",
  network: "Não consegui falar com o Google. Tente de novo.",
};

/** Connected and usable: a calendar is set and Google has not taken the authorization back. */
export const isGoogleConnected = (g: GoogleStatus | undefined): boolean => !!g?.configured && !g.needs_reconnect;

export function useGoogleStatus(opts: { enabled?: boolean; refetchMs?: number | false } = {}) {
  return useQuery({
    queryKey: googleKey,
    enabled: API_URL !== undefined && (opts.enabled ?? true),
    refetchInterval: opts.refetchMs ?? false,
    queryFn: () => apiGet<GoogleStatus>(googleBase),
  });
}
