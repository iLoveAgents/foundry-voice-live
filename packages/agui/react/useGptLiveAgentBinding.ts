import { useCallback, useEffect, useRef } from 'react';

import {
  useGptLive,
  type GptLiveActivity,
  type GptLiveOptions,
  type GptLiveSession,
  type VoiceLiveServerEvent,
} from '@iloveagents/foundry-voice-live-react';

import type { VoiceLiveAgent } from '../agent';

/** Live v1 provides continuous transcript fragments without response or message boundaries. */
export function useGptLiveAgentBinding(
  agent: VoiceLiveAgent,
  options: GptLiveOptions
): GptLiveSession {
  const receive = useRef<((activity: GptLiveActivity) => void) | undefined>(undefined);
  const { onActivity: observe } = options;
  const onActivity = useCallback(
    (activity: GptLiveActivity): void => {
      receive.current?.(activity);
      observe?.(activity);
    },
    [observe]
  );
  const voice = useGptLive({ ...options, onActivity });
  const { sendText, stopPlayback, connectionState, isMuted } = voice;
  // The initial GPT-Live SDK exposed audio only. Reject incompatible pairings
  // explicitly instead of silently losing typed turns and all agent events.
  if (!sendText || !stopPlayback) {
    throw new Error('GPT-Live AG-UI requires the matching React SDK with tool and text support.');
  }
  const connected = connectionState === 'connected';
  const ready = useRef(false);
  const reset = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    let user: { id: string; text: string } | undefined;
    const pending = new Set<string>();
    let response: string | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const emit = (event: VoiceLiveServerEvent): void => {
      if (agent.ingestServerEvent(event).runOpened) void agent.pump();
    };
    const clear = (): void => {
      clearTimeout(timeout);
      user = undefined;
      pending.clear();
      response = undefined;
    };
    reset.current = clear;
    const finish = (): void => {
      const id = response;
      clear();
      if (id && agent.hasOpenRun)
        emit({ type: 'response.done', response: { id, status: 'completed' } });
    };
    receive.current = (activity): void => {
      if (activity.type === 'started') {
        clear();
        emit({ type: 'session.created', session: { model: activity.model } });
        return;
      }
      if (!agent.hasOpenRun) clear();
      if (activity.type === 'transcript' && activity.role === 'user') {
        if (!user) {
          if (pending.size) agent.abortRun();
          else finish();
          user = { id: crypto.randomUUID(), text: '' };
          emit({ type: 'input_audio_buffer.speech_started', item_id: user.id });
        }
        user.text += activity.delta;
        emit({
          type: 'conversation.item.input_audio_transcription.delta',
          item_id: user.id,
          delta: activity.delta,
        });
        return;
      }
      if (activity.type === 'tool_result' && !pending.delete(activity.callId)) return;
      if (user) {
        emit({
          type: 'conversation.item.input_audio_transcription.completed',
          item_id: user.id,
          transcript: user.text,
        });
        emit({ type: 'input_audio_buffer.speech_stopped', item_id: user.id });
        user = undefined;
      }
      if (!response) {
        response = crypto.randomUUID();
        emit({ type: 'response.created', response: { id: response } });
      }
      if (activity.type === 'tool') {
        pending.add(activity.callId);
        emit({
          type: 'response.function_call_arguments.done',
          response_id: response,
          item_id: activity.callId,
          output_index: 0,
          call_id: activity.callId,
          name: activity.name,
          arguments: activity.args,
        });
      } else if (activity.type === 'tool_result') {
        agent.ingestHostEvent({
          type: 'tool_result',
          callId: activity.callId,
          output: activity.output,
        });
      } else {
        emit({
          type: 'response.audio_transcript.delta',
          response_id: response,
          item_id: response,
          output_index: 0,
          content_index: 0,
          delta: activity.delta,
        });
      }
      // A delegated call can take longer to resume speaking than an ordinary pause.
      clearTimeout(timeout);
      if (!pending.size)
        timeout = setTimeout(finish, activity.type === 'tool_result' ? 10000 : 1500);
    };
    agent.attachBridge({
      canSend: () => ready.current,
      sendEvent: (event) => {
        if (event.type !== 'conversation.item.create' || event.item.type !== 'message') return;
        // sendText emits both Live commands, including response.create.
        sendText(event.item.content.map((part) => part.text ?? '').join(''));
      },
      cancelResponse: () => {
        clear();
        stopPlayback();
      },
    });
    const watchdog = setInterval(() => agent.tick(Date.now()), 5000);
    return () => {
      clearInterval(watchdog);
      clear();
      receive.current = undefined;
      reset.current = undefined;
      ready.current = false;
      agent.detachBridge();
      agent.ingestHostEvent({ type: 'disconnected' });
    };
  }, [agent, sendText, stopPlayback]);

  useEffect(() => {
    ready.current = connected;
    agent.ingestHostEvent({ type: 'transport', transport: 'websocket' });
    agent.ingestHostEvent({
      type: 'connection_state',
      state: connectionState === 'closing' ? 'disconnected' : connectionState,
    });
    agent.ingestHostEvent({ type: 'ready', ready: connected });
    if (connectionState === 'closing' || connectionState === 'disconnected') {
      reset.current?.();
      agent.ingestHostEvent({ type: 'disconnected' });
    }
  }, [agent, connected, connectionState]);

  useEffect(() => {
    agent.ingestHostEvent({ type: 'mic', active: connected, muted: connected && isMuted });
  }, [agent, connected, isMuted]);

  return voice;
}
