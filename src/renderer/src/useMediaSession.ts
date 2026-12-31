import { useEffect, useLayoutEffect, useRef } from "react";
import type { Track } from "../../main/audio";

type Controls = {
  play: () => void;
  pause: () => void;
  nexttrack: () => void;
  previoustrack: () => void;
};

export function useMediaSession(
  track: Track | undefined,
  playing: boolean,
  controls: Controls,
) {
  const latest = useRef(controls);
  useLayoutEffect(() => {
    latest.current = controls;
  });
  const hasTrack = !!track;
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !hasTrack) return;
    const actions: (keyof Controls)[] = [
      "play",
      "pause",
      "nexttrack",
      "previoustrack",
    ];
    const registered = actions.filter((action) => {
      try {
        session.setActionHandler(action, () => latest.current[action]());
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
    if (navigator.mediaSession && track)
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.channel,
        album: "Hiro Music",
      });
  }, [track]);
  useEffect(() => {
    if (navigator.mediaSession)
      navigator.mediaSession.playbackState = track
        ? playing
          ? "playing"
          : "paused"
        : "none";
  }, [track, playing]);
}
