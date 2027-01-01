/** Semantic Web Vibration API haptics with silent fallback on unsupported devices (e.g. iOS). */

function vibrate(pattern: number | number[]): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
    return;
  }
  const activation = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } })
    .userActivation;
  if (activation && activation.hasBeenActive === false) {
    return;
  }
  try {
    navigator.vibrate(pattern);
  } catch {
    // Ignore blocked vibration calls before user activation or on unsupported platforms.
  }
}

/** Subtle tick for toggles, bubble metadata, and option switches. */
export function hapticSelection(): void {
  vibrate(6);
}

/** Light tap for sending messages, camera/gallery picks, share, and standard buttons. */
export function hapticLight(): void {
  vibrate(10);
}

/** Medium pulse for opening primary sheets or confirming actions. */
export function hapticMedium(): void {
  vibrate(16);
}

/** Firm pulse for destructive actions like deleting history or wiping a room. */
export function hapticHeavy(): void {
  vibrate(26);
}

/** Distinct double pulse for incoming messages. */
export function hapticReceive(isBackground = false): void {
  vibrate(isBackground ? [18, 45, 22] : [14, 40, 14]);
}

/** Rising confirmation pulse for partner join, room create, or unlock success. */
export function hapticSuccess(): void {
  vibrate([14, 35, 26]);
}

/** Warning pulse for reconnect or rate-limit notices. */
export function hapticWarning(): void {
  vibrate([22, 40, 22]);
}

/** Error triple-tick for failed sends, uploads, or wrong password. */
export function hapticError(): void {
  vibrate([28, 45, 28, 45, 36]);
}

/** Crisp micro-detent tick while scrolling vertically through conversation messages. */
export function hapticScrollDetent(): void {
  vibrate(4);
}

/** Mechanical stop bump when reaching the very top or bottom of the conversation. */
export function hapticScrollEdge(): void {
  vibrate([8, 16, 5]);
}
