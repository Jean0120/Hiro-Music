import { useEffect, useLayoutEffect, useRef } from "react";
import logo from "../../assets/hiro-logo-simple.jpeg";
import type { Track } from "../../main/audio";

type Controls = {
  seekto: (seconds: number) => void;
  play: () => void;
  pause: () => void;
  nexttrack: () => void;
  previoustrack: () => void;
};

export function useMediaSession(
  track: Track | undefined,
  playing: boolean,
  controls: Controls,
  enabled = true,
) {
  const latest = useRef(controls);
  useLayoutEffect(() => {
    latest.current = controls;
  });
  const hasTrack = enabled && !!track;
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !hasTrack) return;
    const actions: (keyof Controls)[] = [
      "seekto",
      "play",
      "pause",
      "nexttrack",
      "previoustrack",
    ];
    const registered = actions.filter((action) => {
      try {
        session.setActionHandler(action, (details) => {
          if (action === "seekto") {
            if (details.seekTime !== undefined)
              latest.current.seekto(details.seekTime);
          } else latest.current[action]();
        });
        return true;
      } catch {
        return false;
      }
    });
    return () => {
      for (const action of registered) session.setActionHandler(action, null);
      session.metadata = null;
      session.playbackState = "none";
    };
  }, [hasTrack]);
  useEffect(() => {
    if (enabled && navigator.mediaSession && track)
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.channel,
        album: "Hiro Music",
        artwork: [
          {
            src:
              "artwork" in track && typeof track.artwork === "string"
                ? track.artwork
                : new URL(logo, location.href).href,
          },
        ],
      });
  }, [enabled, track]);
  useEffect(() => {
    if (enabled && navigator.mediaSession)
      navigator.mediaSession.playbackState = track
        ? playing
          ? "playing"
          : "paused"
        : "none";
  }, [enabled, track, playing]);
}
