"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/* Entry splash: the approved Clarity Loop logo-reveal film (8s) plays on
   app load. Playback follows the proven pattern from Paul's other
   projects (EstateAtlas / OmniPlay):
   - the hard timeout is armed BEFORE any play attempt, and it is longer
     than the film plus its hold (11s for an 8s film), so a stuck start
     can never hold the app hostage;
   - the play cascade tries unmuted first, then muted; if both are
     refused, the splash lands on the finished lockup as a still picture
     (the poster frame) with its own tap exit, never a blank overlay;
   - the first tap on a film that is paused or muted starts it with
     sound instead of killing it; a tap skips only once the film is
     actually playing with sound;
   - the "seen" flag is written ONLY after the film ends on its own (a
     full successful showing). Skips, timeouts and failures never set it,
     so a failed first attempt never suppresses a later showing;
   - the film is a real file served from /splash, decoded by the browser
     at build time. Nothing is decoded from a text payload at runtime;
   - the film fills the viewport (cover fit on a dynamic-viewport-sized
     overlay). The film is chosen by orientation alone and re-chosen
     live on rotation. On extreme aspects where cover would crop the
     lockup's edges (very tall phones, ultrawide screens), the film is
     contained whole over a blurred fill of its own poster frame, so
     the medallion and the ETL credit are never cut. */

const SEEN_KEY = "clarity-loop-splash-seen-v1";
const HARD_TIMEOUT_MS = 11_000;
const FADE_MS = 450;

type Phase = "showing" | "leaving" | "hidden";

function SoundChipIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M11 5 6.5 9H3v6h3.5L11 19V5Z" />
      <path d="M15.5 9.2a4 4 0 0 1 0 5.6" />
      <path d="M18 6.8a7.4 7.4 0 0 1 0 10.4" />
    </svg>
  );
}

export function Splash() {
  const [phase, setPhase] = useState<Phase>("showing");
  const [landscape, setLandscape] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [armed, setArmed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const timerRef = useRef<number | null>(null);
  const dismissedRef = useRef(false);
  const startedRef = useRef(false);
  const completedRef = useRef(false);
  const prevOverflowRef = useRef<string | null>(null);

  const restoreScroll = useCallback(() => {
    if (prevOverflowRef.current !== null) {
      document.body.style.overflow = prevOverflowRef.current;
      prevOverflowRef.current = null;
    }
  }, []);

  const dismiss = useCallback((completed: boolean) => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    if (completed && !completedRef.current) {
      completedRef.current = true;
      try { localStorage.setItem(SEEN_KEY, new Date().toISOString()); } catch { /* storage unavailable: the film simply plays again next load */ }
    }
    restoreScroll();
    setPhase((current) => (current === "showing" ? "leaving" : current));
  }, [restoreScroll]);

  const armTimer = useCallback(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => dismiss(false), HARD_TIMEOUT_MS);
  }, [dismiss]);

  useEffect(() => {
    /* Deferred a tick, the same pattern BookStudio uses for its storage
       load, so the first paint matches the server render. */
    const start = window.setTimeout(() => {
      let seen = false;
      try { seen = Boolean(localStorage.getItem(SEEN_KEY)); } catch { seen = false; }
      if (seen) {
        dismissedRef.current = true;
        setPhase("hidden");
        return;
      }
      const query = window.matchMedia("(orientation: landscape)");
      setLandscape(query.matches);
      /* Timeout first, before any play attempt. */
      armTimer();
      setArmed(true);
      prevOverflowRef.current = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }, 0);
    return () => {
      window.clearTimeout(start);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      restoreScroll();
    };
  }, [armTimer, restoreScroll]);

  /* Play cascade once the video element for the chosen film exists:
     unmuted, then muted, then the still lockup. */
  useEffect(() => {
    if (phase === "hidden" || !armed) return;
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    const attempt = video.play();
    if (attempt) {
      attempt.catch(() => {
        video.muted = true;
        video.play().catch(() => setVideoFailed(true));
      });
    }
  }, [landscape, phase, armed]);

  /* Orientation is live: rotating the device mid-showing swaps to the
     film made for the new orientation (the play cascade replays it from
     the top) and re-arms the timeout so the swapped film gets a full
     window. No reload, no stuck portrait film on a landscape screen. */
  useEffect(() => {
    if (!armed || phase !== "showing") return;
    const query = window.matchMedia("(orientation: landscape)");
    const onChange = (event: MediaQueryListEvent) => {
      setLandscape(event.matches);
      armTimer();
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [armed, phase, armTimer]);

  useEffect(() => {
    if (phase !== "leaving") return;
    const timer = window.setTimeout(() => setPhase("hidden"), FADE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const handleTap = () => {
    if (phase !== "showing") return;
    if (videoFailed) { dismiss(false); return; }
    const video = videoRef.current;
    if (!video) { dismiss(false); return; }
    const playingWithSound = startedRef.current && !video.paused && !video.muted;
    if (playingWithSound) { dismiss(false); return; }
    /* First tap on a paused or muted film: start it with sound, from the
       top, and give it a full timeout window. This tap never skips. */
    video.muted = false;
    video.volume = 1;
    const attempt = video.play();
    const confirm = () => {
      setSoundOn(true);
      setVideoFailed(false);
      try { video.currentTime = 0; } catch { /* a seek can fail on a cold element; the sound still plays */ }
      armTimer();
    };
    if (attempt) attempt.then(confirm).catch(() => { /* stay armed: the chip remains and the next tap retries */ });
    else confirm();
  };

  if (phase === "hidden") return null;

  const film = landscape ? "/splash/clarity-loop-splash-landscape.mp4" : "/splash/clarity-loop-splash.mp4";
  const poster = landscape ? "/splash/clarity-loop-splash-poster-landscape.jpg" : "/splash/clarity-loop-splash-poster.jpg";

  return (
    <div className={`splash-overlay${phase === "leaving" ? " splash-leaving" : ""}`} role="button"
      aria-label={videoFailed ? "Enter Clarity Loop" : soundOn ? "Skip intro" : "Play intro with sound"}
      onClick={handleTap}>
      {/* Ambient fill, visible only at extreme aspects (see globals.css):
          the film's own poster, blurred and cover-fit, behind a fully
          contained film, so extremes fill the screen with the film's own
          colours instead of bars or a cropped lockup. */}
      <div className="splash-fill" aria-hidden="true" style={{ backgroundImage: `url(${poster})` }} />
      {videoFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="splash-video" src={poster} alt="Clarity Loop AI Book Studio" />
      ) : (
        <video key={film} ref={videoRef} className="splash-video" src={film} poster={poster}
          autoPlay playsInline preload="auto"
          onPlaying={() => { startedRef.current = true; if (videoRef.current && !videoRef.current.muted) setSoundOn(true); }}
          onEnded={() => dismiss(true)}
          onError={() => setVideoFailed(true)} />
      )}
      {!soundOn && !videoFailed && phase === "showing" && (
        <span className="splash-sound-chip" aria-hidden="true"><SoundChipIcon /> Tap for sound</span>
      )}
      {videoFailed && phase === "showing" && (
        <span className="splash-sound-chip" aria-hidden="true">Tap to enter</span>
      )}
    </div>
  );
}
