export type CallMode = "audio" | "video";

export type CallPhase =
  | "idle"
  | "outgoing"
  | "offline"
  | "ringing"
  | "incoming"
  | "connecting"
  | "active"
  | "reconnecting";

export interface IceConfigResponse {
  ice_servers: RTCIceServer[];
  turn_enabled: boolean;
}

export type CallSignalEvent =
  | {
      type: "call.invite";
      call_id: string;
      mode: CallMode;
      sender_id: string;
      sender_name: string;
    }
  | { type: "call.delivery"; call_id: string; delivered: boolean }
  | { type: "call.ringing"; call_id: string; sender_id: string; sender_name: string }
  | { type: "call.accept"; call_id: string; sender_id: string; sender_name: string }
  | { type: "call.reject"; call_id: string; sender_id: string; sender_name: string }
  | {
      type: "call.offer";
      call_id: string;
      sdp: RTCSessionDescriptionInit;
      restart?: boolean;
      sender_id: string;
    }
  | {
      type: "call.answer";
      call_id: string;
      sdp: RTCSessionDescriptionInit;
      sender_id: string;
    }
  | {
      type: "call.ice";
      call_id: string;
      candidate: RTCIceCandidateInit;
      sender_id: string;
    }
  | { type: "call.end"; call_id: string; sender_id: string };
