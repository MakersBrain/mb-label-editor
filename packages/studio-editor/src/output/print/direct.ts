// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  PrinterDefinition,
  PrinterSdk,
  PrinterStatus,
  ProtocolExecutionProgress,
  ProtocolExecutionTransport,
  ProtocolPlan,
} from '../../engine/sdk-types.js';
import {
  validateContinuousPrintOptions,
  type PrintRequest,
  type PrintProgress,
  type PrintResult,
  type PrintRoute,
} from '../print-types.js';
import type { LabelDocument } from '../../model/model.js';
import type { JobJournal } from '../jobs.js';
import { assertDocumentReadyForOutput } from '../continuous-media.js';
import { batchJobs } from '../../engine/batch-jobs.js';
import { toSdkDocument } from '../../engine/sdk-document.js';
import { printLock, sharedOutput } from './print-lock.js';

export interface DirectTransport {
  readonly kind: 'bluetooth' | 'usb' | 'serial';
  readonly physicalWriteLimit?: number;
  readonly commandWriteLimit?: number;
  readonly negotiatedAttMtu?: number;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  write(data: Uint8Array, signal?: AbortSignal): Promise<void>;
  subscribe(channel: string, signal?: AbortSignal): Promise<void>;
  waitResponse(channel: string, timeoutMs: number, validation?: string, signal?: AbortSignal): Promise<Uint8Array>;
}
/** Checks every document of a batch, so that one the printer cannot take stops it before the first prints. */
function assertPrintable(request: Parameters<NonNullable<PrintRoute['batchJobs']>>[0]) {
  request.documents.forEach((document) => {
    assertDocumentReadyForOutput(document);
    validateContinuousPrintOptions(document, request.printer, request.continuous);
  });
}

export class DirectPrintRoute implements PrintRoute {
  readonly supportsNativeBatch = true;
  readonly id: string;
  readonly label: string;
  private retryProhibited = false;
  private transport?: DirectTransport;
  private operationTail: Promise<void> = Promise.resolve();
  constructor(
    private sdk: PrinterSdk,
    private transportFactory: () => Promise<DirectTransport>,
    private kind: 'bluetooth' | 'usb' | 'serial',
    private supported: () => boolean = () => true,
    private journal?: JobJournal,
  ) {
    this.id = `web-${kind}`;
    this.label = kind === 'serial' ? 'Bluetooth SPP (Web Serial)' : `Web ${kind === 'bluetooth' ? 'Bluetooth' : 'USB'}`;
  }
  get connected() {
    return this.transport !== undefined;
  }
  isSupported() {
    return globalThis.isSecureContext === true && this.supported();
  }
  /** Keep complete SDK plans and connection changes exclusive on the shared transport. */
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationTail.then(operation);
    // A failed operation must not prevent subsequent explicit operations.
    this.operationTail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  connect(options?: { signal?: AbortSignal }): Promise<void> {
    return this.exclusive(() => this.connectExclusive(options));
  }
  private async connectExclusive(options?: { signal?: AbortSignal }) {
    if (options?.signal?.aborted) throw abortError();
    if (this.transport) return;
    const candidate = await this.transportFactory();
    try {
      await abortable(candidate.connect(), options?.signal);
      this.transport = candidate;
    } catch (error) {
      try {
        await candidate.disconnect();
      } catch {
        /* connection never became usable */
      }
      throw error;
    }
  }
  disconnect(): Promise<void> {
    return this.exclusive(() => this.disconnectExclusive());
  }
  private async disconnectExclusive() {
    const transport = this.transport;
    this.transport = undefined;
    if (transport) await transport.disconnect();
  }
  print(request: PrintRequest): Promise<PrintResult> {
    return this.exclusive(() => sharedOutput(() => this.printExclusive(request)));
  }
  /** One reviewed document on an already connected, journal-free route. */
  printLocked(request: PrintRequest, lock: Lock): Promise<PrintResult> {
    if (lock.name !== printLock || lock.mode !== 'exclusive' || this.journal || !this.connected)
      throw new Error('Missing private print session.');
    return this.exclusive(() => this.printExclusive(request));
  }
  private async printExclusive(request: PrintRequest): Promise<PrintResult> {
    if (request.signal?.aborted) return { outcome: 'cancelled-before-send', bytesSent: 0, lastCompletedAction: -1 };
    assertDocumentReadyForOutput(request.document);
    validateContinuousPrintOptions(request.document, request.printer, request.continuous);
    return await this.executePrint(
      request.document,
      request.printer,
      () => ({
        kind: 'direct-print',
        request: {
          document: toSdkDocument(request.document),
          printerId: request.printer.id,
          copies: request.copies,
          density: request.density,
          continuous: request.continuous,
        },
      }),
      // Only GATT needs reference pacing; serial and bulk endpoints stream. Rendered and planned in the engine worker
      // where the SDK can (story E2-45a), which the signal stops before the plan step.
      () => {
        const options = {
          copies: request.copies,
          density: request.density,
          streaming: this.kind !== 'bluetooth',
          lzo: request.compressRaster,
          continuous: request.continuous,
        };
        return this.sdk.planPrint
          ? this.sdk.planPrint({ documents: [request.document] }, request.printer, options, { signal: request.signal })
          : this.sdk.plan(request.document, request.printer, { ...options, record: request.record });
      },
      request.signal,
      (progress) => request.onProgress?.(progress),
    );
  }

