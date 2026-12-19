// Mouth timing for a line she says. Two sources:
//  - text only (a bubble with no voice): about seven characters a second, capped at 8 s;
//  - a voiced reply: the mouth starts when the audio starts and its length follows the audio,
//    with measured speech energy when the native player can provide it.

export const MOUTH_VOWELS = ['あ', 'い', 'う', 'え', 'お'];
export const PAUSE = /[\s、。，．,.!?！？…〜～ー・「」『』（）()♪☆★♥~\-]/;

/** Longest a voiced line may drive the mouth, as a guard against a bad duration. */
export const MAX_VOICE_SECONDS = 120;
/** A voiced reply whose audio fails this soon after the bubble falls back to text timing. */
export const VOICE_FALLBACK_WINDOW = 2.5;

const isLatinOnly = text => /[A-Za-z]/.test(text) && !/[぀-ヿ一-鿿]/.test(text);
const AUDIO_SAMPLE_TIMEOUT = 0.09;
const AUDIO_RELEASE = 0.08;

function useEnergy(talk, metered) {
  if (!metered) return talk;
  const syllables = talk.chars.filter(char => !PAUSE.test(char));
  return { ...talk, meter: {
    syllables, at: talk.start, from: 0, target: 0, level: 0, beatAt: -Infinity, beat: -1, vowel: null
  } };
}

/** Text-only timing, used for bubbles that are never read aloud. */
export function textTalk(text, start) {
  const chars = [...String(text ?? '')];
  if (!chars.length || !Number.isFinite(start)) return null;
  const rate = isLatinOnly(text) ? 14 : 7.5;
  return { chars, rate, start, end: start + Math.min(8, chars.length / rate), voiced: false };
}

/** Timing for audio that has just started playing and lasts `duration` seconds. */
export function voiceTalk(text, start, duration, metered = false) {
  const chars = [...String(text ?? '')];
  const seconds = Number(duration);
  if (!chars.length || !Number.isFinite(start) || !Number.isFinite(seconds) || seconds <= 0) return null;
  const length = Math.min(MAX_VOICE_SECONDS, seconds);
  return useEnergy({ chars, rate: chars.length / length, start, end: start + length, voiced: true }, metered);
}

/** The player starts and pauses this timing as streamed audio becomes audible. */
export function streamTalk(text, start, metered = false) {
  const chars = [...String(text ?? '')];
  if (!chars.length || !Number.isFinite(start)) return null;
  return useEnergy({ chars, rate: isLatinOnly(text) ? 14 : 7.5, start,
    end: start + MAX_VOICE_SECONDS, voiced: true, streaming: true }, metered);
}

function energyOpen(meter, elapsed) {
  const age = Math.max(0, elapsed - meter.at);
  const easing = meter.target > meter.from ? 0.018 : 0.04;
  const open = meter.target + (meter.from - meter.target) * Math.exp(-age / easing);
  return open * Math.max(0, 1 - (Math.max(0, age - AUDIO_SAMPLE_TIMEOUT) / AUDIO_RELEASE));
}

/** Update the envelope and advance the mouth shape on a detected speech onset. */
export function updateVoiceEnergy(talk, level, elapsed) {
  const meter = talk?.meter;
  if (!meter || !Number.isFinite(level) || !Number.isFinite(elapsed) || elapsed < meter.at || elapsed > talk.end) return false;
  const previous = elapsed - meter.at > AUDIO_SAMPLE_TIMEOUT ? 0 : meter.level;
  level = Math.min(1, Math.max(0, level));
  if (level >= 0.14 && elapsed - meter.beatAt >= 0.08 && (previous < 0.11 || level - previous >= 0.19)) {
    meter.beat += 1;
    meter.beatAt = elapsed;
    const char = meter.syllables[meter.beat % meter.syllables.length];
    const romanVowel = 'aiueo'.indexOf(char?.toLowerCase() ?? ' ');
    meter.vowel = romanVowel >= 0 ? MOUTH_VOWELS[romanVowel]
      : MOUTH_VOWELS.includes(char) ? char
      : MOUTH_VOWELS[((char?.codePointAt(0) ?? 0) + meter.beat) % MOUTH_VOWELS.length];
  }
  meter.from = energyOpen(meter, elapsed);
  meter.target = level > 0.09 ? Math.sqrt((level - 0.09) / 0.91) : 0;
  meter.level = level;
  meter.at = elapsed;
  return true;
}

/**
 * Mouth shape at `elapsed`: null when the line is over (the caller drops it), otherwise
 * { vowel, open } with open 0 while paused on punctuation.
 */
export function talkFrame(talk, elapsed) {
  if (!talk || !Number.isFinite(elapsed)) return null;
  if (elapsed < talk.start || elapsed > talk.end + 0.15) return null;
  if (elapsed > talk.end) return { vowel: null, open: 0 };
  if (talk.meter) {
    const open = energyOpen(talk.meter, elapsed);
    return talk.meter.vowel && open > 0.025 ? { vowel: talk.meter.vowel, open } : { vowel: null, open: 0 };
  }
  const position = Math.floor((elapsed - talk.start) * talk.rate);
  const index = talk.streaming ? position % talk.chars.length : Math.min(talk.chars.length - 1, position);
  const char = talk.chars[index] ?? '';
  if (!char || PAUSE.test(char)) return { vowel: null, open: 0 };
  const syllable = (elapsed - talk.start) * 7;
  const open = Math.sin((syllable % 1) * Math.PI);
  const vowel = MOUTH_VOWELS[(char.codePointAt(0) + Math.floor(syllable)) % MOUTH_VOWELS.length];
  return { vowel, open };
}

/** Whether a voice failure is still close enough to the bubble to move the mouth from text. */
export function shouldFallBack(pending, elapsed) {
  return Boolean(pending) && Number.isFinite(elapsed) && elapsed - pending.at >= 0
    && elapsed - pending.at <= VOICE_FALLBACK_WINDOW;
}
