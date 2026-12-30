import { useCallback, useEffect, useRef, useState } from 'react';
import type { FunctionTool } from '@iloveagents/foundry-voice-live-react';
import type { VoiceLiveAgent } from '@iloveagents/foundry-voice-live-agui/react';

const cities = new Map([
  ['Munich', '48.14,11.58'],
  ['Berlin', '52.52,13.41'],
  ['Hamburg', '53.55,9.99'],
  ['London', '51.51,-0.13'],
  ['Paris', '48.86,2.35'],
]);
const colors = new Map([
  ['blue', '#1558a5'],
  ['green', '#14634b'],
  ['purple', '#6539a0'],
  ['default', ''],
]);
const revenue = [32, 48, 42, 65];
const itemsSchema = { items: { type: 'array', items: { type: 'string' }, maxItems: 30 } };
function tool(name: string, description: string, properties: object = {}): FunctionTool {
  return {
    name,
    description,
    type: 'function',
    parameters: {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  };
}
export const LIVE_TOOLS = [
  tool('get_time', 'Read local browser time and time zone.'),
  tool('set_theme', 'Change this page theme.', {
    theme: { type: 'string', enum: ['dark', 'light'] },
  }),
  tool('set_background', 'Change the page background.', {
    color: { type: 'string', enum: [...colors.keys()] },
  }),
  tool('update_list', 'Create or replace the shopping list. Use [] to clear.', itemsSchema),
  tool('add_items', 'Append items to the shopping list.', itemsSchema),
  tool(
    'show_chart',
    'Show quarterly revenue in thousands of euros. Illustrative sample data only.'
  ),
  tool('get_weather', 'Show current weather. Use Munich for München.', {
    city: { type: 'string', enum: [...cities.keys()] },
  }),
];

interface Weather {
  city: string;
  celsius: number;
  windKmh: number;
}
interface LiveTools {
  execute: (name: string, args: string) => Promise<object>;
  cancelWeather: () => void;
  cards: JSX.Element;
  theme: string;
  background: string;
}

export function useLiveTools(): LiveTools {
  const [theme, setTheme] = useState('light');
  const [background, setBackground] = useState('');
  const [weather, setWeather] = useState<Weather>();
  const [chart, setChart] = useState(false);
  const [clock, setClock] = useState('');
  const [items, setItems] = useState<string[]>();
  const list = useRef<string[]>([]);
  const request = useRef<AbortController>();
  const cancelWeather = useCallback((): void => {
    request.current?.abort();
  }, []);
  useEffect(() => cancelWeather, [cancelWeather]);
  async function execute(name: string, args: string): Promise<object> {
    const params = JSON.parse(args);
    switch (name) {
      case 'get_time': {
        const time = new Date().toLocaleTimeString();
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        setClock(time + ' · ' + zone);
        return { time, zone };
      }
      case 'set_theme':
        if (params.theme !== 'light' && params.theme !== 'dark') throw Error('Invalid theme');
        setTheme(params.theme);
        return { theme: params.theme };
      case 'set_background': {
        const value = colors.get(params.color);
        if (value === undefined) throw Error('Invalid color');
        setBackground(value);
        return { color: params.color };
      }
      case 'update_list':
      case 'add_items': {
        const values: unknown = params.items;
        if (
          !Array.isArray(values) ||
          values.length > 30 ||
          !values.every((v) => typeof v === 'string' && v.trim() && v.length <= 80)
        )
          throw Error('Invalid items');
        const next = [
          ...new Set([
            ...(name === 'add_items' ? list.current : []),
            ...values.map((v) => v.trim()),
          ]),
        ];
        if (next.length > 30) throw Error('List full');
        list.current = next;
        setItems(next);
        return { items: next };
      }
      case 'show_chart':
        setChart(true);
        return { sampleRevenueThousandsEUR: revenue };
      case 'get_weather': {
        const coords = cities.get(params.city);
        if (!coords) throw Error('Unsupported city');
        cancelWeather();
        const controller = new AbortController();
        request.current = controller;
        const timeout = setTimeout(() => controller.abort(), 8000);
        try {
          const [lat, lon] = coords.split(',');
          const response = await fetch(
            'https://api.open-meteo.com/v1/forecast?latitude=' +
              lat +
              '&longitude=' +
              lon +
              '&current=temperature_2m,wind_speed_10m',
            { signal: controller.signal, referrerPolicy: 'no-referrer' }
          );
          if (!response.ok) throw Error('Weather unavailable');
          const { current } = await response.json();
          if (
            controller.signal.aborted ||
            !Number.isFinite(current?.temperature_2m) ||
            !Number.isFinite(current?.wind_speed_10m)
          )
            throw Error('Invalid weather');
          const data = {
            city: params.city,
            celsius: current.temperature_2m,
            windKmh: current.wind_speed_10m,
          };
          setWeather(data);
          return data;
        } finally {
          clearTimeout(timeout);
        }
      }
      default:
        throw Error('Unknown tool');
    }
  }
  const cards = (
    <div className="live-cards" aria-live="polite">
      {clock && <output>get_time · {clock}</output>}
      {weather && (
        <article>
          <strong>
            {weather.city} · {weather.celsius} °C
          </strong>
          <div>
            Wind {weather.windKmh} km/h · <a href="https://open-meteo.com/">Open-Meteo</a>
          </div>
        </article>
      )}
      {items && (
        <article>
          <strong>Shopping list · {items.length}</strong>
          {items.map((item) => (
            <label key={item}>
              <input type="checkbox" /> {item}
            </label>
          ))}
        </article>
      )}
      {chart && (
        <article>
          <strong>Quarterly revenue · sample data</strong>
          {revenue.map((value, i) => (
            <div key={i}>
              Q{i + 1} <meter value={value} max={70} /> €{value}k
            </div>
          ))}
        </article>
      )}
    </div>
  );
  return { execute, cancelWeather, cards, theme, background };
}

interface Call {
  id: string;
  name: string;
  args: string;
  start: number;
  result?: string;
  duration?: number;
  status: string;
}
export function ToolInspector({ agent }: { agent: VoiceLiveAgent }): JSX.Element {
  const [calls, setCalls] = useState<Call[]>([]);
  useEffect(() => {
    const subscription = agent.events$.subscribe((event) => {
      const e = event as {
        type: string;
        toolCallId?: string;
        toolCallName?: string;
        delta?: string;
        content?: string;
      };
      const now = performance.now();
      if (e.type === 'TOOL_CALL_START' && e.toolCallId) {
        const call = {
          id: e.toolCallId,
          name: e.toolCallName ?? 'tool',
          args: '',
          start: now,
          status: 'Running',
        };
        setCalls((old) => [call, ...old.slice(0, 19)]);
      } else if (
        ['TOOL_CALL_ARGS', 'TOOL_CALL_RESULT', 'RUN_FINISHED', 'RUN_ERROR'].includes(e.type)
      ) {
        setCalls((old) =>
          old.map((call) => {
            if (call.status !== 'Running') return call;
            const duration = Math.round(now - call.start);
            if (e.type.startsWith('RUN_')) return { ...call, status: 'Interrupted', duration };
            if (e.toolCallId !== call.id) return call;
            if (e.type === 'TOOL_CALL_ARGS') return { ...call, args: call.args + (e.delta ?? '') };
            return {
              ...call,
              result: e.content,
              duration,
              status: e.content?.startsWith('{"error":') ? 'Failed' : 'Completed',
            };
          })
        );
      }
    });
    return () => subscription.unsubscribe();
  }, [agent]);
  return (
    <div className="live-inspector">
      {!calls.length && (
        <p>Try “Switch to dark mode” or “Add milk and butter to my shopping list”.</p>
      )}
      {calls.map((call, i) => (
        <details key={call.id} open={i === 0}>
          <summary>
            <strong>{call.name}</strong> · {call.status}{' '}
            {call.duration !== undefined && ' · ' + call.duration + ' ms'}
          </summary>
          <pre>Arguments {call.args}</pre>
          <pre>Result {call.result ?? '—'}</pre>
        </details>
      ))}
    </div>
  );
}
