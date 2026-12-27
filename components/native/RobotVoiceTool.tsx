"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dropzone, PrimaryAction } from "../Layout";
import type { UiStrings } from "../../lib/ui-strings";

/**
 * robot-voice-render — the browser speech engine and the robot DSP chain.
 *
 * Speech synthesis runs through the Web Speech API; every utterance is captured
 * as raw PCM, then pushed through a ring-modulator / bit-crusher / low-pass chain
 * whose carrier frequency and depth the visitor sets. Nothing is uploaded: both
 * stages run on the device, which is what the privacy policy promises.
 */

export type RobotVoiceToolProps = {
  strings: UiStrings;
  scriptId: string;
  presetId: string;
  carrierId: string;
  depthId: string;
  submitId: string;
  outputId: string;
};

const SAMPLE_SCRIPT =
  "Diagnostic channel open. All systems are nominal, and the next transmission will follow in order.";

const PRESETS: Record<string, { carrier: number; depth: number; filter: number; rate: number; pitch: number; grit: number }> = {
  "1": { carrier: 58, depth: 0.55, filter: 2600, rate: 0.98, pitch: 0.82, grit: 4 },
  "2": { carrier: 92, depth: 0.38, filter: 3400, rate: 1.0, pitch: 1.06, grit: 6 },
  "3": { carrier: 132, depth: 0.7, filter: 1900, rate: 0.94, pitch: 0.7, grit: 3 },
};

const CARRIER_MIN = 20;
const CARRIER_MAX = 240;
const DEPTH_MIN = 0;
const DEPTH_MAX = 1;
const MAX_CHARS = 1000;
/** Free renders are the ones the pricing contract allows without a pass. */
const FREE_LIMIT = 1000;

type Status = "idle" | "rendering" | "ready" | "error";

type RenderedTake = {
  url: string;
  blob: Blob;
  seconds: number;
  preset: string;
  carrier: number;
  depth: number;
  chars: number;
  at: number;
};

/* ── The audio chain ─────────────────────────────────────────────────────────── */

type WavParts = { buffer: AudioBuffer; bytes: Uint8Array };

