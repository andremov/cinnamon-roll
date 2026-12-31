import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { controlReply, isTauri } from "../native";

type Args = Record<string, unknown>;
type Handler = (args: Args) => object | Promise<object>;

interface ControlRequest {
  id: number;
  command: string;
  args: Args;
}

// Answers requests from the `strudel` command-line tool. The Rust side
// forwards each one as an event and waits for `control_reply`; a handler that
// throws becomes an error on the command line.
export function useControl(handlers: Record<string, Handler>) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!isTauri) return;
    const unlisten = listen<ControlRequest>("control-request", async ({ payload }) => {
      let result: object;
      try {
        const handler = handlersRef.current[payload.command];
        if (!handler) throw new Error(`Unknown command: ${payload.command}`);
        result = await handler(payload.args ?? {});
      } catch (err) {
        result = { error: err instanceof Error ? err.message : String(err) };
      }
      controlReply(payload.id, result);
    });
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);
}
