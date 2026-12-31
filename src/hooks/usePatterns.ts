import { useState, useCallback, useEffect } from "react";
import { readTextFile, writeTextFile, readDir, BaseDirectory } from "@tauri-apps/plugin-fs";
import { save, open } from "@tauri-apps/plugin-dialog";

const PATTERNS_DIR = "patterns";

export function usePatterns() {
  const [files, setFiles] = useState<string[]>([]);
  const [currentFile, setCurrentFile] = useState<string | null>(null);

  const loadPatternList = useCallback(async () => {
    try {
      const entries = await readDir(PATTERNS_DIR, {
        baseDir: BaseDirectory.Resource,
      });
      const patternFiles = entries
        .filter((e: any) => e.name?.endsWith(".strudel"))
        .map((e: any) => e.name as string)
        .sort();
      setFiles(patternFiles);
    } catch {
      // Patterns directory may not exist on first run — try app data
      try {
        const entries = await readDir(PATTERNS_DIR, {
          baseDir: BaseDirectory.AppData,
        });
        const patternFiles = entries
          .filter((e: any) => e.name?.endsWith(".strudel"))
          .map((e: any) => e.name as string)
          .sort();
        setFiles(patternFiles);
      } catch {
        setFiles([]);
      }
    }
  }, []);

  useEffect(() => {
    loadPatternList();
  }, [loadPatternList]);

  const openFile = useCallback(
    async (path?: string): Promise<string | null> => {
      try {
        let filePath = path;

        if (!filePath) {
          const selected = await open({
            multiple: false,
            filters: [
              {
                name: "Strudel Patterns",
                extensions: ["strudel", "js", "txt"],
              },
            ],
          });
          if (!selected) return null;
          filePath = selected as string;
        }

        // Try reading from resource dir first (bundled patterns)
        let content: string;
        try {
          content = await readTextFile(`${PATTERNS_DIR}/${filePath}`, {
            baseDir: BaseDirectory.Resource,
          });
        } catch {
          // Try absolute path or app data
          try {
            content = await readTextFile(`${PATTERNS_DIR}/${filePath}`, {
              baseDir: BaseDirectory.AppData,
            });
          } catch {
            content = await readTextFile(filePath);
          }
        }

        setCurrentFile(filePath);
        return content;
      } catch (err: any) {
        console.error("Failed to open file:", err);
        return null;
      }
    },
    []
  );

  const saveFile = useCallback(
    async (code: string) => {
      if (!currentFile) {
        return saveAs(code);
      }

      try {
        await writeTextFile(`${PATTERNS_DIR}/${currentFile}`, code, {
          baseDir: BaseDirectory.AppData,
        });
      } catch {
        // Try direct path
        await writeTextFile(currentFile, code);
      }
    },
    [currentFile]
  );

  const saveAs = useCallback(async (code: string) => {
    try {
      const selected = await save({
        filters: [
          {
            name: "Strudel Patterns",
            extensions: ["strudel"],
          },
        ],
      });

      if (selected) {
        await writeTextFile(selected, code);
        setCurrentFile(selected);
        return selected;
      }
    } catch (err: any) {
      console.error("Failed to save file:", err);
    }
    return null;
  }, []);

  const newFile = useCallback(() => {
    setCurrentFile(null);
  }, []);

  return {
    files,
    currentFile,
    openFile,
    saveFile,
    saveAs,
    newFile,
    loadPatternList,
  };
}
