# @iloveagents/foundry-voice-live-agui

Bridge a Microsoft **Foundry Voice Live** session to the **[AG-UI](https://github.com/ag-ui-protocol/ag-ui) protocol** — so a spoken turn becomes a standard AG-UI run (`RUN_STARTED` → `TEXT_MESSAGE_*` → `TOOL_CALL_*` → `RUN_FINISHED`) that any AG-UI consumer can render.

It is transport-agnostic (WebSocket **and** WebRTC), needs no agent-UI framework to render, and ships a **doctor** that tells you whether an AG-UI endpoint is fit to drive a voice session.

```
core/    pure mapper + run policy + voice-state (no React, no rxjs, no DOM)
agent/   VoiceLiveAgent — a client-side AG-UI AbstractAgent driven by the session
react/   useVoiceLiveAgent + useVoiceLiveAgentBinding
doctor/  endpoint conformance + voice-readiness probe (also the CLI bin)
```

## Install

```bash
pnpm add @iloveagents/foundry-voice-live-agui @iloveagents/foundry-voice-live-react @ag-ui/client@^1.0.9 rxjs zod@^4.6.6
```

`@ag-ui/client`, `rxjs`, `react`, and the Voice Live React SDK are peer dependencies (kept as singletons so rxjs observables and `instanceof` checks interoperate). The AG-UI client uses the app's Zod peer to validate events.

The bridge emits AG-UI protocol 1.0. Read correlation IDs on `RUN_ERROR` from `event.metadata.threadId` and `event.metadata.runId`.

## Use it in React

`useVoiceLiveAgent` builds the agent; `useVoiceLiveAgentBinding` runs a Voice Live session and streams every server event into it as AG-UI events. The agent is a standard `AbstractAgent`, so you can render it with your own UI (below) or hand it to any AG-UI-compatible chat UI.

```tsx
import {
  useVoiceLiveAgent,
  useVoiceLiveAgentBinding,
} from '@iloveagents/foundry-voice-live-agui/react';

function Voice() {
  const agent = useVoiceLiveAgent({ threadId: 'demo' });
  const voice = useVoiceLiveAgentBinding(agent, {
    connection: { proxyUrl: 'wss://your-proxy/ws?model=gpt-realtime' },
    session: { instructions: 'Answer in one or two short sentences.' },
  });

  // Render agent.messages / agent.state.voice however you like, and subscribe to
  // agent.events$ for the raw AG-UI stream. voice.connect() / disconnect() / toggleMute()
  // are the usual Voice Live controls.
  return <button onClick={() => voice.connect()}>Start</button>;
}
```

Switching to WebRTC is one line — `connection: { ..., transport: 'webrtc' }`. The mapper produces the same AG-UI events either way, and it already handles WebRTC's out-of-order case where `response.done` can arrive before its tool-call arguments.

A full working example (transcript, live event stream, WebSocket/WebRTC toggle, `get_time` tool calling, manual microphone controls, response interruption, and offline simulation) is in the repo at `examples/src/pages/AguiVoice.tsx`.

## Bring your own AG-UI backend

Every first-party AG-UI integration (LangGraph, CrewAI, Mastra, Pydantic AI, Microsoft Agent Framework, a hand-rolled handler, …) exposes the same contract: `POST RunAgentInput → SSE of AG-UI events`. Prove yours is voice-ready before wiring it up:

```bash
npx foundry-voice-live-agui doctor https://your-host/agui --bearer $TOKEN
```

It POSTs a minimal `RunAgentInput`, reads the raw SSE, verifies the stream against AG-UI's ordering rules (naming the exact offending event on failure), and prints a report: text streaming, tool events, state, interrupts, keepalives, first-token latency, thread continuity, and a **voice-readiness verdict** (`ready` / `usable` / `unfit`). Exit code is `0` when the endpoint is a valid AG-UI stream with assistant text, so it drops into CI and a proxy healthcheck unchanged.

```ts
import { probeEndpoint, formatReport } from '@iloveagents/foundry-voice-live-agui/doctor';

const report = await probeEndpoint({ url, headers });
console.log(formatReport(report));
```

## Entry points

| Import                                 | Contents                                                      |
| -------------------------------------- | ------------------------------------------------------------- |
| `@iloveagents/foundry-voice-live-agui` | core + `VoiceLiveAgent` (no React)                            |
| `.../core`                             | mapper, run policy, voice-state, id helpers (React/rxjs-free) |
| `.../react`                            | `useVoiceLiveAgent`, `useVoiceLiveAgentBinding`               |
| `.../doctor`                           | `probeEndpoint`, `formatReport`                               |

## License

MIT

Run `just dev-proxy` and `just dev-examples`, then open [AG-UI Voice](http://localhost:3001/agui-voice). Choose WebSocket or WebRTC, start the conversation, and type “What time is it?” to see the tool events and result in the AG-UI stream. Enable the microphone explicitly to speak. Offline simulation is available while disconnected.

The binding gates typed turns on full session readiness, forwards automatic and manual tool results, discards asynchronous executor results from ended sessions, and detaches the bridge on unmount. It requires Voice Live React SDK 0.9.0 or later.

## GPT-Live sessions

Install version 0.9.0 or later of the React SDK and bridge together. The
[GPT-Live example](../../examples/src/pages/AguiGptLive.tsx) renders the agent's
messages and events and implements a local clock tool.

```tsx
import {
  useGptLiveAgentBinding,
  useVoiceLiveAgent,
} from '@iloveagents/foundry-voice-live-agui/react';

function Conversation() {
  const agent = useVoiceLiveAgent({ threadId: 'live' });
  const live = useGptLiveAgentBinding(agent, {
    proxyUrl: 'ws://localhost:8080/ws',
    voice: 'marin',
  });
  return live.connectionState === 'disconnected' ? (
    <button onClick={live.connect}>Start</button>
  ) : (
    <button onClick={live.disconnect}>Stop</button>
  );
}
```

The binding uses the GPT-Live WebSocket protocol. For typed input, add a user
message with `agent.addMessage` and call `agent.runAgent()`. Spoken turns start
automatically. GPT-Live streams continuous transcript fragments, so the binding
infers run boundaries from a speaker change or 1.5 seconds of assistant transcript
silence. After a tool result it waits up to 10 seconds for a follow-up. Long pauses
can split a reply into multiple runs. Cancelling stops local playback and closes
the agent run. The remote session continues until disconnect.
