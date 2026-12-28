// The renderer is shared by the audio thread, offline tests and compatibility path.
import { RaceMix } from "./engine.js";

class FieldEngines extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mix=new RaceMix(sampleRate);
    this.port.onmessage=e=>this.msg(e.data);
  }
  msg(message) { this.mix.receive(message,currentTime); }
  process(inputs,outputs) {
    this.mix.render(outputs[0][0],outputs[0][1],outputs[1]?.[0],currentTime);
    if (outputs[1]?.[1]) outputs[1][1].set(outputs[1][0]);
    return true;
  }
}
registerProcessor("field-engines",FieldEngines);
