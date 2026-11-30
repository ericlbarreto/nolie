import { useState } from "react";
import { SCENE_FIXTURES } from "./fixtures";
import { EventScene } from "./scene";

/** Dev only (`/dev/cenas`): the six layouts with EXAMPLE data, to check the screens and the animation without real events. */
export default function SceneGallery() {
  const [i, setI] = useState(0);
  const f = SCENE_FIXTURES[i]!;
  return (
    <div className="mx-auto flex max-w-[1120px] flex-col gap-6 px-5 py-8">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Casos">
        {SCENE_FIXTURES.map((x, k) => (
          <button key={x.name} type="button" role="tab" aria-selected={k === i} onClick={() => setI(k)} className={`cursor-pointer rounded-full px-4 py-2 text-[14px] font-medium ${k === i ? "bg-ink text-white" : "bg-[#F2F1F4] text-ink"}`}>{x.name}</button>
        ))}
      </div>
      <p className="text-[13px] text-pending">Dados de EXEMPLO. Só para conferir o desenho e as animações.</p>
      <EventScene key={f.detail.id} detail={f.detail} />
    </div>
  );
}