  /** This route plans in the browser, where the pages of one job may only total so many dots. */
  batchJobs(request: Parameters<NonNullable<PrintRoute['batchJobs']>>[0]): LabelDocument[][] {
    assertPrintable(request);
    return batchJobs(request.documents, request.printer, request.copies);
  }
  printBatch(request: Parameters<NonNullable<PrintRoute['printBatch']>>[0]): Promise<PrintResult> {
    return this.exclusive(() => sharedOutput(() => this.printBatchExclusive(request)));
  }
  private async printBatchExclusive(
    request: Parameters<NonNullable<PrintRoute['printBatch']>>[0],
  ): Promise<PrintResult> {
    if (request.signal?.aborted) return { outcome: 'cancelled-before-send', bytesSent: 0, lastCompletedAction: -1 };
    if (!request.documents.length)
      return {
        outcome: 'failed',
        bytesSent: 0,
        lastCompletedAction: -1,
        error: 'Batch printing requires at least one document.',
      };
    assertPrintable(request);
    if (!this.sdk.planBatch && !this.sdk.planPrint)
      return {
        outcome: 'failed',
        bytesSent: 0,
        lastCompletedAction: -1,
        error: 'The installed printer SDK does not support native batch jobs.',
      };
    return await this.executePrint(
      request.documents[0],
      request.printer,
      () => ({
        kind: 'direct-print-batch',
        request: {
          documents: request.documents.map(toSdkDocument),
          printerId: request.printer.id,
          copies: request.copies,
          continuous: request.continuous,
        },
      }),
      () => {
        const options = {
          copies: request.copies,
          streaming: this.kind !== 'bluetooth',
          continuous: request.continuous,
        };
        return this.sdk.planPrint
          ? this.sdk.planPrint(
              { documents: request.documents },
              request.printer,
              { ...options, batch: true },
              {
                signal: request.signal,
              },
            )
          : this.sdk.planBatch!(request.documents, request.printer, options);
      },
      request.signal,
      (current, plan, state) => {
        const startedPages = (plan.sdkActions ?? [])
          .slice(0, state.lastCompletedAction + 1)
          .filter((item) => item.action === 'command-write' && item.name === 'ESC i z print information').length;
        const page = Math.max(0, startedPages - 1);
        const copies = Math.max(1, request.copies);
        const item = Math.min(request.documents.length - 1, Math.floor(page / copies));
        const copy = page % copies;
        request.onProgress?.({ item, items: request.documents.length, copy, copies: request.copies, current });
      },
    );
  }
  /** Called only inside an exclusive public operation; never enqueue from here. */
  private async executePrint(
    document: LabelDocument,
    printer: PrinterDefinition,
    details: () => unknown,
    planFactory: () => Promise<ProtocolPlan>,
    signal?: AbortSignal,
    onProgress?: (progress: PrintProgress, plan: ProtocolPlan, state: ProtocolExecutionProgress) => void,
  ): Promise<PrintResult> {
    if (this.retryProhibited)
      return {
        outcome: 'failed',
        bytesSent: 0,
        lastCompletedAction: -1,
        error:
          'Automatic retry is prohibited after an ambiguous direct-print outcome. Inspect the printer and start a new explicit job.',
      };
    const persisted = await this.journal?.begin(document, this.id, undefined, details());
    let transport: DirectTransport | undefined;
    let transient = false;
    let bytesSent = 0;
    let lastCompletedAction = -1;
    let potentiallyAccepted = false;
    const finish = async (result: PrintResult) => {
      if (persisted) await this.journal?.finish(persisted, result);
      if (result.outcome === 'outcome-unknown' || result.outcome === 'cancelled-partial') this.retryProhibited = true;
      return result;
    };
    try {
      let plan: ProtocolPlan;
      try {
        plan = await planFactory();
      } catch (error) {
        // Stopped while it rendered: nothing was sent, as when it is stopped right after the plan.
        if (signal?.aborted) return await finish({ outcome: 'cancelled-before-send', bytesSent, lastCompletedAction });
        throw error;
      }
      if (!this.sdk.executePlan) throw new Error('The installed printer SDK cannot execute browser print plans.');
      transport = this.transport;
      if (!transport) {
        transport = await this.transportFactory();
        transient = true;
      }
      preflightPlan(plan, transport);
      if (signal?.aborted) return await finish({ outcome: 'cancelled-before-send', bytesSent, lastCompletedAction });
      if (transient) await abortable(transport.connect(), signal);
      let printerErrors: string[] = [];
      const executionTransport = adaptTransport(transport, plan, undefined, async (reply) => {
        printerErrors = await this.stoppingErrors(printer, reply);
        // Ends the plan here: what follows the reply is the label.
        if (printerErrors.length) throw new Error(`The printer reports: ${printerErrors.join(', ')}.`);
      });
      const report = (state: ProtocolExecutionProgress) => {
        bytesSent = state.bytesWritten;
        lastCompletedAction = state.lastCompletedAction;
        potentiallyAccepted = state.potentiallyAcceptedWrite;
        const action = plan.actions[state.lastCompletedAction];
        const progress = {
          action: state.lastCompletedAction + 1,
          actions: plan.actions.length,
          bytesSent,
          totalBytes: plan.totalBytes,
          phase: action?.type ?? 'unknown',
        };
        onProgress?.(progress, plan, state);
        if (persisted) void this.journal?.progress(persisted, progress);
      };
      const execution = await this.sdk.executePlan(plan, executionTransport, report, signal);
      bytesSent = execution.bytesWritten;
      lastCompletedAction = execution.lastCompletedAction;
      potentiallyAccepted = execution.potentiallyAcceptedWrite;
      if (printerErrors.length) {
        // Only commands went out before the first reply. Copies ask again each, after the labels before them.
        const printed = plan.actions
          .slice(0, lastCompletedAction + 1)
          .some((action) => action.type === 'write' && action.chunkable);
        return await finish({
          outcome: printed ? 'outcome-unknown' : 'failed',
          bytesSent,
          lastCompletedAction,
          error: `The printer reports: ${printerErrors.join(', ')}. ${printed ? 'Check which copies were printed.' : 'This job was not printed.'}`,
          printerErrors,
        });
      }
      const outcome =
        execution.status === 'outcome-unknown' && signal?.aborted
          ? 'cancelled-partial'
          : execution.status === 'cancelled-before-send' && execution.error && !signal?.aborted
            ? 'failed'
            : execution.status;
      return await finish({
        outcome,
        bytesSent,
        lastCompletedAction,
        ...(execution.error ? { error: execution.error } : {}),
      });
    } catch (error) {
      const aborted = signal?.aborted;
      const result: PrintResult = {
        outcome: potentiallyAccepted
          ? aborted
            ? 'cancelled-partial'
            : 'outcome-unknown'
          : aborted
            ? 'cancelled-before-send'
            : 'failed',
        bytesSent,
        lastCompletedAction,
        error: error instanceof Error ? error.message : String(error),
      };
      return await finish(result);
    } finally {
      if (transient)
        try {
          await transport?.disconnect();
        } catch {
          /* connection may already be gone */
        }
    }
  }
  /** The errors of a Brother status reply that keep the printer from printing until someone sees to it. */
  private async stoppingErrors(printer: PrinterDefinition, reply: Uint8Array): Promise<string[]> {
    const status = await this.sdk.parseStatus?.(printer, [reply]);
    return status?.errors.filter((error) => !passingErrors.has(error)) ?? [];
  }
  /** Runs the SDK's status-only plan and decodes the reply. Brother printers report media width, type, and errors. */
  queryStatus(printer: PrinterDefinition, options?: { signal?: AbortSignal }): Promise<PrinterStatus> {
    return this.exclusive(() => sharedOutput(() => this.queryStatusExclusive(printer, options)));
  }
  private async queryStatusExclusive(
    printer: PrinterDefinition,
    options?: { signal?: AbortSignal },
  ): Promise<PrinterStatus> {
    if (options?.signal?.aborted) throw abortError();
    if (!this.sdk.statusPlan || !this.sdk.parseStatus)
      throw new Error('The installed printer SDK cannot query printer status.');
    if (!this.sdk.executePlan) throw new Error('The installed printer SDK cannot execute browser status plans.');
    const plan = await this.sdk.statusPlan(printer);
    const transport = this.transport ?? (await this.transportFactory());
    const transient = transport !== this.transport;
    try {
      preflightPlan(plan, transport);
      if (transient) await abortable(transport.connect(), options?.signal);
      const captured: Uint8Array[] = [];
      const result = await this.sdk.executePlan(
        plan,
        adaptTransport(transport, plan, captured),
        undefined,
        options?.signal,
      );
      if (result.status !== 'completed') throw new Error(result.error ?? `Printer status query ${result.status}.`);
      if (!captured.length) throw new Error('The printer did not return a status reply.');
      return await this.sdk.parseStatus(printer, captured);
    } finally {
      if (transient)
        try {
          await transport.disconnect();
        } catch {
          /* connection may already be gone */
        }
    }
  }
}

