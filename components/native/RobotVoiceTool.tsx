"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dropzone, PrimaryAction } from "../Layout";
import type { UiStrings } from "../../lib/ui-strings";
import { trackFunnel } from "../../lib/shipsite-events";

// Local Flite speech PCM feeds the same robot effects, preview and download.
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
  "1": { carrier: 58, depth: 0.55, filter: 2600, rate: 0.98, pitch: 0.94, grit: 4 },
  "2": { carrier: 92, depth: 0.38, filter: 3400, rate: 1.0, pitch: 1.06, grit: 6 },
  "3": { carrier: 132, depth: 0.7, filter: 1900, rate: 0.94, pitch: 0.86, grit: 3 },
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
  const amount = preset.grit * 0.65;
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
  // Mix the carrier with the undistorted consonants to keep short words intelligible.
  output.gain.value = 0.93;
  const processed = context.createGain();
  processed.gain.value = 0.43;
  const clean = context.createGain();
  clean.gain.value = 0.57;
  input.connect(clean).connect(output);

  input.connect(shaper).connect(crusher).connect(modGain).connect(lowpass).connect(highpass).connect(processed).connect(output);
  oscillator.start();
  return { input, output, oscillator, stop: () => oscillator.stop() };
}

async function renderTake(text: string, presetKey: string, carrier: number, depth: number, signal: AbortSignal): Promise<WavParts> {
  const preset = PRESETS[presetKey] ?? PRESETS["1"];
  if (typeof Worker === "undefined" || typeof OfflineAudioContext === "undefined") throw new Error("audio-unavailable");
  const engine = new Worker(new URL("../../lib/english-v1.js", import.meta.url), { type: "module" });
  let deadline = 0;
  try {
    const wav = await new Promise<ArrayBuffer>((resolve, reject) => {
      deadline = window.setTimeout(() => reject(new Error("speech-unavailable")), 45000);
      engine.onerror = () => reject(new Error("speech-unavailable"));
      engine.onmessage = ({data}) => data instanceof ArrayBuffer && data.byteLength > 44
        ? resolve(data) : reject(new Error("speech-unavailable"));
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      engine.postMessage(text);
    });
    const decoded = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(wav);
    signal.throwIfAborted();
    const speed = preset.pitch * preset.rate;
    const context = new OfflineAudioContext(1, Math.ceil(decoded.length / speed), decoded.sampleRate);
    const chain = buildChain(context as unknown as AudioContext, preset, carrier, depth);
    const voice = context.createBufferSource();
    voice.buffer = decoded;
    voice.playbackRate.value = speed;
    voice.connect(chain.input);
    chain.output.connect(context.destination);
    voice.start();
    const buffer = await context.startRendering();
    chain.stop();
    if (!buffer.getChannelData(0).some(x => Math.abs(x) > 0.0001)) throw new Error("speech-unavailable");
    return { buffer, bytes: encodeWav(buffer) };
  } finally {
    window.clearTimeout(deadline);
    engine.terminate();
  }
}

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
  const [playing, setPlaying] = useState(false);
  // Busy state for the upgrade card's checkout button, for the instant of the press.
  const [paywallBusy, setPaywallBusy] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const urlRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const job = useRef<AbortController | null>(null);

  const chars = script.length;
  const trimmed = script.trim();
  const ready = trimmed.length > 0 && chars <= MAX_CHARS && status !== "rendering";

  // Conversion funnel: the free length-limit card appears when the text
  // exceeds the 1,000-character free render limit. Report the existing
  // platform paywall_shown event exactly once for that appearance.
  const paywallShown = useRef(false);
  useEffect(() => {
    if (paywallShown.current || chars <= MAX_CHARS) return;
    paywallShown.current = true;
    const rendered = document.querySelector<HTMLElement>("[data-variant]:not([hidden])");
    trackFunnel("paywall_shown", {
      moment: "length",
      offer_id: "starter-pass",
      variant: rendered?.dataset.variant ?? "",
    });
  }, [chars]);
  const discardTake = useCallback(() => {
    job.current?.abort();
    job.current = null;
    audioRef.current?.pause();
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setTake(null);
    setPlaying(false);
    setPosition(0);
    setDuration(0);
    setError(null);
    setNotice(null);
    setStatus("idle");
  }, []);

  const applyPreset = useCallback((key: string) => {
    const presetValues = PRESETS[key] ?? PRESETS["1"];
    discardTake();
    setPreset(key);
    if (!tuned) {
      setCarrier(presetValues.carrier);
      setDepth(presetValues.depth);
    }
  }, [tuned, discardTake]);

  const onCarrier = (value: number) => {
    discardTake();
    setTuned(true);
    setCarrier(Math.min(CARRIER_MAX, Math.max(CARRIER_MIN, value)));
  };
  const onDepth = (value: number) => {
    discardTake();
    setTuned(true);
    setDepth(Math.min(DEPTH_MAX, Math.max(DEPTH_MIN, value)));
  };

  const loadSample = useCallback(() => {
    discardTake();
    setScript(SAMPLE_SCRIPT);
    setPreset("2");
    setTuned(false);
    setCarrier(PRESETS["2"].carrier);
    setDepth(PRESETS["2"].depth);
    setError(null);
    setNotice(t.sampleLoaded);
  }, [t.sampleLoaded, discardTake]);

  const clearAll = useCallback(() => {
    discardTake();
    audioRef.current = null;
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
  }, [t.cleared, discardTake]);

  const start = useCallback(async () => {
    if (!ready) {
      if (trimmed.length === 0) {
        setStatus("error");
        setError(t.primaryNotReady);
        setNotice(null);
        return;
      }
      setStatus("error");
      setError(t.errorTooLong);
      return;
    }
    if (job.current) return;
    discardTake();
    const controller = new AbortController();
    job.current = controller;
    setStatus("rendering");
    setError(null);
    setNotice(null);
    setPlaying(false);
    setPosition(0);
    try {
      const parts = await renderTake(trimmed, preset, carrier, depth, controller.signal);
      if (job.current !== controller) return;
      const blob = new Blob([parts.bytes.slice().buffer as ArrayBuffer], { type: "audio/wav" });
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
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
      setDuration(parts.buffer.duration);
      setStatus("ready");
      window.setTimeout(() => {
        if (urlRef.current === url) document.getElementById(outputId)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }, 60);
    } catch (reason) {
      if (job.current !== controller) return;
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
      if (job.current === controller) job.current = null;
    }
  }, [carrier, depth, preset, ready, outputId, t, trimmed, discardTake]);

  useEffect(() => {
    return () => {
      job.current?.abort();
      job.current = null;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      audioRef.current?.pause();
    };
  }, []);

  const togglePlayback = useCallback(() => {
    const element = audioRef.current;
    if (!element) return;
    if (element.paused) {
      void element.play().catch(() => { if (element === audioRef.current) setPlaying(false); });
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
                  discardTake();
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

          {chars > MAX_CHARS ? (
            <div className="rvv-upgrade" data-shipsite-paywall data-shipsite-moment="limit" data-shipsite-offer="starter-pass">
              <p className="ss-field-label">Over the free 1,000 characters</p>
              <p className="ss-hint">
                Free renders and downloads cover the first 1,000 characters. Starter Pass unlocks up to 20,000 characters in one go for a one-time $4.99.
              </p>
              <a
                className="ss-secondary rvv-upgrade-cta"
                href="/api/pay/checkout?plan=starter-pass"
                rel="nofollow"
                aria-busy={paywallBusy}
                data-shipsite-cta=""
                data-shipsite-checkout=""
                data-product="starter-pass"
                data-shipsite-moment="limit"
                data-shipsite-offer="starter-pass"
                onClick={() => setPaywallBusy(true)}
              >
                Get Starter Pass — $4.99 once
              </a>
              <p className="ss-hint">Trim the text to render and download it free instead.</p>
            </div>
          ) : null}

          <div className="rvv-tools">
            <button type="button" className="ss-secondary" data-shipsite-sample onClick={loadSample}>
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
              <audio key={take.url} ref={audioRef} src={take.url} controls preload="metadata" data-tool-output
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onTimeUpdate={e => setPosition(e.currentTarget.currentTime)}
                onEnded={() => { setPlaying(false); setPosition(0); }}>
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
              {t.depthLabel} (%)
            </label>
            <span className="ss-field-control">
              <input
                id={depthId}
                data-tool-input="depth"
                type="range"
                min={0}
                max={100}
                step={1}
                value={Math.round(depth * 100)}
                onChange={(event) => onDepth(Number(event.target.value) / 100)}
              />
            </span>
            <output className="ss-field-value" htmlFor={depthId}>
              {Math.round(depth * 100)}%
            </output>
          </div>
        </div>
        <p className="ss-hint">{t.optionsHint}</p>
      </details>
    </form>
  );

  return tool;
}
