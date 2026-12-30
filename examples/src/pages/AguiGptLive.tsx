import { useEffect, useState } from 'react';

import {
  useGptLiveAgentBinding,
  useVoiceLiveAgent,
} from '@iloveagents/foundry-voice-live-agui/react';

import {
  ControlGroup,
  ErrorPanel,
  SampleLayout,
  Section,
  StatusBadge,
  TextInput,
  TranscriptPanel,
} from '../components';
import { proxyWsUrl } from '../lib/connection';
import type { TranscriptEntry } from '../lib/useTranscripts';
import { useAgentView } from './AguiVoice';
import { LIVE_TOOLS, ToolInspector, useLiveTools } from './liveTools';
import './liveTools.css';

export function AguiGptLive(): JSX.Element {
  const agent = useVoiceLiveAgent({ threadId: 'agui-gpt-live' });
  const view = useAgentView(agent);
  const [error, setError] = useState<string | null>(null);
  const { theme, background, cards, execute, cancelWeather } = useLiveTools();
  const live = useGptLiveAgentBinding(agent, {
    proxyUrl: proxyWsUrl(),
    voice: 'marin',
    instructions:
      'Keep replies short. Reply in the language you hear. Use the provided tools for every action and local time request. Wait for the result before claiming success. Revenue is sample data.',
    tools: LIVE_TOOLS,
    toolExecutor: execute,
  });
  const connected = live.connectionState === 'connected';
  useEffect(() => {
    if (!connected) cancelWeather();
  }, [connected, cancelWeather]);
  const transcripts: TranscriptEntry[] = [];
  for (const message of view.messages) {
    if (message.role !== 'assistant' && message.role !== 'user') continue;
    const text =
      typeof message.content === 'string'
        ? message.content
        : message.content?.map((part) => (part.type === 'text' ? part.text : '')).join('');
    if (text) transcripts.push({ role: message.role, text, isFinal: true });
  }
  function submit(text: string): void {
    if (!connected) return;
    setError(null);
    agent.addMessage({ id: crypto.randomUUID(), role: 'user', content: text });
    void agent.runAgent().catch((cause: unknown) => setError(String(cause)));
  }

  return (
    <div
      className="live-demo"
      data-theme={theme}
      style={{ backgroundColor: background || undefined }}
      data-colored={!!background}
    >
      <SampleLayout
        title="GPT-Live + AG-UI"
        description="Speak or type to change the theme, build a shopping list, show sample revenue or check the weather in Munich, Berlin, Hamburg, London or Paris."
      >
        <ErrorPanel error={live.error || error} />
        <Section title="Marin · GPT-Live 1">
          <StatusBadge status={live.connectionState} />
          <ControlGroup>
            {live.connectionState === 'disconnected' ? (
              <button onClick={live.connect}>Start conversation</button>
            ) : (
              <button disabled={live.connectionState === 'closing'} onClick={live.disconnect}>
                Stop
              </button>
            )}
            {connected && (
              <button onClick={live.toggleMute}>{live.isMuted ? 'Unmute' : 'Mute'}</button>
            )}
            <button
              disabled={!connected}
              onClick={() => submit('What time is it? Call get_time and tell me the result.')}
            >
              Ask for local time
            </button>
          </ControlGroup>
          <ControlGroup>
            {(
              [
                ['Dark mode', 'Switch to dark mode using set_theme.'],
                ['Blue background', 'Set the background to blue.'],
                ['Shopping list', 'Create a shopping list with milk and butter using update_list.'],
                ['Munich weather', 'Show the weather in Munich using get_weather.'],
                ['Show revenue', 'Show the sample revenue chart.'],
              ] as const
            ).map(([label, prompt]) => (
              <button key={label} disabled={!connected} onClick={() => submit(prompt)}>
                {label}
              </button>
            ))}
          </ControlGroup>
          {cards}
        </Section>
        <Section title="Tool call inspector">
          <ToolInspector agent={agent} />
        </Section>
        <TranscriptPanel transcripts={transcripts} title="Conversation from agent.messages" />
        <TextInput disabled={!connected} onSend={submit} />
        <Section title="AG-UI events · newest first">
          <div className="code-block" style={{ maxHeight: 280, overflowY: 'auto' }}>
            {view.raw
              .slice()
              .reverse()
              .map((event) => (
                <div key={event.n}>
                  {event.type} {event.detail}
                </div>
              ))}
          </div>
        </Section>
      </SampleLayout>
    </div>
  );
}
