const { invoke } = window.__TAURI__.core;
const { open, save } = window.__TAURI__.plugin.dialog;
const { readTextFile, writeTextFile } = window.__TAURI__.plugin.fs;

class StrudelDesktop {
  constructor() {
    this.currentFile = null;
    this.isPlaying = false;
    this.strudel = null;
    this.initializeElements();
    this.setupEventListeners();
    this.initializeStrudel();
  }

  initializeElements() {
    this.openBtn = document.getElementById("openBtn");
    this.saveBtn = document.getElementById("saveBtn");
    this.saveAsBtn = document.getElementById("saveAsBtn");
    this.playBtn = document.getElementById("playBtn");
    this.stopBtn = document.getElementById("stopBtn");
    this.codeEditor = document.getElementById("codeEditor");
    this.statusBar = document.getElementById("statusBar");
  }

  setupEventListeners() {
    this.openBtn.addEventListener("click", () => this.openFile());
    this.saveBtn.addEventListener("click", () => this.saveFile());
    this.saveAsBtn.addEventListener("click", () => this.saveFileAs());
    this.playBtn.addEventListener("click", () => this.playPattern());
    this.stopBtn.addEventListener("click", () => this.stopPattern());
  }

  async initializeStrudel() {
    try {
      // Initialize Strudel.js - you'll need to import the library
      // This depends on how you're including Strudel.js
      this.updateStatus("Strudel.js initialized");
    } catch (error) {
      this.updateStatus("Error initializing Strudel.js: " + error.message);
    }
  }

  async openFile() {
    try {
      const selected = await open({
        multiple: false,
        filters: [
          {
            name: "Strudel Files",
            extensions: ["strudel", "js", "txt"],
          },
        ],
      });

      if (selected) {
        const contents = await readTextFile(selected);
        this.codeEditor.value = contents;
        this.currentFile = selected;
        this.updateStatus(`Opened: ${selected}`);
      }
    } catch (error) {
      this.updateStatus("Error opening file: " + error.message);
    }
  }

  async saveFile() {
    try {
      if (!this.currentFile) {
        return this.saveFileAs();
      }

      await writeTextFile(this.currentFile, this.codeEditor.value);
      this.updateStatus(`Saved: ${this.currentFile}`);
    } catch (error) {
      this.updateStatus("Error saving file: " + error.message);
    }
  }

  async saveFileAs() {
    try {
      const selected = await save({
        filters: [
          {
            name: "Strudel Files",
            extensions: ["strudel", "js"],
          },
        ],
      });

      if (selected) {
        await writeTextFile(selected, this.codeEditor.value);
        this.currentFile = selected;
        this.updateStatus(`Saved as: ${selected}`);
      }
    } catch (error) {
      this.updateStatus("Error saving file: " + error.message);
    }
  }

  async playPattern() {
    try {
      const code = this.codeEditor.value;

      // Here you would integrate with Strudel.js
      // Example (depends on your Strudel.js setup):
      // await this.strudel.evaluate(code);

      this.isPlaying = true;
      this.playBtn.disabled = true;
      this.stopBtn.disabled = false;
      this.updateStatus("Playing pattern...");
    } catch (error) {
      this.updateStatus("Error playing pattern: " + error.message);
    }
  }

  stopPattern() {
    try {
      // Stop Strudel.js playback
      // this.strudel.stop();

      this.isPlaying = false;
      this.playBtn.disabled = false;
      this.stopBtn.disabled = true;
      this.updateStatus("Stopped");
    } catch (error) {
      this.updateStatus("Error stopping pattern: " + error.message);
    }
  }

  updateStatus(message) {
    this.statusBar.textContent = message;
    console.log(message);
  }
}

// Initialize the app when DOM is loaded
document.addEventListener("DOMContentLoaded", () => {
  new StrudelDesktop();
});
