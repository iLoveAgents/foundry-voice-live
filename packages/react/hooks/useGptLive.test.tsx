import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  FakeAudioContext,
  FakeAudioWorkletNode,
  FakeWebSocket,
  installBrowserFakes,
} from './testFakes';
import { useGptLive } from './useGptLive';

let restore: () => void;
beforeEach(() => {
  restore = installBrowserFakes();
});
afterEach(() => {
  restore();
  vi.useRealTimers();
});

const options = { proxyUrl: 'ws://localhost/ws?token=test' };

it('streams simultaneous PCM and captions only after session.started and drains final usage', async () => {
  const { result } = renderHook(() => useGptLive({ ...options, model: 'gpt-live-1-datazone' }));
  await act(async () => result.current.connect());
  const ws = FakeWebSocket.instances[0]!;
  expect(ws.url).toBe('ws://localhost/ws?token=test&protocol=gpt-live');
  const mic = FakeAudioWorkletNode.instances[0]!;
  const speak = (): void => mic.port.onmessage?.({ data: new Int16Array(2400).fill(100).buffer });
  act(() => {
    ws.open();
    speak();
  });
  expect(ws.sent).toEqual([
    {
      type: 'session.start',
      session: {
        model: 'gpt-live-1-datazone',
        audio: { output: { voice: 'marin' } },
        delegation: { type: 'responses', responses: { model: 'gpt-6.1-sol' } },
      },
    },
  ]);
  await act(async () => {
    ws.receive({ type: 'session.started' });
    ws.receive({ type: 'session.output_audio.delta', delta: 'AQI=' });
    ws.receive({ type: 'session.output_transcript.delta', delta: 'Hallo' });
    speak();
  });
  expect(result.current.transcript).toBe('Hallo');
  expect(FakeAudioWorkletNode.instances[1]!.port.postMessage).toHaveBeenCalled();
  expect(ws.sent[1].type).toBe('session.input_audio.append');
  expect(atob(ws.sent[1].audio).charCodeAt(0)).toBe(100);
  act(() => {
    result.current.toggleMute();
    speak();
  });
  expect(atob(ws.sent[2].audio)).toBe('\0'.repeat(4800));
  act(() => result.current.disconnect());
  expect(ws.sent[3]).toEqual({ type: 'session.close' });
  expect(mic.port.onmessage).toBeNull();
  act(() => ws.receive({ type: 'session.closed', usage: { seconds: 4.5 } }));
  expect(result.current.usageSeconds).toBe(4.5);
  expect(FakeAudioContext.instances.every((ctx) => ctx.closed)).toBe(true);
});

it('releases audio on rejected startup and permits a retry with a bounded handshake', async () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useGptLive(options));
  await act(async () => result.current.connect());
  const ws = FakeWebSocket.instances[0]!;
  act(() => {
    ws.open();
    ws.receive({ type: 'error', error: { message: 'Unsupported region' } });
  });
  expect(result.current.error).toBe('Unsupported region');
  await act(async () => result.current.connect());
  act(() => {
    vi.advanceTimersByTime(20001);
  });
  expect(result.current.connectionState).toBe('disconnected');
  expect(FakeAudioContext.instances.every((ctx) => ctx.closed)).toBe(true);
});

it('ends the session if the input device disappears', async () => {
  const { result } = renderHook(() => useGptLive({ ...options, voice: 'cedar' }));
  await act(async () => result.current.connect());
  const ws = FakeWebSocket.instances[0]!;
  act(() => {
    ws.open();
    ws.receive({ type: 'session.started' });
  });
  expect(ws.sent[0].session.audio.output.voice).toBe('cedar');
  const mic = await vi.mocked(navigator.mediaDevices.getUserMedia).mock.results[0]!.value;
  act(() => mic.getAudioTracks()[0].onended());
  expect(ws.readyState).toBe(FakeWebSocket.CLOSED);
  expect(result.current.error).toBe('Microphone disconnected');
});

it.each([true, false])(
  'deduplicates delegated calls and guards late results (disconnect=%s)',
  async (disconnect) => {
    let resolve!: (value: string) => void;
    const toolExecutor = vi.fn(
      () =>
        new Promise<string>((done) => {
          resolve = done;
        })
    );
    const onActivity = vi.fn();
    const { result } = renderHook(() =>
      useGptLive({
        ...options,
        tools: [
          {
            type: 'function',
            name: 'clock',
            description: 'Time',
            parameters: { type: 'object', properties: {} },
          },
        ],
        toolExecutor,
        onActivity,
      })
    );
    await act(async () => result.current.connect());
    const ws = FakeWebSocket.instances[0]!;
    act(() => {
      ws.open();
      ws.receive({ type: 'session.started' });
      result.current.sendText('Time?');
      ws.receive({ type: 'session.input_transcript.delta', delta: 'Hello' });
      const frame = { type: 'response.event', delegation_id: 'd' };
      const call = {
        ...frame,
        event: {
          type: 'response.output_item.done',
          item: { type: 'function_call', name: 'clock', arguments: '{}', call_id: 'c' },
        },
      };
      ws.receive(call);
      ws.receive(call);
      ws.receive({ ...frame, event: { type: 'response.completed' } });
      if (disconnect) result.current.disconnect();
    });
    expect(ws.sent[1].item.content).toEqual([{ type: 'input_text', text: 'Time?' }]);
    expect(ws.sent[2].type).toBe('response.create');
    expect(onActivity).toHaveBeenCalledWith({ type: 'transcript', role: 'user', delta: 'Hello' });
    expect(toolExecutor).toHaveBeenCalledTimes(1);
    await act(async () => resolve('noon'));
    if (disconnect) expect(ws.sent.slice(3)).toEqual([{ type: 'session.close' }]);
    else
      expect(ws.sent.slice(3)).toEqual([
        {
          type: 'response.item.create',
          item: { type: 'function_call_output', call_id: 'c', output: 'noon' },
        },
        { type: 'response.create' },
      ]);
  }
);
