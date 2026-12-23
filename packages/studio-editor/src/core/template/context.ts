// SPDX-License-Identifier: AGPL-3.0-or-later
export interface EvaluationContext {
  record: Record<string, string>;
  locale?: string;
  now?: Date;
  currentDate?: string;
}
