import { useEffect, useRef, useState } from 'react';

import { Link } from 'react-router-dom';
import { useGptLive, type GptLiveOptions } from '@iloveagents/foundry-voice-live-react';

import { ControlGroup, ErrorPanel, SampleLayout, Section, StatusBadge } from '../components';
import { proxyWsUrl } from '../lib/connection';

const VOICES = [
  'Alloy',
  'Ash',
  'Ballad',
  'Cedar',
  'Coral',
  'Echo',
  'Flitz',
  'Juni',
  'Marin',
  'Sage',
  'Shimmer',
  'Verse',
  'Willow',
];

function VoicePreview({ voice }: { voice: string }): JSX.Element {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const audio = ref.current;
    return () => audio?.pause();
  }, []);

  function togglePreview(): void {
    const audio = ref.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      audio.currentTime = 0;
      return;
    }
    setFailed(false);
    void audio.play().catch((error: Error) => {
      if (error.name !== 'AbortError') setFailed(true);
    });
  }

  return (
    <>
      <audio
        ref={ref}
        preload="none"
        src={`${import.meta.env.BASE_URL}voices/${voice.toLowerCase()}.mp3`}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <button
        type="button"
        onClick={togglePreview}
        aria-label={`${playing ? 'Stop' : 'Play'} ${voice} preview in English`}
      >
        {playing ? '■ Stop preview' : '▶ Play'}
      </button>
      {failed && <span role="alert">Could not play the sample. Try again.</span>}
    </>
  );
}

export function GptLive(): JSX.Element {
  const [voice, setVoice] = useState('Marin');
  const [model, setModel] = useState<GptLiveOptions['model']>('gpt-live-1');
  const [backend, setBackend] = useState<GptLiveOptions['delegationModel']>('gpt-6.1-sol');
  const [instructions, setInstructions] = useState(
    'Speak in the language I use. Keep it conversational and brief. Adapt when I interrupt or change my mind.'
  );
  const live = useGptLive({
    proxyUrl: proxyWsUrl(),
    model,
    delegationModel: backend,
    voice: voice.toLowerCase(),
    instructions,
  });
  const idle = live.connectionState === 'disconnected';
  const connected = live.connectionState === 'connected';

  return (
    <SampleLayout
      title="GPT-Live · Full duplex"
      description="Ask for a weekend itinerary, then change the destination halfway through the answer."
    >
      <ErrorPanel error={live.error} />
      <Section title="Conversation">
        <StatusBadge status={live.connectionState} />
        <ControlGroup>
          <label>
            Voice{' '}
            <select
              value={voice}
              disabled={!idle}
              onChange={(event) => {
                const selected = VOICES[event.currentTarget.selectedIndex];
                if (selected) setVoice(selected);
              }}
            >
              {VOICES.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          {idle && <VoicePreview key={voice} voice={voice} />}
          {idle ? (
            <button onClick={live.connect}>Start conversation</button>
          ) : (
            <button disabled={live.connectionState === 'closing'} onClick={live.disconnect}>
              {live.connectionState === 'connecting' ? 'Cancel' : 'Stop'}
            </button>
          )}
          {connected && (
            <button aria-pressed={live.isMuted} onClick={live.toggleMute}>
              {live.isMuted ? 'Unmute microphone' : 'Mute microphone'}
            </button>
          )}
        </ControlGroup>
        {connected && <p>Stop the conversation to switch voices.</p>}
        {live.usageSeconds !== null && <p>Session audio · {live.usageSeconds} s</p>}
        <div
          role="log"
          aria-label="Assistant live captions"
          style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.6 }}
        >
          {live.transcript || (connected ? 'Listening…' : '')}
        </div>
      </Section>
      <Link to="/agui-gpt-live">Try GPT-Live with AG-UI and tool calling →</Link>
      <Section title="Session settings">
        <ControlGroup>
          <label>
            Voice model{' '}
            <select
              disabled={!idle}
              value={model}
              onChange={(event) => setModel(event.target.value as GptLiveOptions['model'])}
            >
              <option>gpt-live-1</option>
              <option>gpt-live-1-datazone</option>
            </select>
          </label>
          <label>
            Delegation model{' '}
            <select
              disabled={!idle}
              value={backend}
              onChange={(event) =>
                setBackend(event.target.value as GptLiveOptions['delegationModel'])
              }
            >
              <option>gpt-6.1-sol</option>
              <option>gpt-6-luna</option>
            </select>
          </label>
        </ControlGroup>
        <label>
          Instructions
          <textarea
            style={{
              width: '100%',
              boxSizing: 'border-box',
              marginTop: 8,
              padding: 12,
              font: 'inherit',
            }}
            rows={3}
            disabled={!idle}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
          />
        </label>
        <p>
          Preview · Requires the Voice Live proxy and a{' '}
          <a href="https://learn.microsoft.com/azure/ai-services/speech-service/how-to-voice-live-gpt-live#supported-models-and-regions">
            supported Foundry region
          </a>
          . Muting sends silence. Stop ends the billed session.
        </p>
      </Section>
    </SampleLayout>
  );
}