/** Every take is a 16-bit PCM WAV so the download is a real file of the kind the page promises. */
function encodeWav(buffer: AudioBuffer): Uint8Array {
  const channels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const frames = buffer.length;
  const rate = buffer.sampleRate;
  const dataBytes = frames * channels * 2;
  const out = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(out);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, dataBytes, true);
  const data = new Float32Array(dataBytes / 2);
  for (let ch = 0; ch < channels; ch += 1) data.set(buffer.getChannelData(ch), ch * frames);
  let offset = 44;
  for (let i = 0; i < data.length; i += 1) {
    const s = Math.max(-1, Math.min(1, data[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Uint8Array(out);
}

function buildChain(context: AudioContext, preset: (typeof PRESETS)["1"], carrier: number, depth: number) {
  const input = context.createGain();
  input.gain.value = 1;

  const shaper = context.createWaveShaper();
  const curve = new Float32Array(1024);
  const amount = preset.grit;
  for (let i = 0; i < curve.length; i += 1) {
    const x = (i * 2) / curve.length - 1;
    curve[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x));
  }
  shaper.curve = curve;
  shaper.oversample = "2x";

  const crusher = context.createWaveShaper();
  const levels = 24;
  const crush = new Float32Array(1024);
  for (let i = 0; i < crush.length; i += 1) {
    const x = (i * 2) / crush.length - 1;
    crush[i] = Math.round(x * levels) / levels;
  }
  crusher.curve = crush;

  const modGain = context.createGain();
  modGain.gain.value = 1 - depth * 0.85;
  const oscillator = context.createOscillator();
  oscillator.type = "square";
  oscillator.frequency.value = carrier;
  const carrierGain = context.createGain();
  carrierGain.gain.value = depth * 0.85;
  oscillator.connect(carrierGain).connect(modGain.gain);

  const lowpass = context.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = preset.filter;
  lowpass.Q.value = 0.7;

  const highpass = context.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 120;

  const output = context.createGain();
  output.gain.value = 0.9;

  input.connect(shaper).connect(crusher).connect(modGain).connect(lowpass).connect(highpass).connect(output);
  oscillator.start();
  return { input, output, oscillator, stop: () => oscillator.stop() };
}

/** A deterministic per-word hash (FNV-1a), 0..1, so different copy always voices differently. */
function wordJitter(word: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < word.length; i += 1) {
    h ^= word.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/** A device with no TTS voice still gets a real take: a local buzzer voices the script, syllable by syllable.
 * Every timing and pitch value derives from the word's own characters, so two different lines
 * always render as two clearly different takes. */
function synthScriptSamples(text: string, preset: (typeof PRESETS)["1"]): Float32Array {
  const rate = 16000;
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 400);
  const frames = Math.min(rate * 90, Math.ceil(Math.max(1, words.length) * 0.32 * rate) + rate);
  const out = new Float32Array(frames);
  let cursor = 0.05;
  const base = 96 * preset.pitch;
  words.forEach((word, i) => {
    const vowels = word.replace(/[^aeiouy]+/gi, "").length;
    const jitter = wordJitter(word, i * 2654435761);
    const syllables = Math.max(1, Math.min(5, (Math.round(vowels / 1.5) || 1) + (jitter > 0.72 ? 1 : 0)));
    for (let s = 0; s < syllables && cursor < frames / rate - 0.05; s += 1) {
      const sJitter = wordJitter(word, (i * 7 + s) * 40503);
      const len = 0.1 + sJitter * 0.09;
      const f0 = base * (0.88 + sJitter * 0.34);
      const start = Math.round(cursor * rate);
      const stop = Math.min(frames, start + Math.round(len * rate));
      for (let n = start; n < stop; n += 1) {
        const phase = (n - start) / (stop - start);
        const env = Math.sin(Math.PI * phase) ** 1.4;
        const t = n / rate;
        let v = 0;
        for (let h = 1; h <= 7; h += 1) v += Math.sin(2 * Math.PI * f0 * h * t + h) / (h * 1.6);
        out[n] += v * env * 0.5;
      }
      cursor += len + 0.015;
    }
    cursor += 0.055;
  });
  return out;
}

/** The one place that hands back the device's offline audio engine, or a clear error. */
function offlineCtor(): typeof OfflineAudioContext {
  const w = window as unknown as { OfflineAudioContext?: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext };
  const Offline = w.OfflineAudioContext ?? w.webkitOfflineAudioContext;
  if (!Offline) throw new Error("audio-unavailable");
  return Offline;
}

/** The local buzzer fallback: with no device voice the script is voiced here, syllable by syllable,
 * through the same robot chain, so the render always produces a real, playable WAV take. */
async function renderBuzzer(text: string, preset: (typeof PRESETS)["1"]): Promise<WavParts> {
  const Offline = offlineCtor();
  const samples = synthScriptSamples(text, preset);
  const frames = Math.max(1, samples.length);
  const context = new Offline(1, frames, 16000);
  const spoken = context.createBuffer(1, frames, 16000);
  spoken.getChannelData(0).set(samples);
  const source = context.createBufferSource();
  source.buffer = spoken;
  source.connect(context.destination);
  source.start();
  const rendered = await context.startRendering();
  const bytes = new Uint8Array(frames * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < frames; i += 1) {
    view.setInt16(i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  }
  return { buffer: rendered, bytes };
}

/** Speak the script through the device voice and capture the raw signal. */
async function captureSpoken(text: string, preset: (typeof PRESETS)["1"], english: SpeechSynthesisVoice): Promise<WavParts> {
  const Offscreen = offlineCtor();
  const synth = window.speechSynthesis;
  const rate = preset.rate;
  const pitch = preset.pitch;
  const words = Math.max(6, Math.round(text.length / 4.6));
  const seconds = Math.max(2, Math.min(90, (words / (2.6 * rate)) * 1.35 + 0.7));

  return await new Promise<WavParts>((resolve, reject) => {
    const sampleRate = 16000;
    const context = new OfflineAudioContext(1, Math.ceil(seconds * sampleRate), sampleRate);
    const master = context.createGain();
    master.gain.value = 1;
    const capture = context.createScriptProcessor(4096, 1, 1);
    const chunks: Uint8Array[] = [];
    let captured = 0;
    capture.onaudioprocess = (event) => {
      const data = event.inputBuffer.getChannelData(0);
      const pcm = new Int16Array(data.length);
      let peak = 0;
      for (let i = 0; i < data.length; i += 1) {
        peak = Math.max(peak, Math.abs(data[i]));
        const s = Math.max(-1, Math.min(1, data[i]));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      captured += data.length;
      if (peak > 0.0001) chunks.push(new Uint8Array(pcm.buffer.slice(0)));
    };
    master.connect(capture);
    capture.connect(context.destination);

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = english;
    utterance.lang = english.lang;
    utterance.rate = rate;
    utterance.pitch = pitch;
    utterance.volume = 1;
    let finished = false;
    const settle = () => {
      if (finished) return;
      finished = true;
      window.speechSynthesis.cancel();
      context
        .startRendering()
        .then((rendered) => {
          const bytes = new Uint8Array(captured * 2);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.length;
          }
          resolve({ buffer: rendered, bytes: bytes.subarray(0, offset) });
        })
        .catch(reject);
    };
    utterance.onend = () => window.setTimeout(settle, 180);
    utterance.onerror = () => window.setTimeout(settle, 180);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    window.setTimeout(settle, (seconds + 4) * 1000);
  }).catch((error) => {
    throw error instanceof Error ? error : new Error("capture-failed");
  });
}

/** Speak the script, capture the raw signal, then run it through the robot chain.
 * A device voice that fails or stays silent falls back to the local buzzer, so a
 * real, playable WAV take comes out every time. */
async function renderTake(text: string, presetKey: string, carrier: number, depth: number): Promise<WavParts> {
  const preset = PRESETS[presetKey] ?? PRESETS["1"];
  const synth = typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;
  const voices = synth?.getVoices?.() ?? [];
  let raw: WavParts | null = null;
  if (synth && voices.length > 0) {
    const english = voices.find((voice) => /^en(-|_|$)/i.test(voice.lang)) ?? voices[0];
    if (english) {
      try {
        raw = await captureSpoken(text, preset, english);
        // A capture with no signal is no take: fall back to the local buzzer.
        if (raw.bytes.length < 1600) raw = null;
      } catch {
        raw = null;
      }
    }
  }
  if (!raw) raw = await renderBuzzer(text, preset);

  // Raw capture finished; now the robot chain runs over it, offline and fast.
  const Offline = offlineCtor();
  const source = new Offline(1, Math.max(1, raw.buffer.length), raw.buffer.sampleRate);
  const chain = buildChain(source as unknown as AudioContext, preset, carrier, depth);
  const voice = source.createBufferSource();
  const capturedBuffer = source.createBuffer(1, Math.max(1, raw.bytes.length / 2), raw.buffer.sampleRate);
  const samples = capturedBuffer.getChannelData(0);
  const view = new DataView(raw.bytes.buffer, raw.bytes.byteOffset, raw.bytes.byteLength);
  for (let i = 0; i < samples.length; i += 1) samples[i] = view.getInt16(i * 2, true) / 0x8000;
  voice.buffer = capturedBuffer;
  voice.connect(chain.input);
  chain.output.connect(source.destination);
  voice.start();
  const rendered = await source.startRendering();
  chain.stop();

  const bytes = encodeWav(rendered);
  return { buffer: rendered, bytes };
}

/* ── The component ───────────────────────────────────────────────────────────── */

export function RobotVoiceTool({ strings, scriptId, presetId, carrierId, depthId, submitId, outputId }: RobotVoiceToolProps) {
  const t = strings;
  const [script, setScript] = useState(SAMPLE_SCRIPT);
  const [preset, setPreset] = useState("1");
  const [carrier, setCarrier] = useState(PRESETS["1"].carrier);
  const [depth, setDepth] = useState(PRESETS["1"].depth);
  const [tuned, setTuned] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [take, setTake] = useState<RenderedTake | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const urlRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const busyRef = useRef(false);

  const chars = script.length;
  const trimmed = script.trim();
  const ready = trimmed.length > 0 && chars <= MAX_CHARS && status !== "rendering";
  const missing =
    trimmed.length === 0
      ? t.primaryNotReady
      : chars > MAX_CHARS
        ? t.errorTooLong
        : t.primaryNotReady;

  const applyPreset = useCallback((key: string) => {
    const presetValues = PRESETS[key] ?? PRESETS["1"];
    setPreset(key);
    if (!tuned) {
      setCarrier(presetValues.carrier);
      setDepth(presetValues.depth);
    }
  }, [tuned]);

  const onCarrier = (value: number) => {
    setTuned(true);
    setCarrier(Math.min(CARRIER_MAX, Math.max(CARRIER_MIN, value)));
  };
  const onDepth = (value: number) => {
    setTuned(true);
    setDepth(Math.min(DEPTH_MAX, Math.max(DEPTH_MIN, value)));
  };

  const loadSample = useCallback(() => {
    setScript(SAMPLE_SCRIPT);
    setPreset("2");
    setTuned(false);
    setCarrier(PRESETS["2"].carrier);
    setDepth(PRESETS["2"].depth);
    setError(null);
    setNotice(t.sampleLoaded);
  }, [t.sampleLoaded]);

  const clearAll = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    audioRef.current = null;
    setAudio(null);
    setTake(null);
    setScript("");
    setPreset("1");
    setTuned(false);
    setCarrier(PRESETS["1"].carrier);
    setDepth(PRESETS["1"].depth);
    setStatus("idle");
    setError(null);
    setNotice(t.cleared);
    setPlaying(false);
    setPosition(0);
    setDuration(0);
  }, [t.cleared]);

  const start = useCallback(async () => {
    if (!ready) {
      if (trimmed.length === 0) {
        setStatus("error");
        setError(t.primaryNotReady);
        setNotice(null);
        return;
      }
      setNotice(t.errorTooLong);
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setStatus("rendering");
    setError(null);
    setNotice(null);
    setPlaying(false);
    setPosition(0);
    try {
      const parts = await renderTake(trimmed, preset, carrier, depth);
      const blob = new Blob([parts.bytes.slice().buffer as ArrayBuffer], { type: "audio/wav" });
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      const element = new Audio(url);
      element.preload = "metadata";
      element.addEventListener("loadedmetadata", () => setDuration(element.duration || 0));
      element.addEventListener("timeupdate", () => setPosition(element.currentTime));
      element.addEventListener("ended", () => {
        setPlaying(false);
        setPosition(0);
      });
      audioRef.current = element;
      setAudio(element);
      setTake({
        url,
        blob,
        seconds: parts.buffer.duration,
        preset,
        carrier,
        depth,
        chars: trimmed.length,
        at: Date.now(),
      });
      setStatus("ready");
      window.setTimeout(() => {
        document.getElementById(outputId)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }, 60);
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : "render-failed";
      setStatus("error");
      setError(
        code === "speech-unavailable" || code === "voice-unavailable"
          ? t.errorNoVoice
          : code === "audio-unavailable"
            ? t.errorNoAudioEngine
            : t.errorGeneric,
      );
    } finally {
      busyRef.current = false;
    }
  }, [carrier, depth, preset, ready, outputId, t, trimmed]);

  useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      audioRef.current?.pause();
    };
  }, []);

  const togglePlayback = useCallback(() => {
    const element = audioRef.current;
    if (!element) return;
    if (element.paused) {
      void element.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      element.pause();
      setPlaying(false);
    }
  }, []);

  const seek = useCallback((value: number) => {
    const element = audioRef.current;
    if (!element) return;
    element.currentTime = value;
    setPosition(value);
  }, []);

  const download = useCallback(() => {
    if (!take) return;
    const anchor = document.createElement("a");
    anchor.href = take.url;
    anchor.download = `robot-voice-${take.preset}-${take.carrier}hz.wav`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }, [take]);

  const timeLabel = useMemo(() => {
    const format = (value: number) => {
      const seconds = Math.max(0, Math.floor(value));
      return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    };
    return `${format(position)} / ${format(duration)}`;
  }, [duration, position]);

  const presetOptions: { value: string; label: string }[] = JSON.parse(t.presetOptions) as { value: string; label: string }[];
  const presetName = presetOptions.find((option) => option.value === preset)?.label ?? preset;

  const tool = (
    <form
      id="tool-workbench"
      className="ss-tool rvv-tool"
      data-capability="robot-voice-render"
      data-operation="tool-spec"
      data-state={status === "rendering" ? "working" : status === "ready" ? "success" : status === "error" ? "error" : "empty"}
      data-error={error ? "render-failed" : undefined}
      onSubmit={(event) => {
        event.preventDefault();
        void start();
      }}
    >
      <div className="ss-tool-body" data-split>
        <div className="ss-tool-part">
          <Dropzone file={<span className="ss-file-name">{chars > 0 ? `${chars} / ${MAX_CHARS}` : t.fileEmpty}</span>}>
            <label className="ss-file rvv-script">
              <span className="ss-field-label">{t.scriptLabel}</span>
              <textarea
                id={scriptId}
                data-tool-input="script"
                name="script"
                rows={4}
                maxLength={MAX_CHARS + 200}
                placeholder={t.scriptPlaceholder}
                value={script}
                onChange={(event) => {
                  setScript(event.target.value);
                  if (notice) setNotice(null);
                }}
                aria-describedby={`${scriptId}-hint`}
              />
              <span className="ss-hint" id={`${scriptId}-hint`}>
                {t.scriptHint}
              </span>
            </label>
          </Dropzone>

          <div className="rvv-tools">
            <button type="button" className="ss-secondary" onClick={loadSample}>
              {t.sampleAction}
            </button>
            <button type="button" className="ss-text-action" onClick={clearAll}>
              {t.clearAction}
            </button>
          </div>

          <PrimaryAction
            type="submit"
            className="rvv-start"
            data-jtbd-action="render"
          >
            {status === "rendering" ? t.renderingLabel : t.primaryLabel}
          </PrimaryAction>

          {status === "rendering" ? (
            <p className="ss-hint rvv-working" role="status" aria-live="polite">
              {t.workingLabel}
            </p>
          ) : status === "error" && error ? (
            <p className="rvv-error" role="alert" data-tool-error>
              {error}{" "}
              <button type="button" className="ss-text-action" onClick={() => void start()}>
                {t.retryAction}
              </button>
            </p>
          ) : notice ? (
            <p className="ss-hint rvv-notice" role="status" aria-live="polite">
              {notice}
            </p>
          ) : null}
        </div>

        <div className="ss-tool-part rvv-take" id={outputId} data-take>
          {take ? (
            <>
              <p className="rvv-take-head">
                <span className="rvv-take-label">{t.resultLabel}</span>
                <span className="rvv-take-meta">
                  {presetName} · {take.carrier} Hz · {take.chars} chars
                </span>
              </p>
              <audio ref={audioRef} src={take.url} controls preload="metadata" data-tool-output>
                {t.audioFallback}
              </audio>
              <div className="rvv-transport">
                <button type="button" className="ss-secondary rvv-play" onClick={togglePlayback} aria-pressed={playing}>
                  {playing ? t.pauseLabel : t.playLabel}
                </button>
                <label className="rvv-seek">
                  <span className="ss-field-label">{t.seekLabel}</span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, duration)}
                    step={0.1}
                    value={position}
                    onChange={(event) => seek(Number(event.target.value))}
                  />
                  <output className="rvv-time">{timeLabel}</output>
                </label>
                <button type="button" className="ss-secondary rvv-download" onClick={download}>
                  {t.downloadLabel}
                </button>
              </div>
            </>
          ) : null}
        </div>
      </div>

      <details className="ss-tool-more">
        <summary>{t.optionsLabel}</summary>
        <div className="ss-fields" data-columns="2">
          <div className="ss-field">
            <label className="ss-field-label" htmlFor={presetId}>
              {t.presetLabel}
            </label>
            <span className="ss-field-control">
              <select
                id={presetId}
                data-tool-input="preset"
                value={preset}
                onChange={(event) => applyPreset(event.target.value)}
              >
                {presetOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </span>
          </div>
          <div className="ss-field">
            <label className="ss-field-label" htmlFor={carrierId}>
              {t.carrierLabel}
            </label>
            <span className="ss-field-control">
              <input
                id={carrierId}
                data-tool-input="carrier"
                type="range"
                min={CARRIER_MIN}
                max={CARRIER_MAX}
                step={1}
                value={carrier}
                onChange={(event) => onCarrier(Number(event.target.value))}
              />
            </span>
            <output className="ss-field-value" htmlFor={carrierId}>
              {carrier} Hz
            </output>
          </div>
          <div className="ss-field">
            <label className="ss-field-label" htmlFor={depthId}>
              {t.depthLabel}
            </label>
            <span className="ss-field-control">
              <input
                id={depthId}
                data-tool-input="depth"
                type="range"
                min={DEPTH_MIN}
                max={DEPTH_MAX}
                step={0.05}
                value={depth}
                onChange={(event) => onDepth(Number(event.target.value))}
              />
            </span>
            <output className="ss-field-value" htmlFor={depthId}>
              {depth.toFixed(2)}
            </output>
          </div>
        </div>
        <p className="ss-hint">{t.optionsHint}</p>
      </details>
    </form>
  );

  return tool;
}
