import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { AUDIO_PLAYBACK_PROCESSOR_CODE } from './playbackWorklet';

const sourceRate = 24000;

type PlaybackEvent = ArrayBufferLike | number | 'end' | null;

function worklet(
  outputRate: number,
  inputRate = sourceRate
): {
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
    port = { postMessage: () => undefined };
  }
  runInNewContext(AUDIO_PLAYBACK_PROCESSOR_CODE, {
    sampleRate: outputRate,
    currentFrame: 0,
    AudioWorkletProcessor: WorkletBase,
    registerProcessor: (_: string, register: ProcessorConstructor) => {
      Ctor = register;
    },
  });
  if (!Ctor) throw new Error('Playback processor did not register');
  const processor = new Ctor({ processorOptions: { sourceSampleRate: inputRate } });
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

  it('still plays a custom fractional input rate without a repeating phase table', () => {
    const playback = worklet(48000, 24000.1);
    playback.push(samples.buffer);
    playback.push('end');
    const output = playback.read(2910);
    expect(output.every(Number.isFinite)).toBe(true);
    expect(output[1000]!).toBeGreaterThan(0.1);
  });

  it('drains the last taps on completion and resets the phase for the next answer', () => {
    const rate = 44100;
    const first = samples.slice(0, 97);
    const second = samples.slice(97, 259);
    const firstLength = Math.ceil((first.length * rate) / sourceRate);
    const playback = worklet(rate);
    playback.push(first.buffer);
    expect(playback.read(128)).toEqual(new Float32Array(128));
    playback.push('end');
    playback.push(second.buffer);
    playback.push('end');
    expect(playback.read(firstLength)).toEqual(whole(rate, first).slice(0, firstLength));
    const expected = whole(rate, second);
    expect(playback.read(expected.length)).toEqual(expected);
  });

  it('absorbs short packet delays after buffering the first audio', () => {
    const playback = worklet(48000);
    const packet = new Int16Array(480).fill(16000);
    playback.push(packet.buffer);
    expect(playback.read(1440)).toEqual(new Float32Array(1440));
    playback.push(packet.buffer);
    expect(playback.read(624)).toEqual(new Float32Array(624));
    playback.push(packet.buffer);
    const starting = playback.read(1488);
    playback.push(packet.buffer);
    const middle = playback.read(384);
    playback.push(packet.buffer);
    playback.push('end');
    const rest = playback.read(4800 - starting.length - middle.length);
    expect([...starting, ...middle, ...rest]).toEqual([
      ...whole(48000, new Int16Array(2400).fill(16000)).slice(0, 4800),
    ]);
  });

  it('fades into silence when the buffer runs out and waits to build a runway again', () => {
    const playback = worklet(sourceRate);
    const steady = new Int16Array(1200).fill(16000);
    playback.push(steady.buffer);
    const consumed = playback.read(steady.length - 3);
    const silence = playback.read(200);
    expect(Math.abs(consumed.at(-1)! - silence[0]!)).toBeLessThan(0.01);
    expect(silence[95]).toBe(0);
    playback.push(steady.slice(0, 200).buffer);
    expect(playback.read(200)).toEqual(new Float32Array(200));
    playback.push('end');
    const resumed = playback.read(206);
    expect(resumed[0]).toBe(0);
    expect(resumed[96]).toBeGreaterThan(0.4);
    expect(resumed.at(-1)).toBe(0);
  });

  it('starts a late completion fade from the current level', () => {
    const playback = worklet(sourceRate);
    playback.push(new Int16Array(1200).fill(16000).buffer);
    const beforeEnd = playback.read(1150);
    playback.push('end');
    const tail = playback.read(50);
    expect(tail[0]).toBeCloseTo(beforeEnd.at(-1)!, 5);
    expect(tail.at(-1)).toBe(0);
  });

  it('discards queued audio and retained input on interruption with a short fade', () => {
    const playback = worklet(sourceRate);
    playback.push(new Int16Array(1300).fill(16000).buffer);
    const previouslyPlayed = playback.read(200);
    playback.push(null);
    playback.push('end');
    const silence = playback.read(128);
    expect(Math.abs(previouslyPlayed.at(-1)! - silence[0]!)).toBeLessThan(0.01);
    expect(silence.slice(96)).toEqual(new Float32Array(32));
    playback.push(samples.buffer);
    playback.push('end');
    const expected = whole(sourceRate, samples);
    expect(playback.read(expected.length)).toEqual(expected);
  });
});
