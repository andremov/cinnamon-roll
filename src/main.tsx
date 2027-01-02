import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { TooltipProvider } from "@/components/ui/tooltip";
import { initAssistantEnabled } from "@/lib/assistantEnabled";
import { reportUsage } from "@/lib/usage";
import { initAppTheme } from "./theme";
import "./styles/app.css";

initAppTheme();
initAssistantEnabled();
void reportUsage("app_opened");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <TooltipProvider>
      <App />
    </TooltipProvider>
  </React.StrictMode>
);
