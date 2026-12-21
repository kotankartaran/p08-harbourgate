/**
 * Shared "Seize the ship" sound. Put the clip at web/public/sfx/seize-the-ship.mp3 (or .m4a).
 * Sound is on unless the visitor turns it off; browsers still only allow it after a click.
 */
const SRC = ["/sfx/seize-the-ship.mp3", "/sfx/seize-the-ship.m4a"];
const KEY = "hg-sound";
let audio: HTMLAudioElement | null = null;

export function soundEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSoundEnabled(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event(KEY));
}

/** Subscribe to changes made by any sound toggle on the page. */
export function onSoundChange(cb: () => void) {
  window.addEventListener(KEY, cb);
  return () => window.removeEventListener(KEY, cb);
}

export function playSeize() {
  if (typeof window === "undefined" || !soundEnabled()) return;
  if (!audio) {
    const a = new Audio(SRC[0]);
    a.volume = 0.85;
    a.addEventListener("error", () => {
      if (!a.src.endsWith(".m4a")) {
        a.src = SRC[1];
        a.play().catch(() => {});
      }
    });
    audio = a;
  }
  audio.currentTime = 0;
  audio.play().catch(() => {
    /* missing file or blocked until the first click */
  });
}
