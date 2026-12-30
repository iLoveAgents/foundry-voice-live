// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BaseEvent } from '@ag-ui/core';
import type { GptLiveOptions } from '@iloveagents/foundry-voice-live-react';
import { VoiceLiveAgent } from '../agent';
import { verifyStream } from '../core/verify';
import { useGptLiveAgentBinding } from './useGptLiveAgentBinding';

const mock = vi.hoisted(() => ({
  options: {} as GptLiveOptions,
  sendText: vi.fn(),
  stopPlayback: vi.fn(),
}));
vi.mock('@iloveagents/foundry-voice-live-react', () => ({
  useGptLive: (options: GptLiveOptions) => {
    mock.options = options;
    return { ...mock, connectionState: 'connected', isMuted: false };
  },
}));
afterEach(() => {
  vi.useRealTimers();
});

it('balances interrupted speech, a tool follow-up and unmount in one session', async () => {
  vi.useFakeTimers();
  const agent = new VoiceLiveAgent();
  const events: BaseEvent[] = [];
  agent.events$.subscribe((e) => events.push(e));
  const hook = renderHook(() => useGptLiveAgentBinding(agent, { proxyUrl: 'ws://localhost/ws' }));
  const push = mock.options.onActivity!;
  await act(async () => {
    push({ type: 'started', model: 'gpt-live-1' });
    push({ type: 'transcript', role: 'user', delta: 'Hello' });
    push({ type: 'transcript', role: 'assistant', delta: 'Hi' });
    push({ type: 'transcript', role: 'user', delta: 'What time' });
    push({ type: 'transcript', role: 'user', delta: ' is it?' });
    push({ type: 'tool', callId: 'c', name: 'get_time', args: '{}' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(events.some((e) => e.type === 'TOOL_CALL_START')).toBe(true);
    expect(events.some((e) => e.type === 'TOOL_CALL_RESULT')).toBe(false);
    push({ type: 'tool_result', callId: 'c', output: '12:00' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(agent.hasOpenRun).toBe(true);
    push({ type: 'transcript', role: 'assistant', delta: 'Noon' });
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(agent.hasOpenRun).toBe(false);
  expect(events.filter((e) => e.type === 'TOOL_CALL_RESULT')).toHaveLength(1);
  expect(events.filter((e) => e.type === 'RUN_FINISHED')).toHaveLength(2);
  act(() => push({ type: 'transcript', role: 'assistant', delta: 'Bye' }));
  hook.unmount();
  expect(agent.hasOpenRun).toBe(false);
  verifyStream(events);
});
