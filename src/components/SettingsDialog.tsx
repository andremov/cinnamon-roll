import { useState } from "react";
import { X } from "lucide-react";
import { codemirrorSettings, themes } from "@strudel/codemirror";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { getAudioDeviceName, listAudioDevices, listMidiOutputs, setAudioDevice } from "../strudel/setup";
import { SamplesPanel } from "./SamplesPanel";
import { SettingsGroup, SettingsList, SettingsListItem, SettingsNote, SettingsRow, SettingsText } from "./SettingsParts";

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

/** Stands for the system's default output, since a select item cannot have an empty value */
const DEFAULT_DEVICE = "default-device";

// The dialog's contents are discarded when it closes, so what took a
// permission prompt to find out is kept here for the next time it opens
let knownDevices: string[] | null = null;
let knownMidiOutputs: string[] | null = null;

const selectTrigger = "w-[200px] bg-popover text-xs";
const selectItem = "text-xs";

function AudioSettings({ log }: { log: Log }) {
  const [devices, setDevices] = useState(knownDevices);
  const [device, setDevice] = useState(getAudioDeviceName() ?? "");

  const loadDevices = async () => {
    try {
      knownDevices = await listAudioDevices();
      setDevices(knownDevices);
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
    <SettingsGroup title="Output device">
      {devices ? (
        <Select value={device || DEFAULT_DEVICE} onValueChange={chooseDevice}>
          <SelectTrigger size="sm" className={cn(selectTrigger, "w-full max-w-[280px]")} aria-label="Output device">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {!devices.includes(device) && (
              <SelectItem className={selectItem} value={device || DEFAULT_DEVICE}>
                {device || "System default"}
              </SelectItem>
            )}
            {devices.map((name) => (
              <SelectItem key={name} className={selectItem} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <>
          <SettingsText>Playing through: {device || "System default"}</SettingsText>
          <Button onClick={loadDevices}>Choose Device...</Button>
          <SettingsNote>
            Listing devices asks for microphone access, which is how the system reveals device names. Nothing is
            recorded from it.
          </SettingsNote>
        </>
      )}
    </SettingsGroup>
  );
}

function ConnectionSettings({ log }: { log: Log }) {
  const [midiOutputs, setMidiOutputs] = useState(knownMidiOutputs);

  const loadMidi = async () => {
    try {
      knownMidiOutputs = await listMidiOutputs();
      setMidiOutputs(knownMidiOutputs);
    } catch (err) {
      log(`MIDI is not available: ${err}`, "error");
    }
  };

  return (
    <>
      <SettingsGroup title="MIDI">
        <SettingsText>
          Add <code>.midi()</code> to a pattern to send it to a MIDI device, or <code>.midi("name")</code> to pick one.
        </SettingsText>
        {midiOutputs ? (
          midiOutputs.length ? (
            <SettingsList>
              {midiOutputs.map((name) => (
                <SettingsListItem key={name}>
                  <code>{name}</code>
                </SettingsListItem>
              ))}
            </SettingsList>
          ) : (
            <SettingsNote>No MIDI outputs found.</SettingsNote>
          )
        ) : (
          <Button onClick={loadMidi}>Find MIDI Devices</Button>
        )}
      </SettingsGroup>
      <SettingsGroup title="OSC">
        <SettingsText>
          Add <code>.osc()</code> to send a pattern to SuperDirt at <code>127.0.0.1:57120</code>. No bridge program is
          needed. Use <code>.oschost("...")</code> and <code>.oscport(...)</code> for another target.
        </SettingsText>
      </SettingsGroup>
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
    <SettingsGroup title="Appearance">
      <SettingsRow label="Theme">
        <Select value={settings.theme} onValueChange={(theme) => update({ theme })}>
          <SelectTrigger size="sm" className={selectTrigger}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" className="max-h-72">
            {Object.keys(themes).map((name) => (
              <SelectItem key={name} className={selectItem} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow label="Font size">
        <Input
          className="h-8 w-[72px] bg-popover px-2 text-xs md:text-xs"
          type="number"
          min={MIN_FONT_SIZE}
          max={MAX_FONT_SIZE}
          value={settings.fontSize}
          onChange={(event) => {
            const fontSize = Number(event.target.value);
            if (fontSize >= MIN_FONT_SIZE && fontSize <= MAX_FONT_SIZE) update({ fontSize });
          }}
        />
      </SettingsRow>
      <SettingsRow label="Wrap long lines">
        <Switch
          checked={settings.isLineWrappingEnabled}
          onCheckedChange={(isLineWrappingEnabled) => update({ isLineWrappingEnabled })}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}

// Everything that is set up once and then left alone: audio output, the
// sample library, MIDI and OSC, and how the editor looks
export function SettingsDialog({ open, onClose, onEditorSettingsChange, log }: SettingsDialogProps) {
  const [section, setSection] = useState<Section>("Audio");

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="grid h-[min(520px,calc(100vh-80px))] w-[min(760px,calc(100vw-80px))] max-w-none grid-cols-[176px_minmax(0,1fr)] gap-0 overflow-hidden bg-card p-0 shadow-[0_24px_80px_rgba(0,0,0,0.6)] sm:max-w-none"
      >
        <nav className="flex flex-col gap-0.5 border-r border-hairline bg-panel px-2 py-4">
          <DialogTitle className="px-2.5 pb-3 text-[15px] leading-normal font-bold">Settings</DialogTitle>
          {SECTIONS.map((name) => (
            <button
              key={name}
              className={cn(
                "rounded-md px-2.5 py-[7px] text-left text-[13px]",
                name === section
                  ? "bg-primary/12 text-primary"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
              aria-current={name === section}
              onClick={() => setSection(name)}
            >
              {name}
            </button>
          ))}
        </nav>
        <div className="relative overflow-y-auto px-7 pt-5 pb-7">
          <Hint label="Close" shortcut="Esc">
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-3 right-3"
              aria-label="Close settings"
              onClick={onClose}
            >
              <X />
            </Button>
          </Hint>
          <div>
            {section === "Audio" && <AudioSettings log={log} />}
            {section === "Samples" && <SamplesPanel log={log} />}
            {section === "MIDI and OSC" && <ConnectionSettings log={log} />}
            {section === "Editor" && <EditorSettingsSection onChange={onEditorSettingsChange} />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
