/**
 * Synthesized retro AIM chimes using Web Audio API.
 * Note: Door-open / door-slam login/logout sounds are intentionally omitted
 * because ClosedAIM hides all online/offline presence.
 */

let audioCtx = null;

function getCtx() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq, startOffset, duration, type = 'triangle', gainPeak = 0.08) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playImSendSound(enabled = true) {
  if (!enabled) return;
  playTone(587.33, 0, 0.09, 'triangle', 0.07); // D5
  playTone(880.0, 0.07, 0.12, 'triangle', 0.06); // A5
}

export function playImReceiveSound(enabled = true) {
  if (!enabled) return;
  playTone(783.99, 0, 0.1, 'sine', 0.09); // G5
  playTone(1046.5, 0.08, 0.12, 'sine', 0.08); // C6
  playTone(1318.5, 0.16, 0.18, 'triangle', 0.07); // E6
}

export function playSyncSuccessSound(enabled = true) {
  if (!enabled) return;
  playTone(523.25, 0, 0.08, 'sine', 0.05);
  playTone(659.25, 0.08, 0.12, 'sine', 0.05);
}
