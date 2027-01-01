import { Capacitor } from "@capacitor/core";
import { SplashScreen } from "@capacitor/splash-screen";
import { androidRuntime } from "./platform";
import "./android.css";
if (
  Capacitor.isNativePlatform() &&
  Capacitor.getPlatform() === "android" &&
  !window.runtime
) {
  Object.defineProperty(window, "runtime", { value: androidRuntime() });
  document.documentElement.classList.add("android");
  void import("./main").finally(() => SplashScreen.hide());
}
