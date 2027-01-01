import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "com.hiromusic.app",
  appName: "Hiro Music",
  webDir: "dist/android",
  plugins: {
    CapacitorHttp: { enabled: true },
    SplashScreen: {
      backgroundColor: "#0B0A10",
      launchAutoHide: false,
      showSpinner: false,
      androidSplashResourceName: "splash",
      androidScaleType: "CENTER_INSIDE",
    },
  },
};
export default config;
