import { render } from "preact";
import { EnvErrorScreen } from "./app/components/EnvErrorScreen";
import { validateEnvironment } from "./env";
import "./styles/shopper.css";

const root = document.getElementById("root");
if (root) {
  const envError = validateEnvironment();
  if (envError) {
    render(<EnvErrorScreen message={envError} surfaceName="NutriScore Settings" />, root);
  } else {
    // D-43: Legacy Options page retired into unified ShopperShell Care Plan & Privacy tabs
    const targetUrl =
      typeof chrome !== "undefined" && chrome.runtime?.getURL
        ? chrome.runtime.getURL("dashboard.html#/care")
        : "dashboard.html#/care";
    window.location.replace(targetUrl);
  }
}
