# 17. UI references

> Status: the Paper file was **read on 2026-11-18** (see below); the two Claude documents are **now in the repo** (2026-11-21). Last updated: 2026-11-21. Owner: Robério.

## The team's prototypes

| What | Link | Status |
|---|---|---|
| UI design (Paper) | https://app.paper.design/file/01M7FVECGTA4CGZSRCQ4QZJX60/p-2-0/3OD-0 | **Read.** It opens as a public view-only file (no login). Summary below and in `20-ui-to-api-map.md` |
| Product overview and hackathon | https://claude.ai/artifact/56xzKcnjAtV8b6Bpsh7Enz | **In the repo:** [`25-product-and-hackathon.md`](25-product-and-hackathon.md). The repo copy is the one to keep current |
| Features and front end | https://claude.ai/artifact/UcrDGpFBHkhCY6afgHr8JX | **In the repo:** [`26-features-and-frontend.md`](26-features-and-frontend.md). The repo copy is the one to keep current |

> The Paper file is reachable by anyone with the link. Do not put real data in it. Keep the repository private while these links are here.

## What the Paper file contains

Pages: **Tokens** (design tokens: colours, Onest type scale, spacing, radius), **Marca** (the "Abraço" logo), **Telas** (the screens), **Arquivo** (old versions, not to build). The visual rules are summarised in `26-features-and-frontend.md`.

**[Open: Paper]** The wristband screens still show "Toque para falar", "Gravando" and "Parar"; they must be redrawn for continuous listening (D13).

Artboards in *Telas* (names as in the file):

- **Wristband** (virtual, in a phone): *Pronta, Gravando, Anotado, Possível queda, Ajuda acionada*.
- **Visor** (physical display, 135 x 240): *Normal, Anotado, Possível queda, Ajuda acionada*.
- **Alerta** (incident detail): *Em andamento, Resolvido*, and a mobile version.
- **Painel** (caregiver home): *Alerta ativo, Tudo bem*, desktop and mobile.
- **Agente** (family agent): desktop, *Pedir para alguém*, *Recados da semana*, *Conversa aberta*, *Excluir conversa*.
- **Entrada** (entry with a QR code): desktop and mobile.
- Section overview boards: *Pulseira, Painel, Agente, Detalhe do alerta, Entrada*.

## How the UI maps to the product and the API

See [`20-ui-to-api-map.md`](20-ui-to-api-map.md): the core flow, every screen with the data and the endpoints it needs, and a list of **mismatches** between the UI and what is built so far.

## UI principles visible in the file

- Everything is in **pt-BR**, with a warm, plain tone ("Ninguém fica sozinho no chão.").
- **"Dados sintéticos. Não substitui o 192."** appears on every screen: synthetic data is labelled, and the product says it does not replace the emergency number.
- The triage is labelled **"Triagem, não diagnóstico"** and the agent text says it is not a diagnosis: matches `10-privacy-lgpd-security.md`.
- The alert footer says: "Se você acha que é grave, não espere a Nolie" with a button to call **SAMU 192**.
- The wristband display is designed for the real **135 x 240** screen of the M5StickC Plus2.

## Still to do (Robério)

- Redraw the wristband screens in Paper for continuous listening (D13).
- Design the phone layout of the Agente screen, or keep the tab pointing to the desktop layout.
- Bring the design tokens into `web/` as the Tailwind theme.