export function preflightPlan(plan: ProtocolPlan, transport: DirectTransport) {
  const mtuPayload = transport.negotiatedAttMtu === undefined ? Infinity : transport.negotiatedAttMtu - 3;
  const cap = Math.min(transport.physicalWriteLimit ?? Infinity, mtuPayload);
  const commandCap = transport.commandWriteLimit ?? cap;
  if (!Number.isSafeInteger(cap) || cap <= 0) throw new Error('The transport has no safe, finite physical write cap.');
  if (!Number.isSafeInteger(commandCap) || commandCap <= 0)
    throw new Error('The transport has no safe, finite command write cap.');
  for (const [index, action] of plan.actions.entries()) {
    if (action.type !== 'write') continue;
    if (!Number.isSafeInteger(action.logicalChunkSize) || action.logicalChunkSize <= 0)
      throw new Error(`Action ${index} has an unsafe logical chunk size.`);
    if ((action.atomic || !action.chunkable) && action.data.length > Math.min(commandCap, action.logicalChunkSize))
      throw new Error(
        `Atomic command ${index} (${action.data.length} bytes) exceeds the safe transport cap before connection.`,
      );
  }
}
const isNotificationUnavailable = (error: unknown) =>
  error instanceof Error &&
  ('code' in error
    ? (error as Error & { code?: string }).code === 'notification-unavailable'
    : /notification.*unavailable/i.test(error.message));
