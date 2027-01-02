import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { codemirrorSettings, themes } from "@strudel/codemirror";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import { setAssistantEnabled, useAssistantEnabled } from "@/lib/assistantEnabled";
import { ASSISTANT_MODELS, setAssistantModel, useAssistantModel } from "@/lib/assistantModel";
import { setAutoSave, useAutoSave } from "@/lib/autoSave";
import { getLiveUpdate, setLiveUpdate } from "@/lib/liveUpdate";
import { setShareUsage, usageAvailable, useShareUsage } from "@/lib/usage";
import { cn } from "@/lib/utils";
import { APP_THEMES, editorSettingsFor, getAppTheme, setAppTheme, type AppTheme } from "../theme";
import { isTauri, openUrl } from "../native";
import { checkForUpdate, useUpdateState } from "../updates";
import { getAudioDeviceName, listAudioDevices, listMidiOutputs, setAudioDevice } from "../strudel/setup";
import { PdfReaderPanel } from "./PdfReaderPanel";
import { SamplesPanel } from "./SamplesPanel";
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
  SettingsNote,
  SettingsRow,
  SettingsText,
} from "./SettingsParts";

type Log = (message: string, type?: "info" | "error") => void;

export interface EditorSettings {
  theme: string;
  fontFamily: string;
  fontSize: number;
  isLineWrappingEnabled: boolean;
  isTooltipEnabled: boolean;
}

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  onEditorSettingsChange: (settings: Partial<EditorSettings>) => void;
  onInstallUpdate: () => void;
  log: Log;
}

const SECTIONS = ["Playback", "Audio", "Samples", "PDF Import", "MIDI and OSC", "Assistant", "Appearance", "Privacy", "Updates", "Support"] as const;
type Section = (typeof SECTIONS)[number];
const SHOWN_SECTIONS = SECTIONS.filter((name) => name !== "Privacy" || usageAvailable);

const MIN_FONT_SIZE = 10;
const MAX_FONT_SIZE = 32;

/** The README's section, so that installed copies always lead to the current ways to help */
const SUPPORT_URL = "https://github.com/andremov/cinnamon-roll#support";
const PRIVACY_URL = "https://github.com/andremov/cinnamon-roll/blob/main/docs/privacy.md";

/** Stands for the system's default output, since a select item cannot have an empty value */
const DEFAULT_DEVICE = "default-device";

// The dialog's contents are discarded when it closes, so what took a
// permission prompt to find out is kept here for the next time it opens
let knownDevices: string[] | null = null;
let knownMidiOutputs: string[] | null = null;

const selectTrigger = "w-[200px] bg-popover text-xs";
const selectItem = "text-xs";

function PlaybackSettings() {
  const [liveUpdate, setChecked] = useState(getLiveUpdate);
  const autoSave = useAutoSave();
  const assistantEnabled = useAssistantEnabled();

  return (
    <SettingsGroup title="Editing">
      <SettingsRow label="Update while playing">
        <Switch
          checked={liveUpdate}
          onCheckedChange={(on) => {
            setLiveUpdate(on);
            setChecked(on);
          }}
        />
      </SettingsRow>
      <SettingsNote>
        Edits to the playing pattern take effect half a second after you stop typing. Code with an error in it is left
        out until it works. When this is off, press Ctrl+Enter to apply them.
      </SettingsNote>
      <SettingsRow label="Save files automatically">
        <Switch checked={autoSave} onCheckedChange={setAutoSave} />
      </SettingsRow>
      <SettingsNote>
        Files are saved a second after each edit
        {assistantEnabled && ", including edits the assistant makes in the editor"}. New patterns still need saving once
        to give them a file. Either way, unsaved edits come back if the app closes unexpectedly.
      </SettingsNote>
    </SettingsGroup>
  );
}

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

