import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { TooltipProvider } from "@/components/ui/tooltip";
import { initAssistantEnabled } from "@/lib/assistantEnabled";
import { initAppTheme } from "./theme";
import "./styles/app.css";

initAppTheme();
initAssistantEnabled();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <TooltipProvider>
      <App />
    </TooltipProvider>
  </React.StrictMode>
);
