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
    this.bufferQueue = [];
    this.currentBuffer = null;
    this.currentOffset = 0;
    this.sourceSampleRate = (options && options.processorOptions && options.processorOptions.sourceSampleRate) || 24000;
    this.source = new Int16Array(0);
    // The sample position relative to source[0], in units of 1 / sampleRate.
    // Integers preserve the phase at rates such as 44.1 kHz across packet boundaries.
    this.phase = 0;

    this.port.onmessage = (event) => {
      if (event.data === null) {
        // Stop signal - clear queue (barge-in)
        this.bufferQueue = [];
        this.currentBuffer = null;
        this.currentOffset = 0;
        this.source = new Int16Array(0);
        this.phase = 0;
      } else if (event.data === 'end') {
        this.resample(true);
        this.source = new Int16Array(0);
        this.phase = 0;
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
    const sourceLen = this.source.length;
    const limit = (sourceLen - (end ? 0 : 3)) * sampleRate;
    const outputLen = Math.ceil((limit - this.phase) / this.sourceSampleRate);
    if (outputLen <= 0) return;
    const output = new Float32Array(outputLen);

    for (let i = 0; i < outputLen; i++) {
      const center = Math.floor(this.phase / sampleRate);
      const frac = (this.phase % sampleRate) / sampleRate;

      let sample = 0;
      for (let j = -2; j <= 3; j++) {
        const idx = center + j;
        if (idx >= 0 && idx < sourceLen) {
          sample += (this.source[idx] / 32768.0) * this.lanczos(frac - j);
        }
      }
      output[i] = sample;
      this.phase += this.sourceSampleRate;
    }
    this.bufferQueue.push(output);
    if (!end) {
      const discard = Math.min(sourceLen, Math.max(0, Math.floor(this.phase / sampleRate) - 2));
      this.source = this.source.slice(discard);
      this.phase -= discard * sampleRate;
    }
  }

  process(inputs, outputs) {
    const channel = outputs[0][0];
    if (!channel) return true;

    for (let i = 0; i < channel.length; i++) {
      if (!this.currentBuffer || this.currentOffset >= this.currentBuffer.length) {
        if (this.bufferQueue.length > 0) {
          this.currentBuffer = this.bufferQueue.shift();
          this.currentOffset = 0;
        } else {
          channel[i] = 0;
          continue;
        }
      }
      channel[i] = this.currentBuffer[this.currentOffset];
      this.currentOffset++;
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
