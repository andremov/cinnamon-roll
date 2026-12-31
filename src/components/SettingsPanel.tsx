import { useState } from "react";
import { codemirrorSettings, themes } from "@strudel/codemirror";
import { getAudioDeviceName, listAudioDevices, listMidiOutputs, setAudioDevice } from "../strudel/setup";

interface SettingsPanelProps {
  onThemeChange: (theme: string) => void;
  log: (message: string, type?: "info" | "error") => void;
}

// Audio output, MIDI and OSC, and the editor theme
export function SettingsPanel({ onThemeChange, log }: SettingsPanelProps) {
  const [devices, setDevices] = useState<string[] | null>(null);
  const [device, setDevice] = useState(getAudioDeviceName() ?? "");
  const [midiOutputs, setMidiOutputs] = useState<string[] | null>(null);
  const [theme, setTheme] = useState<string>(codemirrorSettings.get().theme);

  const loadDevices = async () => {
    try {
      setDevices(await listAudioDevices());
    } catch (err) {
      log(`Could not list audio devices: ${err}`, "error");
    }
  };

  const chooseDevice = async (name: string) => {
    try {
      await setAudioDevice(name);
      setDevice(name);
      log(`Audio output: ${name}`);
    } catch (err) {
      log(`Could not switch audio output: ${err}`, "error");
    }
  };

  const loadMidi = async () => {
    try {
      setMidiOutputs(await listMidiOutputs());
    } catch (err) {
      log(`MIDI is not available: ${err}`, "error");
    }
  };

  return (
    <div className="panel-columns">
      <section>
        <h3>Audio output</h3>
        {devices ? (
          <select className="select" value={device} onChange={(event) => chooseDevice(event.target.value)}>
            {!devices.includes(device) && <option value={device}>{device || "System default"}</option>}
            {devices.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        ) : (
          <>
            <p className="panel-text">Current: {device || "System default"}</p>
            <button className="button" onClick={loadDevices}>
              Choose Device...
            </button>
            <p className="panel-dim">
              Listing devices asks for microphone access, which is how the system reveals device names. Nothing is
              recorded from it.
            </p>
          </>
        )}
      </section>

      <section>
        <h3>MIDI</h3>
        <p className="panel-text">
          Add <code>.midi()</code> to a pattern to send it to a MIDI device, or <code>.midi("name")</code> to pick one.
        </p>
        {midiOutputs ? (
          midiOutputs.length ? (
            <ul className="panel-list">
              {midiOutputs.map((name) => (
                <li key={name}>
                  <code>{name}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="panel-dim">No MIDI outputs found.</p>
          )
        ) : (
          <button className="button" onClick={loadMidi}>
            Find MIDI Devices
          </button>
        )}
      </section>

      <section>
        <h3>OSC</h3>
        <p className="panel-text">
          Add <code>.osc()</code> to send a pattern to SuperDirt at <code>127.0.0.1:57120</code>. No bridge program is
          needed. Use <code>.oschost("...")</code> and <code>.oscport(...)</code> for another target.
        </p>
      </section>

      <section>
        <h3>Editor theme</h3>
        <select
          className="select"
          value={theme}
          onChange={(event) => {
            setTheme(event.target.value);
            onThemeChange(event.target.value);
          }}
        >
          {Object.keys(themes).map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </section>
    </div>
  );
}
