// SPDX-License-Identifier: AGPL-3.0-or-later
import { tr } from '../../locale.js';
import {
  DirectPrintRoute,
  WebBluetoothTransport,
  WebSerialTransport,
  WebUsbTransport,
  preflightPlan,
  printLock,
  type PrinterDefinition,
  type PrinterSdk,
  type PrintOutcome,
} from '@makersbrain/studio-editor';
import { labels } from './counts.js';
import type { Preview } from './preview.js';

export type Method = 'bluetooth' | 'serial' | 'usb';
export function createSession(sdk: PrinterSdk, printer: PrinterDefinition, method: Method) {
  const transport =
    method === 'bluetooth'
      ? new WebBluetoothTransport({
          service: '0000ff00-0000-1000-8000-00805f9b34fb',
          writeCharacteristic: '0000ff02-0000-1000-8000-00805f9b34fb',
          notifyCharacteristic: '0000ff03-0000-1000-8000-00805f9b34fb',
          flowControl: printer.bleFlowControl,
          physicalWriteLimit: 20,
        })
      : method === 'serial'
        ? new WebSerialTransport()
        : new WebUsbTransport({ filters: [{ classCode: 7 }] });
  // No journal, no probe writes, no automatic reconnect or route fallback.
  const route = new DirectPrintRoute(sdk, async () => transport, method);
  return {
    route,
    method,
    printer,
    async check(job: Preview) {
      preflightPlan(
        await sdk.plan(job.document, printer, { copies: job.copies, streaming: method !== 'bluetooth' }),
        transport,
      );
    },
  };
}
export type Session = ReturnType<typeof createSession>;
export interface Recovery {
  id: string;
  method: Method;
  rows: { row: number; copies: number; state: PrintOutcome | 'pending' | 'unsent' }[];
}
const key = 'makersbrain.sheets.interrupted.v1';
export function interrupted(): Recovery | undefined {
  const raw = localStorage.getItem(key);
  if (!raw) return;
  const data = JSON.parse(raw);
  if (
    !data ||
    typeof data.id !== 'string' ||
    !Array.isArray(data.rows) ||
    !data.rows.every((r: Recovery['rows'][number]) => Number.isSafeInteger(r.row) && Number.isSafeInteger(r.copies))
  )
    throw new Error('Invalid recovery');
  return data;
}
export async function inspectDone(id: string) {
  return navigator.locks.request(printLock, { ifAvailable: true }, (lock) => {
    if (!lock) return false;
    if (interrupted()?.id === id) localStorage.removeItem(key);
    return !interrupted();
  });
}

export async function printReviewed(
  session: Session,
  jobs: Preview[],
  signal: AbortSignal,
  progress: (row: number, finished: number) => void,
) {
  return navigator.locks.request(printLock, { ifAvailable: true }, async (lock) => {
    if (!lock)
      return tr(
        'Another print job is in progress. Try again later.',
        'Une autre impression est en cours. Réessayez plus tard.',
      );
    if (interrupted())
      return tr('Check the last print job before continuing.', 'Vérifiez le dernier envoi avant de continuer.');
    if (!jobs.length || !session.route.connected)
      return tr('Connect the printer and check the labels.', 'Connectez l’imprimante et vérifiez les étiquettes.');
    for (const job of jobs) {
      if (signal.aborted) return tr('Cancelled before sending.', 'Annulé avant envoi.');
      if (job.printIssue) return job.printIssue;
      try {
        await session.check(job);
      } catch {
        return tr(
          `Cannot print row ${job.row}. Check the template and connection.`,
          `Impression impossible pour la ligne ${job.row}. Vérifiez le modèle et la connexion.`,
        );
      }
    }
    const run: Recovery = {
      id: crypto.randomUUID(),
      method: session.method,
      rows: jobs.map(({ row, copies }) => ({ row, copies, state: 'unsent' })),
    };
    const save = () => localStorage.setItem(key, JSON.stringify(run));
    let finished = 0;
    for (const [i, job] of jobs.entries()) {
      if (signal.aborted)
        return tr(
          'Printing cancelled. Check the labels already printed.',
          'Envoi annulé. Vérifiez les étiquettes déjà sorties.',
        );
      const entry = run.rows[i];
      entry.state = 'pending';
      save();
      progress(job.row, finished);
      try {
        const result = await session.route.printLocked(
          { printer: session.printer, document: job.document, copies: job.copies, signal },
          lock,
        );
        entry.state = result.outcome;
      } catch {
        entry.state = 'outcome-unknown';
      }
      save();
      if (entry.state !== 'completed')
        return tr(
          `Stopped at row ${job.row}. Check the printer before resuming.`,
          `Arrêt à la ligne ${job.row}. Vérifiez l’imprimante avant toute reprise.`,
        );
      finished += job.copies;
      progress(job.row, finished);
    }
    localStorage.removeItem(key);
    return tr(
      `Sent ${labels(finished)}. Check the printed labels.`,
      `Envoi terminé · ${labels(finished)}. Vérifiez la sortie papier.`,
    );
  });
}
