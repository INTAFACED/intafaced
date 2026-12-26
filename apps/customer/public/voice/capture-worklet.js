// AudioWorkletProcessor that streams mono float PCM chunks off the main thread for on-device speech capture.
const { AudioWorkletProcessor: WorkletProcessor, registerProcessor: registerWorklet } = globalThis;

class IntafacedVoiceCapture extends WorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel && channel.length > 0) {
      const copy = new Float32Array(channel.length);
      copy.set(channel);
      this.port.postMessage(copy.buffer, [copy.buffer]);
    }
    return true;
  }
}

registerWorklet('intafaced-voice-capture', IntafacedVoiceCapture);
