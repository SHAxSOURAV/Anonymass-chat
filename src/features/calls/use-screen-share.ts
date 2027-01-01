import { useCallback, useRef, useState } from "react";
import { hapticLight } from "../../shared/feedback/haptics";

interface UseScreenShareOptions {
  getPc: () => RTCPeerConnection | null;
  getLocalStream: () => MediaStream | null;
  setLocalStream: (stream: MediaStream) => void;
  setCamOff: (val: boolean) => void;
  onNotify: (msg: string) => void;
}

/**
 * Swaps the outgoing WebRTC video track with a display capture stream via
 * MDN `getDisplayMedia()` + `RTCRtpSender.replaceTrack()` (zero renegotiation).
 */
export function useScreenShare({
  getPc,
  getLocalStream,
  setLocalStream,
  setCamOff,
  onNotify,
}: UseScreenShareOptions) {
  const [screenSharing, setScreenSharing] = useState(false);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const savedCameraTrackRef = useRef<MediaStreamTrack | null>(null);

  const stopScreenShare = useCallback(async () => {
    const screenTrack = screenTrackRef.current;
    const savedCam = savedCameraTrackRef.current;
    screenTrackRef.current = null;
    savedCameraTrackRef.current = null;
    setScreenSharing(false);

    const pc = getPc();
    const local = getLocalStream();
    if (screenTrack) {
      screenTrack.onended = null;
      screenTrack.stop();
      if (local) local.removeTrack(screenTrack);
    }

    if (pc && savedCam && savedCam.readyState === "live") {
      const sender = pc.getSenders().find((s) => s.track?.kind === "video" || s.track === null);
      if (sender) {
        await sender.replaceTrack(savedCam).catch(() => {});
      }
      if (local && !local.getVideoTracks().some((t) => t.id === savedCam.id)) {
        local.addTrack(savedCam);
      }
      if (local) setLocalStream(new MediaStream(local.getTracks()));
    } else if (local) {
      setLocalStream(new MediaStream(local.getTracks()));
    }
  }, [getLocalStream, getPc, setLocalStream]);

  const toggleScreenShare = useCallback(async () => {
    if (screenSharing) {
      hapticLight();
      await stopScreenShare();
      return;
    }
    const pc = getPc();
    const local = getLocalStream();
    if (!pc || !local) {
      onNotify("Connect first");
      return;
    }
    const isAndroidOrIos = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (
      typeof navigator === "undefined" ||
      typeof navigator.mediaDevices?.getDisplayMedia !== "function"
    ) {
      onNotify(isAndroidOrIos ? "Desktop only" : "Unsupported");
      return;
    }
    const startedAt = performance.now();
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = display.getVideoTracks()[0];
      if (!screenTrack) return;

      const sender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (!sender) {
        screenTrack.stop();
        onNotify("Video only");
        return;
      }

      const currentCam = local.getVideoTracks()[0] ?? null;
      savedCameraTrackRef.current = currentCam;
      screenTrackRef.current = screenTrack;

      await sender.replaceTrack(screenTrack);
      if (currentCam) local.removeTrack(currentCam);
      local.addTrack(screenTrack);
      setLocalStream(new MediaStream(local.getTracks()));
      setCamOff(false);
      setScreenSharing(true);
      hapticLight();

      screenTrack.onended = () => {
        void stopScreenShare();
      };
    } catch (err) {
      const elapsedMs = performance.now() - startedAt;
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        onNotify(isAndroidOrIos && elapsedMs < 300 ? "Desktop only" : "Share cancelled");
        return;
      }
      onNotify("Share failed");
    }
  }, [getLocalStream, getPc, onNotify, screenSharing, setCamOff, setLocalStream, stopScreenShare]);

  const resetScreenShare = useCallback(() => {
    if (screenTrackRef.current) {
      screenTrackRef.current.onended = null;
      screenTrackRef.current.stop();
      screenTrackRef.current = null;
    }
    savedCameraTrackRef.current = null;
    setScreenSharing(false);
  }, []);

  return { screenSharing, toggleScreenShare, resetScreenShare };
}
