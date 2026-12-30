import { useRef, useEffect, useState } from 'react';
import { useVoiceLive, createVoiceLiveConfig } from '@iloveagents/foundry-voice-live-react';
import { SampleLayout, StatusBadge, ControlGroup, ErrorPanel } from '../components';
import { directOrProxyConnection } from '../lib/connection';

/**
 * VoiceOnlyBasic - Simple voice chat example
 *
 * Demonstrates basic voice-only conversation with Microsoft Foundry Voice Live API.
 * Microphone automatically starts when the session is ready (autoStartMic: true by default).
 * No need to manually manage audio capture!
 */
export function VoiceOnlyBasic(): JSX.Element {
  const [error, setError] = useState<string | null>(null);

  const [model, setModel] = useState('gpt-realtime-2.1');
  const config = createVoiceLiveConfig({
    connection: directOrProxyConnection({ model }),
    session: { voice: { type: 'openai', name: 'marin' } },
    logLevel: 'debug', // trace every event in the dev console (default: 'warn')
  });

  // Voice Live hook - mic capture is integrated and auto-starts!
  const {
    connect,
    disconnect,
    connectionState,
    audioStream,
    error: sessionError,
  } = useVoiceLive(config);

  // Ref for audio playback
  const audioRef = useRef<HTMLAudioElement>(null);

  // Set up audio playback when stream becomes available
  useEffect(() => {
    if (audioRef.current && audioStream) {
      audioRef.current.srcObject = audioStream;
      audioRef.current.play().catch(console.error);
    }
  }, [audioStream]);

  const handleStart = async (): Promise<void> => {
    try {
      setError(null);
      await connect();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to start';
      setError(message);
      console.error('Start error:', err);
    }
  };

  const handleStop = (): void => {
    disconnect();
    setError(null);
  };

  return (
    <SampleLayout
      title="Basic Voice Chat"
      description="Simple voice conversation with auto-start microphone and minimal configuration."
    >
      <ErrorPanel error={error || sessionError} />
      <label>
        Model{' '}
        <select
          value={model}
          disabled={connectionState !== 'disconnected'}
          onChange={(event) => setModel(event.target.value)}
        >
          <option>gpt-realtime-2.1</option>
          <option>gpt-realtime-2.1-mini</option>
          <option>gpt-realtime</option>
        </select>
      </label>

      <StatusBadge status={connectionState} />

      <ControlGroup>
        <button onClick={handleStart} disabled={connectionState !== 'disconnected'}>
          Start Conversation
        </button>
        <button onClick={handleStop} disabled={connectionState === 'disconnected'}>
          Stop
        </button>
      </ControlGroup>

      {/* Hidden audio element for playing assistant responses */}
      <audio ref={audioRef} autoPlay hidden />
    </SampleLayout>
  );
}