function AssistantSettings() {
  const enabled = useAssistantEnabled();

  return (
    <>
      <SettingsGroup title="AI assistant">
        <SettingsRow label="Use the assistant">
          <Switch checked={enabled} onCheckedChange={setAssistantEnabled} />
        </SettingsRow>
        <SettingsNote>
          Adds a chat to the sidebar where Claude can write, play and fix patterns with you. It needs Claude Code,
          installed and signed in. Turning this off hides every AI feature and stops Claude if it is working. Your chats
          are kept.
        </SettingsNote>
      </SettingsGroup>
      {enabled && <ModelSettings />}
    </>
  );
}

function ModelSettings() {
  const model = useAssistantModel();

  return (
    <SettingsGroup title="Claude">
      <SettingsRow label="Model">
        <Select
          value={model}
          onValueChange={setAssistantModel}
        >
          <SelectTrigger size="sm" className={selectTrigger} aria-label="Model">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ASSISTANT_MODELS.map(({ id, name }) => (
              <SelectItem key={id} className={selectItem} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsNote>
        Applies from your next message, in every chat. Which models you can use depends on your Claude account.
      </SettingsNote>
    </SettingsGroup>
  );
}

function AppearanceSettings({ onChange }: { onChange: (settings: Partial<EditorSettings>) => void }) {
  const [settings, setSettings] = useState<EditorSettings>(() => codemirrorSettings.get());
  const [appTheme, setTheme] = useState(getAppTheme);

  const update = (change: Partial<EditorSettings>) => {
    setSettings((prev) => ({ ...prev, ...change }));
    onChange(change);
  };

  // A theme brings its own editor colours and code font. The editor's theme
  // can still be changed below afterwards.
  const chooseTheme = (theme: AppTheme) => {
    setAppTheme(theme);
    setTheme(theme);
    update(editorSettingsFor(theme));
  };

  return (
    <>
      <SettingsGroup title="Theme">
        <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Theme">
          {APP_THEMES.map((theme) => (
            <button
              key={theme.id}
              role="radio"
              aria-checked={theme.id === appTheme.id}
              className="flex items-center gap-3 rounded-md border p-2 text-left hover:border-muted-foreground aria-checked:border-primary aria-checked:bg-highlight-surface"
              onClick={() => chooseTheme(theme)}
            >
              {/* The theme in miniature: its bar, its page, a line of code and its accent */}
              <span
                className="flex h-11 w-16 shrink-0 flex-col overflow-hidden rounded-sm border"
                style={{ background: theme.editor.background }}
                aria-hidden="true"
              >
                <span className="flex h-3 items-center justify-center" style={{ background: theme.bar }}>
                  <span className="h-1.5 w-3 rounded-[1px]" style={{ background: theme.accent }} />
                </span>
                <span className="mt-2 ml-1.5 h-[3px] w-8 rounded-full" style={{ background: theme.editor.name }} />
                <span className="mt-1 ml-1.5 h-[3px] w-5 rounded-full" style={{ background: theme.editor.string }} />
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold text-foreground">{theme.name}</span>
                <span className="block text-xs text-muted-foreground">{theme.note}</span>
              </span>
            </button>
          ))}
        </div>
      </SettingsGroup>
      <SettingsGroup title="Editor">
        <SettingsRow label="Colours">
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
        <SettingsRow label="Explain code on hover">
          <Switch
            checked={settings.isTooltipEnabled}
            onCheckedChange={(isTooltipEnabled) => update({ isTooltipEnabled })}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}

function PrivacySettings({ log }: { log: Log }) {
  const share = useShareUsage();
  const open = () => openUrl(PRIVACY_URL).catch((err) => log(`Could not open the page: ${err}`, "error"));

  return (
    <SettingsGroup title="Usage data">
      <SettingsRow label="Share anonymous usage data">
        <Switch checked={share === true} onCheckedChange={setShareUsage} />
      </SettingsRow>
      <SettingsNote className="mb-2.5">
        Sends which features you use, with the app's version, system and theme. Your code, file names, folders and chats
        are never sent.
      </SettingsNote>
      <Button onClick={open}>See What Is Sent</Button>
    </SettingsGroup>
  );
}

function UpdateSettings({ onInstall }: { onInstall: () => void }) {
  const update = useUpdateState();
  const [version, setVersion] = useState("");

  useEffect(() => {
    if (isTauri) getVersion().then(setVersion);
  }, []);

  if (!isTauri) return <SettingsNote className="mt-0">Updates need the desktop app.</SettingsNote>;

  const found = update.status === "available" || update.status === "ready";
  return (
    <SettingsGroup title={`Cinnamon Roll ${version}`}>
      <div aria-live="polite">
        {update.status === "idle" && <SettingsText>The app looks for a new version each time it starts.</SettingsText>}
        {update.status === "checking" && <SettingsText>Checking for updates...</SettingsText>}
        {update.status === "current" && <SettingsText>This is the latest version.</SettingsText>}
        {update.status === "downloading" && (
          <SettingsText>
            Downloading version {update.version}
            {update.percent !== null && `, ${update.percent}%`}
          </SettingsText>
        )}
        {update.status === "installing" && <SettingsText>Installing version {update.version}...</SettingsText>}
        {found && (
          <SettingsText>Version {update.version} is available. Installing it closes the app and opens it again.</SettingsText>
        )}
        {update.status === "error" && <SettingsText>{update.message}</SettingsText>}
      </div>
      {found ? (
        <Button onClick={onInstall}>Install and Restart</Button>
      ) : (
        <Button
          disabled={update.status === "checking" || update.status === "downloading" || update.status === "installing"}
          onClick={() => checkForUpdate()}
        >
          Check for Updates
        </Button>
      )}
    </SettingsGroup>
  );
}

function SupportSettings({ log }: { log: Log }) {
  const open = () => openUrl(SUPPORT_URL).catch((err) => log(`Could not open the page: ${err}`, "error"));

  return (
    <SettingsGroup title="Support Cinnamon Roll">
      <SettingsText>
        Cinnamon Roll is free, and there is no paid version. If you use it a lot, there are a few ways to help it along.
      </SettingsText>
      <Button onClick={open}>See How to Help</Button>
      <SettingsNote>Opens the project's page in your browser.</SettingsNote>
    </SettingsGroup>
  );
}

// Everything that is set up once and then left alone: playback, audio output, the
// sample library, MIDI and OSC, the assistant, how the app and its editor look, usage data, updates, and how to help
export function SettingsDialog({ open, onClose, onEditorSettingsChange, onInstallUpdate, log }: SettingsDialogProps) {
  const [section, setSection] = useState<Section>("Playback");

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="grid h-[min(520px,calc(100vh-80px))] w-[min(760px,calc(100vw-80px))] max-w-none grid-cols-[176px_minmax(0,1fr)] gap-0 overflow-hidden bg-card p-0 shadow-[0_24px_80px] shadow-shade sm:max-w-none"
      >
        <nav className="flex flex-col gap-0.5 border-r border-hairline bg-panel px-2 py-4">
          <DialogTitle className="px-2.5 pb-3 text-[15px] leading-normal font-bold">Settings</DialogTitle>
          {SHOWN_SECTIONS.map((name) => (
            <button
              key={name}
              className={cn(
                "rounded-md px-2.5 py-[7px] text-left text-[13px]",
                name === section
                  ? "bg-highlight-surface text-highlight"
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
            {section === "Playback" && <PlaybackSettings />}
            {section === "Audio" && <AudioSettings log={log} />}
            {section === "Samples" && <SamplesPanel log={log} />}
            {section === "PDF Import" && <PdfReaderPanel log={log} />}
            {section === "MIDI and OSC" && <ConnectionSettings log={log} />}
            {section === "Assistant" && <AssistantSettings />}
            {section === "Appearance" && <AppearanceSettings onChange={onEditorSettingsChange} />}
            {section === "Privacy" && <PrivacySettings log={log} />}
            {section === "Updates" && <UpdateSettings onInstall={onInstallUpdate} />}
            {section === "Support" && <SupportSettings log={log} />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
