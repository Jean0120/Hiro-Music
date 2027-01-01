import { useEffect, useRef, useState, type RefObject } from "react";
import { Modal } from "./PlaylistDialog";

const frequencies = [60, 230, 910, 3600, 14000];
const labels = ["60 Hz", "230 Hz", "910 Hz", "3,6 kHz", "14 kHz"];
const presets = {
  Plano: [0, 0, 0, 0, 0],
  "Bass Boost": [8, 4, 0, -1, 0],
  "Urbano / Reggaetón": [6, 3, -1, 2, 3],
  "Rock / Pop": [4, 1, -2, 3, 4],
  Vocal: [-3, -1, 3, 5, 1],
  Electrónica: [6, 2, -2, 3, 5],
};
type Preset = keyof typeof presets | "Personalizado";
type Settings = { enabled: boolean; preset: Preset; gains: number[] };
const flat: Settings = {
  enabled: false,
  preset: "Plano",
  gains: presets.Plano,
};
const key = "hiromusic:eq";
function readSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      typeof saved?.enabled === "boolean" &&
      (saved.preset === "Personalizado" ||
        Object.hasOwn(presets, saved.preset)) &&
      Array.isArray(saved.gains) &&
      saved.gains.length === 5 &&
      saved.gains.every(
        (n: unknown) => typeof n === "number" && Math.abs(n) <= 12,
      )
    )
      return saved;
  } catch {
    /* Configuración inválida */
  }
  return flat;
}
function createGraph(elements: HTMLAudioElement[]) {
  const context = new AudioContext();
  const input = context.createGain();
  for (const element of elements)
    context.createMediaElementSource(element).connect(input);
  const filters = frequencies.map((frequency) => {
    const filter = context.createBiquadFilter();
    filter.type = "peaking";
    filter.frequency.value = frequency;
    filter.Q.value = 0.8;
    return filter;
  });
  let last: AudioNode = context.createGain();
  const wet = last;
  for (const filter of filters) {
    last.connect(filter);
    last = filter;
  }
  last.connect(context.destination);
  input.connect(wet);
  return { context, input, filters, wet, enabled: true };
}
export function useEqualizer(
  first: RefObject<HTMLAudioElement | null>,
  second: RefObject<HTMLAudioElement | null>,
) {
  const [settings, setSettings] = useState(readSettings);
  const graph = useRef<ReturnType<typeof createGraph> | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(settings));
    } catch {
      /* Almacenamiento no disponible */
    }
    if (window.runtime.native) {
      void window.runtime.native
        .setEqualizer(
          settings.enabled,
          settings.enabled ? settings.gains : flat.gains,
        )
        .catch(() => {});
      return;
    }
    if (!first.current || !second.current) return;
    if (settings.enabled && !graph.current)
      graph.current = createGraph([first.current!, second.current!]);
    const current = graph.current;
    if (!current) return;
    const { input, filters, context } = current;
    if (current.enabled !== settings.enabled) {
      input.disconnect();
      input.connect(settings.enabled ? current.wet : context.destination);
      current.enabled = settings.enabled;
    }
    const gains = settings.enabled ? settings.gains : flat.gains;
    input.gain.setTargetAtTime(
      10 ** (-Math.max(0, ...gains) / 20),
      context.currentTime,
      0.01,
    );
    filters.forEach((filter, i) =>
      filter.gain.setTargetAtTime(gains[i], context.currentTime, 0.01),
    );
    if (context.state === "suspended") void context.resume().catch(() => {});
  }, [settings, first, second]);
  function resume() {
    const context = graph.current?.context;
    if (context && context.state === "suspended")
      void context.resume().catch(() => {});
  }
  const panel = open && (
    <Modal title="Ecualizador" close={() => setOpen(false)}>
      <div className="eq-panel">
        <label className="tray-setting">
          <input
            role="switch"
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) =>
              setSettings({ ...settings, enabled: e.target.checked })
            }
          />
          Activar ecualizador
        </label>
        <select
          aria-label="Preajuste"
          className="field"
          value={settings.preset}
          onChange={(e) => {
            const preset = e.target.value as Preset;
            setSettings({
              ...settings,
              preset,
              gains:
                preset === "Personalizado" ? settings.gains : presets[preset],
            });
          }}
        >
          {Object.keys(presets).map((name) => (
            <option key={name}>{name}</option>
          ))}
          <option>Personalizado</option>
        </select>
        <div className="eq-bands">
          {labels.map((label, i) => (
            <label key={label}>
              <span>
                {settings.gains[i] > 0 ? "+" : ""}
                {settings.gains[i]} dB
              </span>
              <input
                type="range"
                aria-label={label}
                min={-12}
                max={12}
                value={settings.gains[i]}
                style={
                  {
                    "--fill": ((settings.gains[i] + 12) / 24) * 100 + "%",
                  } as React.CSSProperties
                }
                onChange={(e) => {
                  const gains = settings.gains.slice();
                  gains[i] = +e.target.value;
                  setSettings({ ...settings, gains, preset: "Personalizado" });
                }}
              />
              {label}
            </label>
          ))}
        </div>
        <button
          className="pill"
          onClick={() => setSettings({ ...flat, enabled: settings.enabled })}
        >
          Restablecer
        </button>
      </div>
    </Modal>
  );
  return {
    panel,
    open: () => setOpen(true),
    enabled: settings.enabled,
    resume,
  };
}
