import { joinRoom, type JsonValue, type MessageAction, type Room } from 'trystero';
import {
  ChassisId,
  CompactViewportSnapshot,
  MultiplayerSubMode,
} from '../types/game';
import type { InputState, PartnerCellAction } from './simulation';

export type NetConnectionStatus = 'IDLE' | 'CONNECTING' | 'WAITING' | 'CONNECTED' | 'DISCONNECTED';

export interface NetHelloPayload {
  role: 'HOST' | 'GUEST';
  chassis: ChassisId;
  callsign: string;
  subMode?: MultiplayerSubMode;
  ready?: boolean;
}

export interface NetStartPayload {
  seed: string;
  subMode: MultiplayerSubMode;
}

export interface NetVersusEvent {
  kind: 'GARBAGE' | 'PARRY_RETURN' | 'DEAD' | 'RESPAWN';
  amount?: number;
  depth?: number;
  score?: number;
}

export interface NetCoopInputPayload {
  input: InputState;
  cellAction?: PartnerCellAction;
}

export interface EstratoNetCallbacks {
  onStatusChange?: (status: NetConnectionStatus) => void;
  onPeerHello?: (payload: NetHelloPayload, peerId: string) => void;
  onStart?: (payload: NetStartPayload) => void;
  onVersusSnap?: (snap: CompactViewportSnapshot) => void;
  onVersusEvent?: (evt: NetVersusEvent) => void;
  onCoopInput?: (payload: NetCoopInputPayload) => void;
  onCoopSnap?: (snap: CompactViewportSnapshot) => void;
  onRematch?: (payload: NetStartPayload) => void;
}

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
  }
  return code;
}

export function normalizeRoomCode(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
}

/**
 * Serverless WebRTC P2P multiplayer room powered by Trystero v0.27 (Nostr relays).
 * Zero custom backend required; supports 2-player rooms via short 4-char code.
 */
export class EstratoNetRoom {
  private room: Room | null = null;
  private status: NetConnectionStatus = 'IDLE';
  private callbacks: EstratoNetCallbacks = {};
  private peers = new Set<string>();

  private actHello: MessageAction<JsonValue> | null = null;
  private actStart: MessageAction<JsonValue> | null = null;
  private actVsSnap: MessageAction<JsonValue> | null = null;
  private actVsEvt: MessageAction<JsonValue> | null = null;
  private actCoopIn: MessageAction<JsonValue> | null = null;
  private actCoopSnap: MessageAction<JsonValue> | null = null;
  private actRematch: MessageAction<JsonValue> | null = null;

