import { Link } from 'react-router-dom';

interface SampleInfo {
  path: string;
  title: string;
  description: string;
}

const samples: Record<string, SampleInfo[]> = {
  'Voice Examples': [
    {
      path: '/gpt-live',
      title: 'GPT-Live · Full duplex',
      description:
        'Talk over the assistant, change direction mid-sentence and follow live captions.',
    },
    {
      path: '/current-capabilities',
      title: 'Streaming Text',
      description: 'Incremental text input, native Azure voices, MAI transcription, and tools',
    },
    {
      path: '/voice-webrtc-waveform',
      title: 'WebRTC Waveform',
      description: 'WebRTC audio with realtime visualisation',
    },
    {
      path: '/voice-basic',
      title: 'GPT Realtime 2.1',
      description: 'Compare Realtime 2.1, 2.1 mini and the original Realtime with Marin',
    },
    {
      path: '/voice-advanced',
      title: 'Advanced Voice Chat',
      description: 'Semantic VAD, echo cancellation, noise suppression, and barge-in',
    },
    {
      path: '/voice-webrtc',
      title: 'Voice over WebRTC (Preview)',
      description: 'Low-latency RTP audio with a WebSocket control channel and data-channel events',
    },
    {
      path: '/azure-realtime',
      title: 'Azure Realtime Voices',
      description: 'Try 34 native voices, including Florian and Seraphina in German',
    },
    {
      path: '/byom',
      title: 'Bring Your Own Model',
      description:
        'Voice Live around a model deployed in your Foundry resource — Claude, Grok, gpt-5.x, fine-tunes',
    },
    {
      path: '/voice-proxy',
      title: 'Voice with Proxy',
      description: 'Secure backend proxy pattern with API key protection',
    },
    {
      path: '/voice-proxy-msal',
      title: 'Voice with MSAL',
      description: 'Microsoft Entra ID authentication flow',
    },
  ],
  'Avatar Examples': [
    {
      path: '/avatar-basic',
      title: 'Basic Avatar',
      description: 'Video stream rendering with lisa character',
    },
    {
      path: '/avatar-advanced',
      title: 'Advanced Avatar',
      description: '1080p video with transparent background (chroma key)',
    },
    {
      path: '/avatar-proxy',
      title: 'Avatar with Proxy',
      description: 'Secure backend proxy with avatar video',
    },
    {
      path: '/avatar-proxy-msal',
      title: 'Avatar with MSAL',
      description: 'Entra ID authentication with avatar',
    },
  ],
  'Foundry Agent Service': [
    {
      path: '/foundry-agent',
      title: 'Voice',
      description: 'Server-side auth via DefaultAzureCredential. No MSAL needed.',
    },
    {
      path: '/foundry-agent-msal',
      title: 'Voice (MSAL)',
      description: 'Per-user Entra ID authentication with MSAL in the browser.',
    },
    {
      path: '/foundry-agent-avatar',
      title: 'Avatar',
      description: 'Avatar with server-side auth via DefaultAzureCredential.',
    },
    {
      path: '/foundry-agent-avatar-msal',
      title: 'Avatar (MSAL)',
      description: 'Avatar with per-user Entra ID authentication.',
    },
  ],
  'Advanced Features': [
    {
      path: '/function-calling',
      title: 'Function Calling',
      description: 'Tool definitions with get_weather and get_time examples',
    },
    {
      path: '/interim-response',
      title: 'Interim Responses',
      description: 'Filler messages while a slow tool runs or latency is high',
    },
    {
      path: '/mcp-tools',
      title: 'MCP Server Tools',
      description: 'Server-side MCP tools with an approval flow',
    },
    {
      path: '/agui-gpt-live',
      title: 'GPT-Live + AG-UI',
      description:
        'Voice-controlled shopping list, weather, themes, charts and a live tool inspector',
    },
    {
      path: '/agui-voice',
      title: 'AG-UI Voice',
      description: 'Bridge a voice session to the AG-UI protocol, rendered with plain React',
    },
    {
      path: '/audio-visualizer',
      title: 'Audio Visualizer',
      description: 'Real-time waveform visualization with Web Audio API',
    },
    {
      path: '/viseme',
      title: 'Viseme Data',
      description: 'Mouth shape data for custom avatar lip-sync',
    },
    {
      path: '/live2d-avatar',
      title: 'Live2D Avatar',
      description: 'Live2D Cubism model with viseme-driven lip-sync',
    },
    {
      path: '/avatar-3d',
      title: '3D Avatar',
      description: 'React Three Fiber avatar with ReadyPlayerMe model',
    },
  ],
};

function SampleCard({ sample }: { sample: SampleInfo }): JSX.Element {
  return (
    <Link to={sample.path} className="sample-card">
      <h3 className="sample-card__title">{sample.title}</h3>
      <p className="sample-card__description">{sample.description}</p>
    </Link>
  );
}

export function HomePage(): JSX.Element {
  return (
    <div className="sample-layout">
      <header className="home-header">
        <h1 className="home-title">Foundry Voice Live React</h1>
        <p className="home-subtitle">React SDK for Microsoft Azure AI Voice Live API</p>
      </header>

      {Object.entries(samples).map(([category, categoryItems]) => (
        <section key={category} className="category-section">
          <h2 className="category-title">{category}</h2>
          <div>
            {categoryItems.map((sample) => (
              <SampleCard key={sample.path} sample={sample} />
            ))}
          </div>
        </section>
      ))}

      <footer className="home-footer">
        <p className="home-footer__text">
          Built with{' '}
          <a
            href="https://iloveagents.ai"
            target="_blank"
            rel="noopener noreferrer"
            className="home-footer__link"
          >
            iLoveAgents.ai
          </a>
        </p>
      </footer>
    </div>
  );
}
