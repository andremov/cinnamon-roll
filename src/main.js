const { invoke } = window.__TAURI__.core;
// const { open, save } = window.__TAURI__.plugin.dialog;
// const { readTextFile, writeTextFile } = window.__TAURI__.plugin.fs;

class StrudelDesktop {
  constructor() {
    this.currentFile = null;
    this.isPlaying = false;
    this.strudelEditor = null;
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
    this.statusBar = document.getElementById("statusBar");
    this.strudelEditor = document.getElementById("strudelEditor");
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
      await this.waitForStrudelReady();
      this.updateStatus(
        "Strudel REPL initialized successfully - ready to play patterns!"
      );
    } catch (error) {
      this.updateStatus("Error initializing Strudel: " + error.message);
      console.error("Strudel initialization error:", error);
    }
  }

  async waitForStrudelReady() {
    return new Promise((resolve, reject) => {
      const checkReady = () => {
        if (this.strudelEditor && this.strudelEditor.shadowRoot) {
          resolve();
        } else {
          setTimeout(checkReady, 100);
        }
      };
      checkReady();

      // Timeout after 10 seconds
      setTimeout(
        () =>
          reject(new Error("Strudel editor did not load within 10 seconds")),
        10000
      );
    });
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
        this.setStrudelCode(contents);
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

      const code = this.getStrudelCode();
      await writeTextFile(this.currentFile, code);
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
        const code = this.getStrudelCode();
        await writeTextFile(selected, code);
        this.currentFile = selected;
        this.updateStatus(`Saved as: ${selected}`);
      }
    } catch (error) {
      this.updateStatus("Error saving file: " + error.message);
    }
  }

  async playPattern() {
    try {
      // The Strudel editor handles playing internally
      // We'll use the editor's play functionality
      const editorElement = this.strudelEditor;
      if (editorElement && editorElement.shadowRoot) {
        const playButton = editorElement.shadowRoot.querySelector(
          '[title="evaluate & play"]'
        );
        if (playButton) {
          playButton.click();
          this.isPlaying = true;
          this.playBtn.disabled = true;
          this.stopBtn.disabled = false;
          this.updateStatus("Playing pattern...");
        } else {
          throw new Error("Could not find play button in Strudel editor");
        }
      } else {
        throw new Error("Strudel editor not ready");
      }
    } catch (error) {
      this.updateStatus("Error playing pattern: " + error.message);
      console.error("Play error:", error);
    }
  }

  stopPattern() {
    try {
      // Use the Strudel editor's stop functionality
      const editorElement = this.strudelEditor;
      if (editorElement && editorElement.shadowRoot) {
        const stopButton =
          editorElement.shadowRoot.querySelector('[title="stop"]');
        if (stopButton) {
          stopButton.click();
          this.isPlaying = false;
          this.playBtn.disabled = false;
          this.stopBtn.disabled = true;
          this.updateStatus("Stopped");
        } else {
          throw new Error("Could not find stop button in Strudel editor");
        }
      } else {
        throw new Error("Strudel editor not ready");
      }
    } catch (error) {
      this.updateStatus("Error stopping pattern: " + error.message);
    }
  }

  getStrudelCode() {
    try {
      // Get the code from the Strudel editor
      const editorElement = this.strudelEditor;
      if (editorElement && editorElement.shadowRoot) {
        const codeElement =
          editorElement.shadowRoot.querySelector(".cm-editor");
        if (codeElement) {
          const cmView = codeElement.CodeMirror || codeElement.cmView;
          if (cmView) {
            return cmView.state.doc.toString();
          }
        }
      }
      throw new Error("Could not get code from Strudel editor");
    } catch (error) {
      console.error("Error getting Strudel code:", error);
      return "";
    }
  }

  setStrudelCode(code) {
    try {
      // Set the code in the Strudel editor
      const editorElement = this.strudelEditor;
      if (editorElement && editorElement.shadowRoot) {
        const codeElement =
          editorElement.shadowRoot.querySelector(".cm-editor");
        if (codeElement) {
          const cmView = codeElement.CodeMirror || codeElement.cmView;
          if (cmView) {
            cmView.dispatch({
              changes: {
                from: 0,
                to: cmView.state.doc.length,
                insert: code,
              },
            });
            return;
          }
        }
      }
      throw new Error("Could not set code in Strudel editor");
    } catch (error) {
      console.error("Error setting Strudel code:", error);
      this.updateStatus("Error setting code: " + error.message);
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