  public connect(
    rawRoomCode: string,
    localHello: NetHelloPayload,
    callbacks: EstratoNetCallbacks
  ): void {
    this.destroy();
    const roomCode = normalizeRoomCode(rawRoomCode);
    if (!roomCode) return;

    this.callbacks = callbacks;
    this.setStatus('WAITING');

    try {
      const room = joinRoom(
        {
          appId: 'estrato-underground-p2p-v1',
          rtcConfig: {
            iceServers: [
              { urls: 'stun:stun.l.google.com:19302' },
              { urls: 'stun:stun1.l.google.com:19302' },
              { urls: 'stun:global.stun.twilio.com:3478' },
            ],
          },
        },
        `estrato-${roomCode}`
      );
      this.room = room;

      this.actHello = room.makeAction<JsonValue>('hello');
      this.actStart = room.makeAction<JsonValue>('start');
      this.actVsSnap = room.makeAction<JsonValue>('vsSnap');
      this.actVsEvt = room.makeAction<JsonValue>('vsEvt');
      this.actCoopIn = room.makeAction<JsonValue>('coopIn');
      this.actCoopSnap = room.makeAction<JsonValue>('coopSnap');
      this.actRematch = room.makeAction<JsonValue>('rematch');

      this.actHello.onMessage((data, ctx) => {
        if (data && typeof data === 'object') {
          this.callbacks.onPeerHello?.(data as unknown as NetHelloPayload, ctx.peerId);
        }
      });
      this.actStart.onMessage((data) => {
        if (data && typeof data === 'object') {
          this.callbacks.onStart?.(data as unknown as NetStartPayload);
        }
      });
      this.actVsSnap.onMessage((data) => {
        if (data && typeof data === 'object') {
          this.callbacks.onVersusSnap?.(data as unknown as CompactViewportSnapshot);
        }
      });
      this.actVsEvt.onMessage((data) => {
        if (data && typeof data === 'object') {
          this.callbacks.onVersusEvent?.(data as unknown as NetVersusEvent);
        }
      });
      this.actCoopIn.onMessage((data) => {
        if (data && typeof data === 'object') {
          this.callbacks.onCoopInput?.(data as unknown as NetCoopInputPayload);
        }
      });
      this.actCoopSnap.onMessage((data) => {
        if (data && typeof data === 'object') {
          this.callbacks.onCoopSnap?.(data as unknown as CompactViewportSnapshot);
        }
      });
      this.actRematch.onMessage((data) => {
        if (data && typeof data === 'object') {
          this.callbacks.onRematch?.(data as unknown as NetStartPayload);
        }
      });

      room.onPeerJoin(({ peerId }) => {
        this.peers.add(peerId);
        this.setStatus('CONNECTED');
        void this.actHello?.send(localHello as unknown as JsonValue, { target: peerId }).catch(() => {});
      });

      room.onPeerLeave(({ peerId }) => {
        this.peers.delete(peerId);
        if (this.peers.size === 0) {
          this.setStatus('DISCONNECTED');
        }
      });
    } catch {
      this.setStatus('DISCONNECTED');
    }
  }

  private setStatus(s: NetConnectionStatus): void {
    this.status = s;
    this.callbacks.onStatusChange?.(s);
  }

  public getStatus(): NetConnectionStatus {
    return this.status;
  }

  public isConnected(): boolean {
    return this.peers.size > 0 && this.room !== null;
  }

  public sendHello(payload: NetHelloPayload): void {
    if (!this.actHello || !this.isConnected()) return;
    void this.actHello.send(payload as unknown as JsonValue).catch(() => {});
  }

  public sendStart(payload: NetStartPayload): void {
    if (!this.actStart || !this.isConnected()) return;
    void this.actStart.send(payload as unknown as JsonValue).catch(() => {});
  }

  public sendVersusSnap(snap: CompactViewportSnapshot): void {
    if (!this.actVsSnap || !this.isConnected()) return;
    void this.actVsSnap.send(snap as unknown as JsonValue).catch(() => {});
  }

  public sendVersusEvent(evt: NetVersusEvent): void {
    if (!this.actVsEvt || !this.isConnected()) return;
    void this.actVsEvt.send(evt as unknown as JsonValue).catch(() => {});
  }

  public sendCoopInput(payload: NetCoopInputPayload): void {
    if (!this.actCoopIn || !this.isConnected()) return;
    void this.actCoopIn.send(payload as unknown as JsonValue).catch(() => {});
  }

  public sendCoopSnap(snap: CompactViewportSnapshot): void {
    if (!this.actCoopSnap || !this.isConnected()) return;
    void this.actCoopSnap.send(snap as unknown as JsonValue).catch(() => {});
  }

  public sendRematch(payload: NetStartPayload): void {
    if (!this.actRematch || !this.isConnected()) return;
    void this.actRematch.send(payload as unknown as JsonValue).catch(() => {});
  }

  public destroy(): void {
    this.peers.clear();
    if (this.room) {
      void this.room.leave().catch(() => {});
      this.room = null;
    }
    this.actHello = null;
    this.actStart = null;
    this.actVsSnap = null;
    this.actVsEvt = null;
    this.actCoopIn = null;
    this.actCoopSnap = null;
    this.actRematch = null;
    this.status = 'IDLE';
  }
}
