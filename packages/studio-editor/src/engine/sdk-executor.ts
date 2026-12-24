// SPDX-License-Identifier: AGPL-3.0-or-later
import { printerModuleError } from './printer-calls.js';
import {
  toSdkPlanActions,
  type ProtocolExecutionProgress,
  type ProtocolExecutionResult,
  type ProtocolExecutionTransport,
  type ProtocolPlan,
  type ProtocolPlanExecutor,
  type SdkPlanAction,
} from './sdk-types.js';

/** Transport contract of the WebAssembly plan executor: the editor's transport plus a release hook. */
export interface SdkExecutionTransport extends ProtocolExecutionTransport {
  disconnect(signal?: AbortSignal): Promise<void>;
}
export interface SdkReferenceTiming {
  additionalDelayMs?: number;
  unsafeDiagnosticReductionMs?: number;
}
/** A response check of a plan the printer module executes: its `ResponseValidation`. */
export type SdkResponseValidation =
  | 'any-notification'
  | 'phomemo-notification'
  | 'brother-status32'
  | 'brother-objbrnet'
  | 'brother-wifi-scan'
  | 'brother-system-report';
/** An action of a plan the printer module executes: its `ProtocolPlanAction`, each write's bytes a `Uint8Array`. */
export type SdkExecutionAction =
  | { action: 'job-boundary'; kind: 'start' | 'end' }
  | { action: 'subscribe-notifications' }
  | { action: 'command-write'; name: string; bytes: Uint8Array; atomic: boolean }
  | { action: 'raster-write'; bytes: Uint8Array; logical_chunk: number; delay_after_each_physical_write_ms: number }
  | { action: 'delay'; milliseconds: number }
  | { action: 'wait-for-response'; timeout_ms: number; fallback_delay_ms: number; validation: SdkResponseValidation };
/**
 * The plan object `executePlan` takes (the printer module's `ProtocolPlan`), which the module reads without JSON
 * text, copying each write's `Uint8Array` once (story E2-45b).
 */
export interface SdkExecutionPlan {
  protocol: string;
  source_commit: string;
  actions: SdkExecutionAction[];
}
/** Signature of `executePlan` exported by the mb-printer-wasm web and node packages. */
export type SdkExecutePlan = (
  plan: SdkExecutionPlan,
  transport: SdkExecutionTransport,
  timing: SdkReferenceTiming,
  signal: AbortSignal | null | undefined,
  onProgress?: (progress: ProtocolExecutionProgress) => void,
) => Promise<ProtocolExecutionResult>;

/** Source commit reported for plans the editor assembled itself rather than received from the SDK. */
export const EDITOR_PLAN_SOURCE = 'mb-studio';

/** Whether every write of `actions` holds its bytes as a `Uint8Array`, as the printer module's plans do. */
const byteWrites = (actions: SdkPlanAction[]): boolean =>
  actions.every((action) => !('bytes' in action) || action.bytes instanceof Uint8Array);

/**
 * The plan object the printer module executes for an editor plan (story E2-45b): its own actions when the module
 * planned it (`sdkActions`, whose writes are the module's `Uint8Array`s, passed as they are), or those of
 * `toSdkPlanActions` for a plan the editor assembled, with `EDITOR_PLAN_SOURCE` when it names no source commit. A
 * write given as an array of numbers (a plan read from plan JSON) becomes a `Uint8Array`. The module checks each
 * action as it checks plan JSON.
 */
export function toSdkPlan(plan: ProtocolPlan): SdkExecutionPlan {
  const actions = plan.sdkActions ?? toSdkPlanActions(plan);
  return {
    protocol: plan.protocol,
    source_commit: plan.sdkSourceCommit ?? EDITOR_PLAN_SOURCE,
    actions: (byteWrites(actions)
      ? actions
      : actions.map((action) =>
          'bytes' in action && !(action.bytes instanceof Uint8Array)
            ? { ...action, bytes: Uint8Array.from(action.bytes) }
            : action,
        )) as SdkExecutionAction[],
  };
}

/**
 * The plan JSON of an editor plan, each write's bytes an array of numbers.
 *
 * @deprecated The executor passes the plan object of `toSdkPlan` since story E2-45b, which the printer module reads
 * without JSON; the root entry keeps this export until the v6 major release.
 */
export function toSdkPlanJson(plan: ProtocolPlan): string {
  return JSON.stringify(toSdkPlan(plan), (_key, value: unknown) =>
    value instanceof Uint8Array ? Array.from(value) : value,
  );
}

/**
 * Adapts the SDK's WebAssembly executor to the editor's plan executor contract.
 * Connection lifetime stays with the print route, so the executor's disconnect hook is a no-op. The module gets the
 * plan object of `toSdkPlan`, with its `Uint8Array` writes (story E2-45b). A request the module refuses (its plan,
 * timing or transport limits) rejects with a `PrinterModuleError` (story E2-37).
 */
export function sdkPlanExecutor(execute: SdkExecutePlan, timing: SdkReferenceTiming = {}): ProtocolPlanExecutor {
  return async (plan, transport, progress, signal) => {
    const owned: SdkExecutionTransport = {
      payloadLimit: transport.payloadLimit,
      ...(transport.commandPayloadLimit === undefined ? {} : { commandPayloadLimit: transport.commandPayloadLimit }),
      subscribeNotifications: (abort) => transport.subscribeNotifications(abort),
      write: (bytes, abort, kind) => transport.write(bytes, abort, kind),
      waitForResponse: (timeoutMs, abort) => transport.waitForResponse(timeoutMs, abort),
      async disconnect() {},
    };
    let result: ProtocolExecutionResult;
    try {
      result = await execute(
        toSdkPlan(plan),
        owned,
        timing,
        signal,
        progress
          ? (state) =>
              progress({
                lastCompletedAction: state.lastCompletedAction,
                bytesWritten: state.bytesWritten,
                potentiallyAcceptedWrite: state.potentiallyAcceptedWrite,
              })
          : undefined,
      );
    } catch (error) {
      throw printerModuleError(error);
    }
    return {
      status: result.status,
      lastCompletedAction: result.lastCompletedAction,
      bytesWritten: result.bytesWritten,
      potentiallyAcceptedWrite: result.potentiallyAcceptedWrite,
      ...(result.errorCode ? { errorCode: result.errorCode } : {}),
      ...(result.error ? { error: result.error } : {}),
    };
  };
}
