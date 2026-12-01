import type { Overview } from "@nolie/shared";

/**
 * The "Pulseira" entry of the platform (top bar button, its modal and the Configurações tab): how the wristband is
 * doing, and how to make a phone stand in for it. Pure, so it is tested without a browser.
 */

export type WristbandTone = "on" | "off" | "none" | "unknown";

export interface WristbandStatus {
  tone: WristbandTone;
  /** Short, for the top bar: "Pulseira conectada". */
  label: string;
  /** One line under it: battery and when it was last heard from. Empty when there is nothing to add. */
  detail: string;
}

/** "agora", "há 5 min", "há 2 h", "há 3 dias". */
export function sinceText(iso: string | undefined, now: Date): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, Math.round((now.getTime() - t) / 1000));
  if (s < 60) return "agora";
  const m = Math.round(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "há 1 dia" : `há ${d} dias`;
}

/**
 * The wristband line. `device` is `undefined` while loading or without the API, `null` when the person has no
 * wristband yet. A phone simulating the wristband reports as the same device, so "conectada" covers both.
 */
export function wristbandStatus(device: Overview["device"] | undefined, now: Date): WristbandStatus {
  if (device === undefined) return { tone: "unknown", label: "Pulseira", detail: "" };
  if (device === null) return { tone: "none", label: "Pulseira", detail: "Ainda não deu sinal." };
  const battery = typeof device.battery === "number" ? `Bateria ${Math.round(device.battery)}%` : "";
  const since = sinceText(device.last_seen_at, now);
  if (device.online) {
    return { tone: "on", label: "Pulseira conectada", detail: [battery, since && `sinal ${since}`].filter(Boolean).join(" · ") };
  }
  return { tone: "off", label: "Pulseira desligada", detail: since ? `Último sinal ${since}.` : "Sem sinal agora." };
}

/** The words of the "simular no celular" part: the real wristband first, the phone as a stand-in. */
export function simulateCopy(required: boolean): { title: string; body: string } {
  if (required) {
    return {
      title: "Neste teste, o seu celular é a pulseira",
      body: "No dia a dia, o Seu José usa a pulseira da Nolie. Para você testar sem ela, o celular faz o mesmo papel: ouve, percebe a queda e avisa a família.",
    };
  }
  return {
    title: "Sem a pulseira por perto? Simule no celular",
    body: "O Seu José já usa a pulseira da Nolie. Quando ela não estiver com você, o celular faz o mesmo papel: ouve, percebe a queda e avisa a família.",
  };
}

/** A phone cannot open the computer's `localhost`: the QR only works there with the dev server on the network. */
export function isLocalOrigin(origin: string): boolean {
  try {
    const h = new URL(origin).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
  } catch {
    return false;
  }
}
