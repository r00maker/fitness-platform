import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import { applyTheme, storedTheme } from "./lib/theme";

// The right colours from the first paint (the account's choice follows once signed in).
applyTheme(storedTheme());

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
