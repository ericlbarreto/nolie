# 18. Research log

> Status: record of what was researched before this repo, with sources. Web results are as of **2026-11**. Claims come from the cited pages; many are vendor or academic claims and **were not independently tested** by us. Last updated: 2026-11-18.

## Elderly population and phones (Brazil)

- **32.1 million** people aged 60+ (about 15.8% of the population) in Census 2022; up 56% from 2010. Source: [IBGE](https://www.ibge.gov.br/novo-portal-destaques/38244-ibge-divulga-hoje-em-1-de-novembro-o-texto-censo-demografico-2022-populacao-por-idade-e-sexo-pessoas-de-60-anos-ou-mais-de-idade.html) and [Agência Gov](https://agenciagov.ebc.com.br/noticias/202310/brasileiros-com-60-anos-ou-mais-superam-32-milhoes-de-pessoas-mdhc-reforca-importancia-do-cuidado-e-respeito-com-essa-faixa-etaria).
- About **5.7 million** older people live alone. Source: [Tribuna de Jundiaí](https://tribunadejundiai.com.br/mais/brasil/brasil-ja-tem-cerca-de-57-milhoes-de-idosos-morando-sozinhos-e-envelhecimento-pressiona-saude-familias-e-novas-formas-de-moradia/) (news report on the Census).
- **78.1%** (2024) and **80.3%** (2025) of those 60+ have their own mobile phone (PNAD TIC). Sources: [Convergência Digital](https://convergenciadigital.com.br/?p=43547), [Viva](https://viva.com.br/tecnologia/cresce-o-uso-de-celulares-entre-idosos-no-brasil-veja.html). **News coverage**; the original IBGE tables were not opened.
- Our rough estimate of older people with a phone (about 25 million) mixes years and bases: **not an official number**.

## The wristband hardware

- **M5StickC Plus2** specs: [official M5Stack page](https://docs.m5stack.com/en/core/StickC-Plus2) (no GPS, passive buzzer, 200 mAh, IMU MPU6886, microphone SPM1423). Marked end of life: [M5Stack shop](https://shop.m5stack.com/products/m5stickc-plus2-esp32-mini-iot-development-kit), [atomic14](https://www.atomic14.com/esp32/boards/m5stickc-plus2/).
- **Brazil stock** (not checked for current stock or delivery): [Space Hack](https://spacehack.lojaintegrada.com.br/stickc-plus-2); Mercado Livre listings; local stores in Recife: [Recicomp](https://www.recicomp.com.br/) and [Arduinolandia](https://www.arduinolandia.com.br/).
- **Alternatives** (none confirmed available in Brazil with short delivery): [LILYGO T-Watch S3 Plus](https://wiki.lilygo.cc/products/t-watch-series/t-watch-s3-plus/) (no ready fall detection found); [Bangle.js 2](https://espruino.com/Bangle.js2) and the [Edge Impulse project using it](https://edgeimpulse.com/blog/bouncing-back-from-a-fall-with-embedded-ml/); PineTime; [Seeed XIAO nRF52840 Sense](https://wiki.seeedstudio.com/pt-br/XIAO_BLE/) (IMU, BLE, battery charger on board).
- **Vendor reference design**: [EBYTE](https://ebyteiot.com/blogs/ebyte-iot-blog/elderly-home-safety-monitoring-system-ebytes-e73-series-fall-detection-solution) (a fall-detection bracelet; "95% accuracy" is a marketing claim without independent data). Open reference with a documented BLE protocol: [LifeLink](https://www.lifelink.tsp.edu.rs/docs/technical.html).
- **Ready fall-detection APIs**: Wear OS **Health Services** exposes a fall-detected event ([Android Developers Blog, 2022, beta at the time](https://android-developers.googleblog.com/2022/11/power-your-wear-os-fitness-app-with-health-services-latest-version.html); [Samsung guide](https://developer.samsung.com/health/blog/en/events-monitoring)). Requires a compatible Wear OS watch.

## Floor plan from video with AI (feasibility)

No polished "video to floor plan" product with open AI was found. Building blocks:

- Posed monocular video to indoor perimeter: [DeepPerimeter](https://arxiv.org/pdf/1904.11595) (reports about 0.5 to 0.6 m depth error indoors; older work).
- Video to camera poses and depth: [VGGT (CVPR 2025)](https://arxiv.org/pdf/2503.11651), DUSt3R / MASt3R ([review](https://arxiv.org/pdf/2507.08448)). Authors' claims; no independent indoor-video benchmark found.
- Metric (real-scale) depth: [Depth Pro](https://arxiv.org/html/2410.02073v1).
- Point cloud to room polygons: [RoomFormer](https://ywyue.github.io/RoomFormer) (trained on benchmark data; behaviour on a real cluttered home unknown).
- Scanning apps: [Polycam floor-plan comparison](https://poly.cam/blog/best-floor-plan-software-compared-accuracy-speed-and-cost-for-every-budget) (vendor blog; floor plans need a LiDAR device and a paid plan, not re-checked).
- **Conclusion**: a plan from video is a research-grade pipeline (needs GPU, scale calibration, manual fix-up) and is risky for a hackathon; a sketch or an editor with draggable room blocks is the safe fallback (`08-location.md`).

## Reference repo

- [Mento](https://github.com/ericlbarreto/mento): the team's previous hackathon project. Its docs structure, decision log, work-split and working rules inspired this repo.

## Not found / not done

- Reddit threads were not reachable by the search tool; X (Twitter) results were generic.
- Microphone quality, battery life, indoor Wi-Fi location accuracy and fall detection on more than one person are **not tested**.
