/**
 * Inline AudioWorklet processor for PCM16 playback (WebSocket transport).
 *
 * The processor source is shipped as a string and loaded from a Blob URL so the package
 * needs no separate worklet asset. See `PcmPlayer` in `audioOutput.ts` for the host side.
 */

/**
 * Inline AudioWorklet processor for playback with Lanczos-3 resampling.
 * Runs entirely off the main thread for optimal performance.
 *
 * Receives PCM16 Int16Array buffers via postMessage, resamples from source
 * sample rate to output sample rate using Lanczos-3 interpolation, and
 * plays back via a queue-based buffer for gapless audio.
 */
export const AUDIO_PLAYBACK_PROCESSOR_CODE = `
class AudioPlaybackProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.responses = [];
    this.incoming = null;
    this.responseId = 0;
    this.prebuffer = Math.ceil(0.045 * sampleRate);
    this.rampFrames = Math.ceil(0.004 * sampleRate);
    this.lastSample = 0;
    this.fadeOutOrigin = 0;
    this.fadeOutFrames = 0;
    this.sourceSampleRate = (options && options.processorOptions && options.processorOptions.sourceSampleRate) || 24000;
    const integralRates = Number.isInteger(sampleRate) && Number.isInteger(this.sourceSampleRate);
    this.phaseStep = integralRates ? this.gcd(sampleRate, this.sourceSampleRate) : 1;
    const phaseCount = sampleRate / this.phaseStep;
    // The fractional phases repeat at a fixed pair of rates. Calculate the
    // kernel once so packet processing needs no trigonometry during playback.
    // Keep calculating directly at unusual rates, where a table could be huge.
    this.weights = integralRates && phaseCount <= 1024 ? new Float64Array(phaseCount * 6) : null;
    if (this.weights) {
      for (let phase = 0; phase < phaseCount; phase++) {
        const frac = (phase * this.phaseStep) / sampleRate;
        for (let tap = 0; tap < 6; tap++) {
          this.weights[phase * 6 + tap] = this.lanczos(frac - (tap - 2));
        }
      }
    }
    this.source = new Int16Array(0);
    // The sample position relative to source[0], in units of 1 / sampleRate.
    // Integers preserve the phase at rates such as 44.1 kHz across packet boundaries.
    this.phase = 0;

    this.port.onmessage = (event) => {
      if (event.data === null) {
        // Drop queued speech but ramp the live sample to silence (barge-in).
        this.responses = [];
        this.incoming = null;
        this.source = new Int16Array(0);
        this.phase = 0;
        this.startFadeOut();
      } else if (typeof event.data === 'number') {
        if (event.data !== this.responseId) this.finishResponse();
        this.responseId = event.data;
      } else if (event.data === 'end') {
        this.finishResponse();
      } else {
        const int16 = new Int16Array(event.data);
        const joined = new Int16Array(this.source.length + int16.length);
        joined.set(this.source);
        joined.set(int16, this.source.length);
        this.source = joined;
        this.resample(false);
      }
    };
  }

  finishResponse() {
    this.resample(true);
    if (this.incoming) {
      this.incoming.ended = true;
      this.incoming.tailRampFrames = Math.min(this.rampFrames, this.incoming.available - 1);
    }
    this.incoming = null;
    this.source = new Int16Array(0);
    this.phase = 0;
  }

  gcd(a, b) {
    while (b !== 0) {
      const remainder = a % b;
      a = b;
      b = remainder;
    }
    return a;
  }

  // Lanczos-3 kernel
  lanczos(x) {
    if (x === 0) return 1;
    if (Math.abs(x) >= 3) return 0;
    const px = Math.PI * x;
    const pa = px / 3;
    return (Math.sin(px) * Math.sin(pa)) / (px * pa);
  }

  // Keep the left taps and wait for the right taps. Only an actual end of
  // stream can stand in for missing input; a WebSocket frame edge cannot.
  resample(end) {
    const source = this.source;
    const weights = this.weights;
    const sourceLen = source.length;
    const limit = (sourceLen - (end ? 0 : 3)) * sampleRate;
    const outputLen = Math.ceil((limit - this.phase) / this.sourceSampleRate);
    if (outputLen <= 0) return;
    const output = new Float32Array(outputLen);
    let phase = this.phase;

    for (let i = 0; i < outputLen; i++) {
      const center = Math.floor(phase / sampleRate);
      const remainder = phase - center * sampleRate;
      const weightsOffset = (remainder / this.phaseStep) * 6;

      let sample = 0;
      for (let tap = 0; tap < 6; tap++) {
        const idx = center + tap - 2;
        if (idx >= 0 && idx < sourceLen) {
          const weight = weights
            ? weights[weightsOffset + tap]
            : this.lanczos(remainder / sampleRate - (tap - 2));
          sample += source[idx] * weight;
        }
      }
      output[i] = sample / 32768;
      phase += this.sourceSampleRate;
    }
    this.phase = phase;
    if (!this.incoming) {
      this.incoming = {
        id: this.responseId,
        buffers: [],
        offset: 0,
        available: 0,
        ended: false,
        playing: false,
        started: false,
        fadeInOrigin: 0,
        fadeInFrames: 0,
        tailRampFrames: 0,
      };
      this.responses.push(this.incoming);
    }
    this.incoming.buffers.push(output);
    this.incoming.available += output.length;
    if (!end) {
      const discard = Math.min(sourceLen, Math.max(0, Math.floor(this.phase / sampleRate) - 2));
      this.source = this.source.slice(discard);
      this.phase -= discard * sampleRate;
    }
  }

  startFadeOut() {
    this.fadeOutOrigin = this.lastSample;
    this.fadeOutFrames = this.rampFrames;
  }

  silenceSample() {
    if (this.fadeOutFrames === 0) return 0;
    this.fadeOutFrames--;
    return this.fadeOutOrigin * (this.fadeOutFrames / this.rampFrames);
  }

  readSample(frame) {
    if (this.responses[0]?.ended && this.responses[0].available === 0) {
      this.responses.shift();
      if (this.lastSample !== 0 && this.fadeOutFrames === 0) this.startFadeOut();
    }
    const response = this.responses[0];
    if (!response?.available) {
      if (response?.playing) {
        response.playing = false;
        this.startFadeOut();
      }
      return this.silenceSample();
    }
    if (!response.playing) {
      // A slight head start absorbs ordinary packet jitter. A short completed
      // response can play immediately without waiting for more input.
      if (!response.ended && response.available < this.prebuffer) return this.silenceSample();
      response.playing = true;
      response.fadeInOrigin = this.lastSample;
      response.fadeInFrames = this.rampFrames;
      this.fadeOutFrames = 0;
      if (!response.started) {
        response.started = true;
        this.port.postMessage({ id: response.id, time: frame / sampleRate });
      }
    }

    const buffer = response.buffers[0];
    const sample = buffer[response.offset++];
    if (response.offset === buffer.length) {
      response.offset = 0;
      response.buffers.shift();
    }
    response.available--;
    const gain = response.tailRampFrames > 0 ? Math.min(1, response.available / response.tailRampFrames) : 1;
    const fadeIn = response.fadeInFrames / this.rampFrames;
    if (response.fadeInFrames > 0) response.fadeInFrames--;
    return response.fadeInOrigin * fadeIn + sample * gain * (1 - fadeIn);
  }

  process(inputs, outputs) {
    const channel = outputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      this.lastSample = this.readSample(currentFrame + i);
      channel[i] = this.lastSample;
    }
    return true;
  }
}

registerProcessor('audio-playback-processor', AudioPlaybackProcessor);
`;

export function createPlaybackProcessorBlobUrl(): string {
  const blob = new Blob([AUDIO_PLAYBACK_PROCESSOR_CODE], { type: 'application/javascript' });
  return URL.createObjectURL(blob);
}
