/** The sounds of Try it, made on the spot by Web Audio: no file to download, and silence until the user asks. */

export type Sound = 'slide' | 'thud' | 'knock' | 'crack';

/** A slider sends many small moves: they make one sound. */
const REPEAT_S = 0.18;
const NOISE_S = 0.4;

export type Foley = {
  /** Call it from a click: a browser only lets a page make sound after one. Returns whether sound is now active. */
  setOn: (on: boolean) => boolean;
  play: (sound: Sound, delayS?: number) => void;
  close: () => void;
};

export function createFoley(makeContext: () => AudioContext = () => new AudioContext()): Foley {
  let context: AudioContext | null = null;
  let noise: AudioBuffer | null = null;
  let isOn = false;
  const last = new Map<Sound, number>();

  /** Loud at once, then silent after `lengthS`. */
  const envelope = (audio: AudioContext, volume: number, at: number, lengthS: number) => {
    const gain = audio.createGain();
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + lengthS);
    gain.connect(audio.destination);
    return gain;
  };
  const rustle = (audio: AudioContext, at: number, type: BiquadFilterType, hertz: number, volume: number, lengthS: number) => {
    const source = audio.createBufferSource();
    source.buffer = noise;
    const filter = audio.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hertz;
    source.connect(filter);
    filter.connect(envelope(audio, volume, at, lengthS));
    source.start(at);
    source.stop(at + lengthS);
  };
  const boom = (audio: AudioContext, at: number, from: number, to: number, volume: number, lengthS: number) => {
    const tone = audio.createOscillator();
    tone.frequency.setValueAtTime(from, at);
    tone.frequency.exponentialRampToValueAtTime(to, at + lengthS);
    tone.connect(envelope(audio, volume, at, lengthS));
    tone.start(at);
    tone.stop(at + lengthS);
  };

  return {
    setOn(on) {
      isOn = on;
      if (!isOn) return false;
      if (!context) {
        try {
          context = makeContext();
        } catch {
          // No Web Audio here: the rest of the app works without it.
          isOn = false;
          return false;
        }
        noise = context.createBuffer(1, Math.ceil(context.sampleRate * NOISE_S), context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      Promise.resolve(context.resume()).catch(() => {
        isOn = false;
      });
      return true;
    },
    play(sound, delayS = 0) {
      if (!isOn || !context) return;
      const now = context.currentTime;
      if (now - (last.get(sound) ?? -Infinity) < REPEAT_S) return;
      last.set(sound, now);
      const at = now + delayS;
      if (sound === 'slide') {
        rustle(context, at, 'bandpass', 950, 0.09, 0.32);
        boom(context, at + 0.3, 210, 130, 0.1, 0.06);
      } else if (sound === 'thud') {
        boom(context, at, 96, 42, 0.4, 0.22);
        rustle(context, at, 'lowpass', 420, 0.16, 0.08);
      } else if (sound === 'crack') {
        // The board tears in three snaps, then what hung on it lands.
        [0, 0.05, 0.13].forEach((after, i) => rustle(context!, at + after, 'highpass', 1700 - 300 * i, 0.3, 0.05));
        rustle(context, at + 0.15, 'bandpass', 700, 0.22, 0.25);
        boom(context, at + 0.62, 88, 34, 0.5, 0.35);
      } else {
        boom(context, at, 170, 80, 0.22, 0.1);
        rustle(context, at, 'lowpass', 900, 0.1, 0.05);
      }
    },
    close() {
      isOn = false;
      void context?.close();
      context = null;
    },
  };
}
