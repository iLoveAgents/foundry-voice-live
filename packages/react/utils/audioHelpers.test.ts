import { describe, expect, it } from 'vitest';
import { summarizePcmAudio } from '../index';

describe('summarizePcmAudio', () => {
  it('summarizes mono PCM16 without changing the input', () => {
    const samples = new Int16Array([0, 16384, -8192, 32767]);
    const before = Array.from(samples);

    expect(summarizePcmAudio(samples.buffer, 2000)).toEqual({
      durationMs: 2,
      peak: 32767 / 32768,
    });
    expect(Array.from(samples)).toEqual(before);
  });

  it('counts interleaved frames and includes all channels in the peak', () => {
    const samples = new Int16Array([1, -32768, 0, 100]);
    expect(summarizePcmAudio(samples.buffer, 1000, 2)).toEqual({ durationMs: 2, peak: 1 });
  });

  it('returns zero metrics for empty and silent buffers', () => {
    expect(summarizePcmAudio(new ArrayBuffer(0), 24000)).toEqual({ durationMs: 0, peak: 0 });
    expect(summarizePcmAudio(new Int16Array(24).buffer, 24000)).toEqual({
      durationMs: 1,
      peak: 0,
    });
  });

  it('rejects invalid sample rates and channel counts', () => {
    for (const rate of [0, -1, NaN, Infinity]) {
      expect(() => summarizePcmAudio(new ArrayBuffer(0), rate)).toThrow(RangeError);
    }
    for (const channels of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => summarizePcmAudio(new ArrayBuffer(0), 24000, channels)).toThrow(RangeError);
    }
  });

  it('rejects incomplete samples and frames', () => {
    expect(() => summarizePcmAudio(new ArrayBuffer(1), 24000)).toThrow(RangeError);
    expect(() => summarizePcmAudio(new Int16Array(3).buffer, 24000, 2)).toThrow(RangeError);
  });
});
