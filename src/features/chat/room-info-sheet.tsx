import { X } from "lucide-react";
import { hapticLight } from "../../shared/feedback/haptics";
import { formatPresenceStatus } from "../../shared/time-format";
import type { Participant, StoredRoomSession } from "../../shared/types";
import { StorageCard } from "../media/storage-card";
import type { ParticipantTelemetry } from "../presence/collect-telemetry";
import { BiometricRow } from "../rooms/biometric-row";
import { getStoredRoomKeyB64 } from "./e2ee";

interface RoomInfoSheetProps {
  open: boolean;
  session: StoredRoomSession;
  partner: Participant | null;
  hasPendingReinvite?: boolean;
  onRevokeReinvite?: () => void;
  telemetryByParticipant: Record<string, ParticipantTelemetry>;
  onClose: () => void;
}

interface MetricRow {
  label: string;
  value: string;
  tone?: "default" | "good" | "warn" | "bad";
}

function pingTone(ms: number | null | undefined): MetricRow["tone"] {
  if (ms == null) return "default";
  if (ms < 80) return "good";
  if (ms < 200) return "warn";
  return "bad";
}

function formatBattery(data?: ParticipantTelemetry): MetricRow {
  if (data?.battery_level == null) {
    return { label: "Battery", value: "N/A", tone: "default" };
  }
  const suffix = data.battery_charging ? " (Charging)" : "";
  const tone: MetricRow["tone"] =
    data.battery_level <= 15 && !data.battery_charging
      ? "bad"
      : data.battery_level <= 30 && !data.battery_charging
        ? "warn"
        : "good";
  return { label: "Battery", value: `${data.battery_level}%${suffix}`, tone };
}

function formatNetwork(data?: ParticipantTelemetry): string {
  if (!data?.network_type && data?.downlink_mbps == null) return "N/A";
  const parts: string[] = [];
  if (data.network_type) parts.push(data.network_type);
  if (data.downlink_mbps != null) parts.push(`${data.downlink_mbps} Mbps`);
  return parts.join(" · ");
}

function toneClass(tone?: MetricRow["tone"]): string {
  if (tone === "good") return "text-online";
  if (tone === "warn") return "text-warning";
  if (tone === "bad") return "text-danger";
  return "text-ink";
}

function ParticipantCard({
  name,
  roleLabel,
  statusLabel,
  isOnline,
  data,
}: {
  name: string;
  roleLabel: string;
  statusLabel: string;
  isOnline: boolean;
  data?: ParticipantTelemetry;
}) {
  const initial = name.slice(0, 1).toUpperCase();
  const specs: string[] = [];
  if (data?.cpu_cores != null) specs.push(`${data.cpu_cores}C`);
  if (data?.memory_gb != null) specs.push(`${data.memory_gb} GB`);

  const rows: MetricRow[] = [
    {
      label: "Ping",
      value: data?.ping_ms != null ? `${data.ping_ms} ms` : "Measuring",
      tone: pingTone(data?.ping_ms),
    },
    formatBattery(data),
    { label: "Device", value: data?.device_label ?? "Unknown" },
    { label: "Browser", value: data?.browser ?? "Unknown" },
    { label: "Network", value: formatNetwork(data) },
    { label: "Screen", value: data?.screen ?? "N/A" },
    { label: "Timezone", value: data?.timezone ?? "N/A" },
    { label: "Specs", value: specs.length > 0 ? specs.join(" · ") : "N/A" },
  ];
  if (data?.save_data != null) {
    rows.push({ label: "Data saver", value: data.save_data ? "On" : "Off" });
  }
  if (data?.language) {
    rows.push({ label: "Language", value: data.language });
  }

  return (
    <section className="glass-surface rounded-2xl p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
            {initial}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-ink">{name}</p>
            <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
              <span
                className={`h-1.5 w-1.5 rounded-full ${isOnline ? "bg-online" : "bg-ink-subtle"}`}
              />
              <span>{statusLabel}</span>
            </div>
          </div>
        </div>
        <span className="rounded-full border border-glass-border bg-glass px-2 py-0.5 text-[10px] font-medium text-ink-muted">
          {roleLabel}
        </span>
      </div>

      <dl className="grid grid-cols-2 gap-2">
        {rows.map((row) => (
          <div
            key={row.label}
            className="rounded-xl border border-glass-border bg-canvas/55 px-2.5 py-2"
          >
            <dt className="text-[10px] font-medium text-ink-subtle">{row.label}</dt>
            <dd
              className={`tabular-nums mt-0.5 truncate text-xs font-medium ${toneClass(row.tone)}`}
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function RoomInfoSheet({
  open,
  session,
  partner,
  hasPendingReinvite = false,
  onRevokeReinvite,
  telemetryByParticipant,
  onClose,
}: RoomInfoSheetProps) {
  if (!open) return null;

  const selfData = telemetryByParticipant[session.participant_id];
  const partnerData = partner ? telemetryByParticipant[partner.participant_id] : undefined;
  const partnerStatus = formatPresenceStatus(partner).label;
  const e2eeEnabled = Boolean(getStoredRoomKeyB64(session.room_code));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Room info"
      className="animate-modal-in fixed inset-0 z-50 flex items-end justify-center bg-canvas-deep/75 backdrop-blur-md sm:items-center"
    >
      <div className="glass-strong flex max-h-[82dvh] w-full max-w-[430px] flex-col rounded-t-3xl border-b-0 sm:rounded-3xl sm:border-b">
        <div className="flex items-center justify-between border-b border-glass-border px-5 py-4">
          <h2 className="text-sm font-semibold text-ink">Info</h2>
          <button
            type="button"
            onClick={() => {
              hapticLight();
              onClose();
            }}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition hover:bg-glass hover:text-ink active:scale-95"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="no-scrollbar flex flex-1 flex-col gap-3 overflow-y-auto p-3.5">
          <div className="glass-surface flex items-center justify-between rounded-2xl px-4 py-2.5">
            <span className="text-xs font-medium text-ink-muted">Encryption</span>
            <span
              className={`text-xs font-semibold ${e2eeEnabled ? "text-online" : "text-ink-subtle"}`}
            >
              {e2eeEnabled ? "E2EE" : "Standard"}
            </span>
          </div>
          <div className="glass-surface flex items-center justify-between rounded-2xl px-4 py-2.5">
            <span className="text-xs font-medium text-ink-muted">Partner access</span>
            <div className="flex items-center gap-2">
              <span
                className={`text-xs font-semibold ${partner?.has_lock ? "text-online" : "text-warning"}`}
              >
                {partner ? (partner.has_lock ? "Saved" : "Temporary") : "Waiting"}
              </span>
              {hasPendingReinvite && onRevokeReinvite && (
                <button
                  type="button"
                  onClick={() => {
                    hapticLight();
                    onRevokeReinvite();
                  }}
                  className="text-[11px] font-medium text-danger"
                >
                  Revoke
                </button>
              )}
            </div>
          </div>
          <StorageCard roomCode={session.room_code} open={open} />
          <BiometricRow
            roomCode={session.room_code}
            open={open}
            hasLock={Boolean(session.has_lock)}
          />
          <ParticipantCard
            name={session.display_name}
            roleLabel="You"
            statusLabel="Active"
            isOnline
            data={selfData}
          />
          {partner && (
            <ParticipantCard
              name={partner.display_name}
              roleLabel={partner.role === "creator" ? "Creator" : "Guest"}
              statusLabel={partnerStatus}
              isOnline={partner.is_online}
              data={partnerData}
            />
          )}
        </div>
      </div>
    </div>
  );
}
