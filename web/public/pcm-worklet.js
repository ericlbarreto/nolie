// AudioWorklet for the fall clip (web/src/features/pulseira/clip.ts) and continuous listening (voice.ts). Plain JS: it is loaded as is with
// `audioWorklet.addModule("/pcm-worklet.js")`. Posts mono Float32Array blocks at the context's sample rate.
const BLOCK = 2048;

class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(BLOCK);
    this.n = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === BLOCK) {
          this.port.postMessage(this.buf.slice());
          this.n = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("pcm-tap", PcmTap);
