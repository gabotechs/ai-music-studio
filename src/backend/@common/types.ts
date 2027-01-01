/**
 * Shared types for scoped Hono route factories mounted by `server.ts`.
 */
import type {
  EngineAck,
  PlayCommand,
  StopCommand,
  StudioEventName,
} from '../../@common/protocol.ts';

export interface ActiveProject {
  projectName: string;
  projectDir: string;
  dir: string;
}

export interface StudioRuntimeState {
  connected: boolean;
  playing: boolean;
  audioState: string;
  activeFile: string | null;
  localSamples: string[];
  error: string | null;
}

export interface SendCommandFn {
  (
    event: Extract<StudioEventName, 'play'>,
    payload: Omit<PlayCommand, 'id'>,
    timeoutMs?: number,
  ): Promise<EngineAck>;
  (
    event: Extract<StudioEventName, 'stop'>,
    payload: Omit<StopCommand, 'id'>,
    timeoutMs?: number,
  ): Promise<EngineAck>;
}

export type BroadcastFn = (
  event: StudioEventName,
  payload: Record<string, unknown>,
) => void;
