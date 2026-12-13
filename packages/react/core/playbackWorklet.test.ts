import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { AUDIO_PLAYBACK_PROCESSOR_CODE } from './playbackWorklet';

const sourceRate = 24000;

type PlaybackEvent = ArrayBufferLike | 'end' | null;

function worklet(outputRate: number): {
  push: (data: PlaybackEvent) => void;
  read: (length: number) => Float32Array;
} {
  interface Processor {
    port: { onmessage: (event: { data: PlaybackEvent }) => void };
    process: (inputs: unknown[], outputs: Float32Array[][]) => boolean;
  }
  type ProcessorConstructor = new (options: AudioWorkletNodeOptions) => Processor;
  let Ctor: ProcessorConstructor | undefined;
  class WorkletBase {
    port = {};
  }
  runInNewContext(AUDIO_PLAYBACK_PROCESSOR_CODE, {
    sampleRate: outputRate,
    AudioWorkletProcessor: WorkletBase,
    registerProcessor: (_: string, register: ProcessorConstructor) => {
      Ctor = register;
    },
  });
  if (!Ctor) throw new Error('Playback processor did not register');
  const processor = new Ctor({ processorOptions: { sourceSampleRate: sourceRate } });
  return {
    push: (data) => processor.port.onmessage({ data }),
    read: (length) => {
      const output = new Float32Array(length);
      processor.process([], [[output]]);
      return output;
    },
  };
}

const samples = Int16Array.from({ length: 1455 }, (_, i) =>
  Math.round(13000 + 10000 * Math.sin((2 * Math.PI * 427 * i) / sourceRate))
);

function whole(outputRate: number, input: Int16Array): Float32Array {
  const playback = worklet(outputRate);
  playback.push(input.buffer);
  playback.push('end');
  return playback.read(Math.ceil((input.length * outputRate) / sourceRate) + 32);
}

describe('streaming PCM worklet', () => {
  it.each([16000, 24000, 44100, 48000])(
    'renders the same samples at %i Hz regardless of packet sizes',
    (rate) => {
      const playback = worklet(rate);
      for (let offset = 0, packet = 0; offset < samples.length; packet += 1) {
        const size = [1, 97, 3, 283, 11][packet % 5]!;
        playback.push(samples.slice(offset, offset + size).buffer);
        offset += size;
      }
      playback.push('end');
      const expected = whole(rate, samples);
      expect(playback.read(expected.length)).toEqual(expected);
    }
  );

  it('drains the last taps on completion and resets the phase for the next answer', () => {
    const rate = 44100;
    const first = samples.slice(0, 97);
    const second = samples.slice(97, 259);
    const firstLength = Math.ceil((first.length * rate) / sourceRate);
    const playback = worklet(rate);
    playback.push(first.buffer);
    // A render quantum consumes previously ready samples while more packets can still arrive.
    const firstQuantum = playback.read(128);
    playback.push('end');
    playback.push(second.buffer);
    playback.push('end');
    expect(firstQuantum).toEqual(whole(rate, first).slice(0, firstQuantum.length));
    expect(playback.read(firstLength - firstQuantum.length)).toEqual(
      whole(rate, first).slice(128, firstLength)
    );
    const expected = whole(rate, second);
    expect(playback.read(expected.length)).toEqual(expected);
  });

  it('discards queued audio and retained input on interruption', () => {
    const rate = 48000;
    const playback = worklet(rate);
    playback.push(samples.slice(0, 97).buffer);
    playback.read(128);
    playback.push(null);
    playback.push('end');
    expect(playback.read(128)).toEqual(new Float32Array(128));
    playback.push(samples.buffer);
    playback.push('end');
    const expected = whole(rate, samples);
    expect(playback.read(expected.length)).toEqual(expected);
  });
});
