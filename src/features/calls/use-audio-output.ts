import { useCallback, useEffect, useState } from "react";
import { hapticLight } from "../../shared/feedback/haptics";

export interface AudioOutputOption {
  deviceId: string;
  label: string;
}

interface MediaDevicesWithSelectOutput extends MediaDevices {
  selectAudioOutput?: (options?: { deviceId?: string }) => Promise<MediaDeviceInfo>;
}

function cleanLabel(device: MediaDeviceInfo, index: number): string {
  const raw = device.label.trim();
  if (raw) return raw.replace(/\s*\([^)]*\)\s*$/, "").slice(0, 32) || raw.slice(0, 32);
  if (device.deviceId === "default") return "Default";
  if (device.deviceId === "communications") return "Call audio";
  return `Speaker ${index + 1}`;
}

/**
 * Enumerates browser-exposed audiooutput devices and switches call audio via
 * MDN `HTMLMediaElement.setSinkId()` / `MediaDevices.selectAudioOutput()`.
 * Mobile browsers only expose OS-controlled "default" routing.
 */
export function useAudioOutput(onNotify: (msg: string) => void) {
  const [outputs, setOutputs] = useState<AudioOutputOption[]>([]);
  const [selectedId, setSelectedId] = useState("default");
  const [menuOpen, setMenuOpen] = useState(false);

  const canSelectPrompt =
    typeof navigator !== "undefined" &&
    typeof (navigator.mediaDevices as MediaDevicesWithSelectOutput | undefined)
      ?.selectAudioOutput === "function";

  const refreshOutputs = useCallback(async (el: HTMLMediaElement | null) => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.enumerateDevices ||
      !window.isSecureContext
    ) {
      setOutputs([]);
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioOuts = devices
        .filter((d) => d.kind === "audiooutput")
        .map((d, i) => ({ deviceId: d.deviceId, label: cleanLabel(d, i) }));
      setOutputs(audioOuts);
      if (el && typeof el.sinkId === "string" && el.sinkId) {
        setSelectedId(el.sinkId);
      }
    } catch {
      setOutputs([]);
    }
  }, []);

  useEffect(() => {
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!md?.addEventListener) return;
    const onChange = () => void refreshOutputs(null);
    md.addEventListener("devicechange", onChange);
    return () => md.removeEventListener("devicechange", onChange);
  }, [refreshOutputs]);

  const toggleMenu = useCallback(
    async (el: HTMLMediaElement | null) => {
      hapticLight();
      if (menuOpen) {
        setMenuOpen(false);
        return;
      }
      await refreshOutputs(el);
      setMenuOpen(true);
    },
    [menuOpen, refreshOutputs],
  );

  const selectDevice = useCallback(
    async (el: HTMLMediaElement | null, deviceId: string, label: string) => {
      hapticLight();
      setMenuOpen(false);
      if (!window.isSecureContext || !el || typeof el.setSinkId !== "function") {
        onNotify("System audio");
        return;
      }
      try {
        await el.setSinkId(deviceId);
        setSelectedId(deviceId);
        onNotify(label);
      } catch {
        onNotify("System audio");
      }
    },
    [onNotify],
  );

  const openSystemPrompt = useCallback(
    async (el: HTMLMediaElement | null) => {
      hapticLight();
      const devices = navigator.mediaDevices as MediaDevicesWithSelectOutput | undefined;
      if (
        typeof devices?.selectAudioOutput !== "function" ||
        !el ||
        typeof el.setSinkId !== "function"
      ) {
        onNotify("System audio");
        return;
      }
      try {
        const picked = await devices.selectAudioOutput();
        await el.setSinkId(picked.deviceId);
        setSelectedId(picked.deviceId);
        setMenuOpen(false);
        await refreshOutputs(el);
        onNotify(picked.label || "Audio updated");
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "NotAllowedError")) {
          onNotify("System audio");
        }
      }
    },
    [onNotify, refreshOutputs],
  );

  const isCustomSpeaker = selectedId !== "default" && selectedId !== "";

  return {
    outputs,
    selectedId,
    isCustomSpeaker,
    canSelectPrompt,
    menuOpen,
    setMenuOpen,
    toggleMenu,
    selectDevice,
    openSystemPrompt,
  };
}
