export interface ParticipantTelemetry {
  device_label: string | null;
  platform: string | null;
  browser: string | null;
  screen: string | null;
  ping_ms: number | null;
  battery_level: number | null;
  battery_charging: boolean | null;
  network_type: string | null;
  downlink_mbps: number | null;
  save_data: boolean | null;
  timezone: string | null;
  language: string | null;
  cpu_cores: number | null;
  memory_gb: number | null;
  updated_at?: string;
}

interface NavigatorUAData {
  brands?: Array<{ brand: string; version: string }>;
  mobile?: boolean;
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<{
    model?: string;
    platform?: string;
    platformVersion?: string;
    fullVersionList?: Array<{ brand: string; version: string }>;
  }>;
}

interface BatteryManagerLike extends EventTarget {
  level: number;
  charging: boolean;
}

interface NetworkInformationLike extends EventTarget {
  effectiveType?: string;
  type?: string;
  downlink?: number;
  saveData?: boolean;
}

type ExtendedNavigator = Navigator & {
  userAgentData?: NavigatorUAData;
  brave?: { isBrave?: () => Promise<boolean> };
  getBattery?: () => Promise<BatteryManagerLike>;
  connection?: NetworkInformationLike;
  deviceMemory?: number;
};

async function detectDevice(): Promise<{
  device_label: string;
  platform: string;
  browser: string;
}> {
  const nav = navigator as ExtendedNavigator;
  const ua = navigator.userAgent;
  let platform = nav.userAgentData?.platform || "";
  let model = "";
  let browser = "";

  if (nav.userAgentData?.getHighEntropyValues) {
    try {
      const high = await nav.userAgentData.getHighEntropyValues(["model", "platform"]);
      if (high.platform) platform = high.platform;
      if (high.model) model = high.model.trim();
    } catch {
      // Fallback to low-entropy hints below.
    }
  }

  if (!platform) {
    if (/android/i.test(ua)) platform = "Android";
    else if (/iphone/i.test(ua)) platform = "iPhone";
    else if (/ipad/i.test(ua)) platform = "iPad";
    else if (/windows/i.test(ua)) platform = "Windows";
    else if (/mac os x|macintosh/i.test(ua)) platform = "macOS";
    else if (/linux/i.test(ua)) platform = "Linux";
    else platform = "Device";
  }

  try {
    if (nav.brave?.isBrave && (await nav.brave.isBrave())) {
      browser = "Brave";
    }
  } catch {
    // Ignore Brave check errors.
  }

  if (!browser && nav.userAgentData?.brands?.length) {
    const pick = nav.userAgentData.brands.find((b) => !/not.?a.?brand|chromium/i.test(b.brand));
    browser = pick?.brand.replace("Google ", "").replace("Microsoft ", "") ?? "";
  }

  if (!browser) {
    if (/edg/i.test(ua)) browser = "Edge";
    else if (/opr|opera/i.test(ua)) browser = "Opera";
    else if (/firefox|fxios/i.test(ua)) browser = "Firefox";
    else if (/chrome|crios/i.test(ua)) browser = "Chrome";
    else if (/safari/i.test(ua)) browser = "Safari";
    else browser = "Browser";
  }

  const label = model ? `${model} (${platform})` : `${platform} · ${browser}`;
  return {
    device_label: label.slice(0, 64),
    platform: platform.slice(0, 32),
    browser: browser.slice(0, 32),
  };
}

export function readNetworkTelemetry(): Pick<
  ParticipantTelemetry,
  "network_type" | "downlink_mbps" | "save_data"
> {
  const conn = (navigator as ExtendedNavigator).connection;
  if (!conn) {
    return { network_type: null, downlink_mbps: null, save_data: null };
  }
  const typeLabel = conn.type && conn.type !== "unknown" ? conn.type : (conn.effectiveType ?? null);
  return {
    network_type: typeLabel ? typeLabel.toUpperCase().slice(0, 24) : null,
    downlink_mbps:
      typeof conn.downlink === "number" && Number.isFinite(conn.downlink)
        ? Math.round(conn.downlink * 10) / 10
        : null,
    save_data: typeof conn.saveData === "boolean" ? conn.saveData : null,
  };
}

export async function collectBaseTelemetry(pingMs: number | null): Promise<ParticipantTelemetry> {
  const nav = navigator as ExtendedNavigator;
  const device = await detectDevice();
  const network = readNetworkTelemetry();
  let batteryLevel: number | null = null;
  let batteryCharging: boolean | null = null;

  if (typeof nav.getBattery === "function") {
    try {
      const battery = await nav.getBattery();
      batteryLevel = Math.round(Math.max(0, Math.min(1, battery.level)) * 100);
      batteryCharging = Boolean(battery.charging);
    } catch {
      // Unsupported or blocked.
    }
  }

  const timezone =
    typeof Intl !== "undefined" ? (Intl.DateTimeFormat().resolvedOptions().timeZone ?? null) : null;
  const screenLabel =
    typeof window !== "undefined" && window.screen
      ? `${window.screen.width}x${window.screen.height}`
      : null;

  return {
    ...device,
    ...network,
    screen: screenLabel,
    ping_ms: pingMs,
    battery_level: batteryLevel,
    battery_charging: batteryCharging,
    timezone: timezone ? timezone.slice(0, 64) : null,
    language: navigator.language ? navigator.language.slice(0, 16) : null,
    cpu_cores:
      typeof navigator.hardwareConcurrency === "number" ? navigator.hardwareConcurrency : null,
    memory_gb: typeof nav.deviceMemory === "number" ? nav.deviceMemory : null,
    updated_at: new Date().toISOString(),
  };
}

export function subscribeTelemetryChanges(onChange: () => void): () => void {
  const nav = navigator as ExtendedNavigator;
  const cleanups: Array<() => void> = [];

  if (nav.connection) {
    nav.connection.addEventListener("change", onChange);
    cleanups.push(() => nav.connection?.removeEventListener("change", onChange));
  }

  let active = true;
  if (typeof nav.getBattery === "function") {
    void nav
      .getBattery()
      .then((battery) => {
        if (!active) return;
        battery.addEventListener("levelchange", onChange);
        battery.addEventListener("chargingchange", onChange);
        cleanups.push(() => {
          battery.removeEventListener("levelchange", onChange);
          battery.removeEventListener("chargingchange", onChange);
        });
      })
      .catch(() => {});
  }

  return () => {
    active = false;
    for (const fn of cleanups) fn();
  };
}
