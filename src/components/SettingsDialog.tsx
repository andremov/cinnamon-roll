import { useEffect, useRef, useState } from "react";
import { codemirrorSettings, themes } from "@strudel/codemirror";
import { getAudioDeviceName, listAudioDevices, listMidiOutputs, setAudioDevice } from "../strudel/setup";
import { Icon } from "./Icon";
import { SamplesPanel } from "./SamplesPanel";

type Log = (message: string, type?: "info" | "error") => void;

export interface EditorSettings {
  theme: string;
  fontSize: number;
  isLineWrappingEnabled: boolean;
}

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  onEditorSettingsChange: (settings: Partial<EditorSettings>) => void;
  log: Log;
}

const SECTIONS = ["Audio", "Samples", "MIDI and OSC", "Editor"] as const;
type Section = (typeof SECTIONS)[number];

const MIN_FONT_SIZE = 10;
const MAX_FONT_SIZE = 32;

function AudioSettings({ log }: { log: Log }) {
  const [devices, setDevices] = useState<string[] | null>(null);
  const [device, setDevice] = useState(getAudioDeviceName() ?? "");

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

  return (
    <section className="settings-group">
      <h3>Output device</h3>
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
          <p className="settings-text">Playing through: {device || "System default"}</p>
          <button className="button" onClick={loadDevices}>
            Choose Device...
          </button>
          <p className="settings-dim">
            Listing devices asks for microphone access, which is how the system reveals device names. Nothing is
            recorded from it.
          </p>
        </>
      )}
    </section>
  );
}

function ConnectionSettings({ log }: { log: Log }) {
  const [midiOutputs, setMidiOutputs] = useState<string[] | null>(null);

  const loadMidi = async () => {
    try {
      setMidiOutputs(await listMidiOutputs());
    } catch (err) {
      log(`MIDI is not available: ${err}`, "error");
    }
  };

  return (
    <>
      <section className="settings-group">
        <h3>MIDI</h3>
        <p className="settings-text">
          Add <code>.midi()</code> to a pattern to send it to a MIDI device, or <code>.midi("name")</code> to pick one.
        </p>
        {midiOutputs ? (
          midiOutputs.length ? (
            <ul className="settings-list">
              {midiOutputs.map((name) => (
                <li key={name}>
                  <code>{name}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="settings-dim">No MIDI outputs found.</p>
          )
        ) : (
          <button className="button" onClick={loadMidi}>
            Find MIDI Devices
          </button>
        )}
      </section>
      <section className="settings-group">
        <h3>OSC</h3>
        <p className="settings-text">
          Add <code>.osc()</code> to send a pattern to SuperDirt at <code>127.0.0.1:57120</code>. No bridge program is
          needed. Use <code>.oschost("...")</code> and <code>.oscport(...)</code> for another target.
        </p>
      </section>
    </>
  );
}

function EditorSettingsSection({ onChange }: { onChange: (settings: Partial<EditorSettings>) => void }) {
  const [settings, setSettings] = useState<EditorSettings>(() => codemirrorSettings.get());

  const update = (change: Partial<EditorSettings>) => {
    setSettings((prev) => ({ ...prev, ...change }));
    onChange(change);
  };

  return (
    <section className="settings-group">
      <h3>Appearance</h3>
      <label className="settings-row">
        <span>Theme</span>
        <select className="select" value={settings.theme} onChange={(event) => update({ theme: event.target.value })}>
          {Object.keys(themes).map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-row">
        <span>Font size</span>
        <input
          className="select settings-number"
          type="number"
          min={MIN_FONT_SIZE}
          max={MAX_FONT_SIZE}
          value={settings.fontSize}
          onChange={(event) => {
            const fontSize = Number(event.target.value);
            if (fontSize >= MIN_FONT_SIZE && fontSize <= MAX_FONT_SIZE) update({ fontSize });
          }}
        />
      </label>
      <label className="settings-row">
        <span>Wrap long lines</span>
        <input
          type="checkbox"
          checked={settings.isLineWrappingEnabled}
          onChange={(event) => update({ isLineWrappingEnabled: event.target.checked })}
        />
      </label>
    </section>
  );
}

// Everything that is set up once and then left alone: audio output, the
// sample library, MIDI and OSC, and how the editor looks
export function SettingsDialog({ open, onClose, onEditorSettingsChange, log }: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState<Section>("Audio");
  // Sections mount the first time the dialog opens and then stay, so a pack
  // download keeps its progress while the dialog is closed
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current!;
    if (open && !dialog.open) {
      setMounted(true);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="settings"
      aria-label="Settings"
      onClose={onClose}
      onClick={(event) => {
        // The dialog element itself is only hit when the click lands on the backdrop
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <nav className="settings-nav">
        <h2>Settings</h2>
        {SECTIONS.map((name) => (
          <button
            key={name}
            className={`settings-nav-item ${name === section ? "is-active" : ""}`}
            aria-current={name === section}
            onClick={() => setSection(name)}
          >
            {name}
          </button>
        ))}
      </nav>
      <div className="settings-body">
        <button className="icon-button settings-close" title="Close (Esc)" aria-label="Close settings" onClick={onClose}>
          <Icon name="close" />
        </button>
        {mounted && (
          <>
            <div hidden={section !== "Audio"}>
              <AudioSettings log={log} />
            </div>
            <div hidden={section !== "Samples"}>
              <SamplesPanel log={log} />
            </div>
            <div hidden={section !== "MIDI and OSC"}>
              <ConnectionSettings log={log} />
            </div>
            <div hidden={section !== "Editor"}>
              <EditorSettingsSection onChange={onEditorSettingsChange} />
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
