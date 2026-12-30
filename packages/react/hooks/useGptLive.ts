import { useCallback, useEffect, useRef, useState } from 'react';

import { OutputAudioGraph, PcmPlayer } from '../core/audioOutput';
import { Scope } from '../core/lifecycle';
import { WebSocketTransport } from '../core/transports/websocketTransport';
import { arrayBufferToBase64 } from '../utils/audioHelpers';
import { useAudioCapture } from './useAudioCapture';

export interface GptLiveOptions {
  /** Browser-facing WebSocket endpoint, e.g. ws://localhost:8080/ws */
  proxyUrl: string;
  model?: 'gpt-live-1' | 'gpt-live-1-datazone';
  voice?: string;
  instructions?: string;
  delegationModel?: 'gpt-6.1-sol' | 'gpt-6-luna';
}

export interface GptLiveSession {
  connectionState: 'disconnected' | 'connecting' | 'connected' | 'closing';
  connect: () => Promise<void>;
  disconnect: () => void;
  toggleMute: () => void;
  isMuted: boolean;
  transcript: string;
  usageSeconds: number | null;
  error: string | null;
}

interface ActiveSession {
  scope: Scope;
  phase: GptLiveSession['connectionState'];
  muted: boolean;
  stopPlayback: () => void;
  send: (event: object) => void;
  finish: (message?: string) => void;
}

/** Managed GPT-Live v1. Capture and playback run concurrently for the entire session. */
export function useGptLive(options: GptLiveOptions): GptLiveSession {
  const active = useRef<ActiveSession | null>(null);
  const [connectionState, setState] = useState<GptLiveSession['connectionState']>('disconnected');
  const [error, setError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState('');
  const [usageSeconds, setUsageSeconds] = useState<number | null>(null);
  const [isMuted, setMuted] = useState(false);

  const onAudioData = useCallback((data: ArrayBuffer): void => {
    const session = active.current;
    if (session?.phase !== 'connected') return;
    // Keep the Live input clock running while muted, without transmitting mic samples.
    const samples = session.muted ? new ArrayBuffer(data.byteLength) : data;
    session.send({ type: 'session.input_audio.append', audio: arrayBufferToBase64(samples) });
  }, []);
  const { startCapture, stopCapture, stream } = useAudioCapture({ sampleRate: 24000, onAudioData });

  useEffect(
    () => () => {
      active.current?.scope.abort();
      active.current = null;
    },
    []
  );

  // A removed device stops the continuous input clock. End the billed session too.
  useEffect(() => {
    const track = stream?.getAudioTracks()[0];
    const session = active.current;
    if (!track || !session || session.phase === 'closing') return;
    const onEnded = (): void => session.finish('Microphone disconnected');
    if (track.readyState === 'ended') return onEnded();
    track.onended = onEnded;
    return () => {
      track.onended = null;
    };
  }, [stream]);

  const connect = useCallback(async (): Promise<void> => {
    if (active.current) return;
    setError(null);
    setTranscript('');
    setUsageSeconds(null);
    setMuted(false);
    setState('connecting');
    const scope = new Scope('gpt-live');
    const graph = new OutputAudioGraph();
    const player = new PcmPlayer(graph, { sourceSampleRate: 24000 });
    const finish = (message?: string): void => {
      if (!scope.isActive) return;
      active.current = null;
      scope.abort();
      setMuted(false);
      if (message) setError(message);
      setState('disconnected');
    };
    const session: ActiveSession = {
      scope,
      phase: 'connecting',
      muted: false,
      finish,
      stopPlayback: () => player.stop(),
      send(event): void {
        try {
          if (!transport.send(JSON.stringify(event))) finish('GPT-Live socket unavailable');
        } catch {
          finish('GPT-Live send failed');
        }
      },
    };
    active.current = session;
    const transport = new WebSocketTransport({
      onOpen: () =>
        session.send({
          type: 'session.start',
          session: {
            model: options.model ?? 'gpt-live-1',
            instructions: options.instructions,
            audio: { output: { voice: options.voice ?? 'marin' } },
            delegation: {
              type: 'responses',
              responses: { model: options.delegationModel ?? 'gpt-6.1-sol' },
            },
          },
        }),
      onEvent(event): void {
        // The shared transport validates the envelope. Live has its own event vocabulary.
        const frame: {
          type: string;
          delta?: unknown;
          error?: { message?: string };
          usage?: { seconds?: number };
        } = event;
        if (frame.type === 'error') {
          finish(frame.error?.message || 'GPT-Live session failed');
        } else if (frame.type === 'session.closed') {
          setUsageSeconds(frame.usage?.seconds ?? null);
          finish();
        } else if (frame.type === 'session.started' && session.phase === 'connecting') {
          clearTimeout(timeout);
          session.phase = 'connected';
          setState('connected');
        } else if (session.phase === 'connected' && typeof frame.delta === 'string') {
          const delta = frame.delta;
          if (frame.type === 'session.output_audio.delta') void player.enqueue(delta);
          if (frame.type === 'session.output_transcript.delta') {
            setTranscript((previous) => (previous + delta).slice(-16000));
          }
        }
      },
      onError: (message) => finish(message),
      onClose: (info) =>
        finish(session.phase === 'closing' ? undefined : info.reason || 'GPT-Live disconnected'),
    });
    scope.onAbort(() => transport.close());
    scope.onAbort(stopCapture);
    scope.onAbort(() => player.dispose());
    scope.onAbort(() => graph.close());
    let timeout: ReturnType<typeof setTimeout>;
    try {
      const url = new URL(options.proxyUrl);
      url.searchParams.set('protocol', 'gpt-live');
      graph.ensure();
      if (graph.context) graph.gain?.connect(graph.context.destination);
      await graph.resume();
      if (!scope.isActive) return;
      await startCapture();
      if (!scope.isActive) return;
      timeout = setTimeout(() => finish('GPT-Live session start timed out'), 20000);
      scope.onAbort(() => clearTimeout(timeout));
      transport.connect(url.toString());
    } catch (cause) {
      finish(cause instanceof Error ? cause.message : 'GPT-Live connection failed');
    }
  }, [options, startCapture, stopCapture]);

  const disconnect = useCallback((): void => {
    const session = active.current;
    if (!session || session.phase === 'closing') return;
    if (session.phase !== 'connected') return session.finish();
    session.phase = 'closing';
    setState('closing');
    session.stopPlayback();
    stopCapture();
    const timeout = setTimeout(() => session.finish(), 3000);
    session.scope.onAbort(() => clearTimeout(timeout));
    session.send({ type: 'session.close' });
  }, [stopCapture]);

  const toggleMute = useCallback((): void => {
    const session = active.current;
    if (session?.phase !== 'connected') return;
    session.muted = !session.muted;
    setMuted(session.muted);
  }, []);

  return {
    connectionState,
    connect,
    disconnect,
    isMuted,
    toggleMute,
    error,
    transcript,
    usageSeconds,
  };
}