const isResponseTimeout = (error: unknown) =>
  error instanceof Error &&
  ('code' in error
    ? (error as Error & { code?: string }).code === 'response-timeout'
    : /response.*timed out|no (status|notification)/i.test(error.message));
/** Errors that pass without anyone at the printer: it is busy with earlier labels, or lost part of an earlier job. */
const passingErrors = new Set(['unit in use', 'expansion buffer full', 'transmission error']);
/** The 32-byte Brother status frames in what a transport read, or none if it holds anything else. */
function brotherFrames(bytes: Uint8Array): Uint8Array[] {
  const frames = Array.from({ length: Math.ceil(bytes.length / 32) }, (_, index) =>
    bytes.slice(index * 32, (index + 1) * 32),
  );
  const complete = (frame: Uint8Array) =>
    frame.length === 32 && frame[0] === 0x80 && frame[1] === 0x20 && frame[2] === 0x42;
  return frames.every(complete) ? frames : [];
}
/**
 * The printer's reply to the status request just sent. A Brother printer also reports each label it prints, and on a
 * connection kept open the reports of the last job are still unread, so the frames of every other type are passed over.
 * Without a reply in time, the last report stands in for it.
 */
async function brotherReply(transport: DirectTransport, timeoutMs: number, signal?: AbortSignal): Promise<Uint8Array> {
  const deadline = performance.now() + timeoutMs;
  let last: Uint8Array | undefined;
  for (;;) {
    const remaining = deadline - performance.now();
    if (last && remaining <= 0) return last;
    try {
      const bytes = await transport.waitResponse('printer', Math.max(1, remaining), 'brother-status32', signal);
      const frames = brotherFrames(bytes);
      // Anything else is the executor's to refuse.
      if (!frames.length) return bytes;
      // Byte 18 is the type of a frame: 0 answers a status request.
      const reply = frames.filter((frame) => frame[18] === 0).pop();
      if (reply) return reply;
      last = frames[frames.length - 1];
    } catch (error) {
      if (last && isResponseTimeout(error)) return last;
      throw error;
    }
  }
}
function adaptTransport(
  transport: DirectTransport,
  plan: ProtocolPlan,
  captured?: Uint8Array[],
  onBrotherStatus?: (reply: Uint8Array) => Promise<void>,
): ProtocolExecutionTransport {
  const payloadLimit = Math.min(
    transport.physicalWriteLimit ?? Infinity,
    transport.negotiatedAttMtu === undefined ? Infinity : transport.negotiatedAttMtu - 3,
  );
  const validations = plan.actions.flatMap((action) => (action.type === 'wait-response' ? [action.validate] : []));
  return {
    payloadLimit,
    commandPayloadLimit: transport.commandWriteLimit ?? payloadLimit,
    async subscribeNotifications(signal) {
      try {
        await transport.subscribe('printer', signal);
        return true;
      } catch (error) {
        if (isNotificationUnavailable(error)) return false;
        throw error;
      }
    },
    write: (bytes, signal) => transport.write(bytes, signal),
    async waitForResponse(timeoutMs, signal) {
      const validation = validations.shift();
      const brother = validation === 'brother-status32';
      let bytes: Uint8Array;
      try {
        bytes = brother
          ? await brotherReply(transport, timeoutMs, signal)
          : await transport.waitResponse('printer', timeoutMs, validation, signal);
      } catch (error) {
        if (isNotificationUnavailable(error)) return { kind: 'unavailable' };
        if (isResponseTimeout(error)) return { kind: 'timeout' };
        throw error;
      }
      captured?.push(bytes);
      if (brother && brotherFrames(bytes).length) await onBrotherStatus?.(bytes);
      return { kind: 'response', bytes };
    },
  };
}
const abortError = () => new DOMException('Print cancelled.', 'AbortError');
async function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) throw abortError();
  return await Promise.race([
    promise,
    new Promise<T>((_, reject) => signal.addEventListener('abort', () => reject(abortError()), { once: true })),
  ]);
}
