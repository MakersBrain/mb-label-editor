<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  /**
   * In-place editing of a text element with styled runs. The draft (text plus runs) is the source
   * of truth: typing goes to the browser and is read back by comparing texts, so styles stay on
   * the characters that kept them; line breaks, copy and paste are handled here so the browser
   * never adds its own markup, and copied characters keep their styles. The selection is published on the editor so the Inspector can style it.
   */
  import { onDestroy, onMount, untrack } from 'svelte';
  import type { TextElement, TextRun } from '../../model/model.js';
  import type { EditorStore } from '../store.svelte.js';
  import { fontStack } from '../../sources/fonts/fonts.js';
  import { textRuns } from '../../engine/editor-metadata.js';
  import {
    CHARACTER_FIELDS,
    MIXED,
    boxStylePatch,
    elementRuns,
    faceToggle,
    insertRuns,
    rangeStyle,
    replaceRange,
    resolveRun,
    sliceRuns,
    styleRange,
    withText,
    type CharacterChange,
    type CharacterStyle,
    type ResolvedStyle,
  } from '../../core/text/text-runs.js';

  let {
    editor,
    element,
    rect,
    scale,
    oncommit,
    onclose,
  }: {
    editor: EditorStore;
    element: TextElement;
    rect: { left: number; top: number; width: number; height: number };
    /** Screen pixels per millimetre. */
    scale: number;
    /** Receives the draft whenever it should reach the document. */
    oncommit: (draft: TextElement) => void;
    onclose: () => void;
  } = $props();

  let host: HTMLDivElement | undefined = $state();
  let draft: TextElement = untrack(() => structuredClone($state.snapshot(element)) as TextElement);
  let selection = { start: 0, end: draft.text.length };
  let composing = false;
  /** Escape leaves without keeping what was typed since the last commit. */
  let discarding = false;

  /** What the editor owns of the element, to tell its own commits from outside changes. */
  const owned = (item: TextElement) =>
    JSON.stringify([item.text, item.runs ?? null, ...CHARACTER_FIELDS.map((field) => item[field] ?? null)]);
  /** The element as this editor last saw it in the document. */
  let base = owned(draft);
  function commit() {
    if (discarding) return;
    base = owned(draft);
    oncommit(draft);
  }
  // A change from elsewhere while editing (the Inspector's Text field, undo) replaces the draft,
  // so a later commit cannot put the old text back.
  $effect(() => {
    const current = owned(element);
    if (current === base) return;
    untrack(() => {
      base = current;
      draft = structuredClone($state.snapshot(element)) as TextElement;
      const length = draft.text.length;
      const { start, end } = selection;
      render();
      setSelection(Math.min(start, length), Math.min(end, length));
      publish();
    });
  });
  // Zooming while editing resizes the text with the canvas.
  let shownScale = untrack(() => scale);
  $effect(() => {
    if (scale === shownScale) return;
    shownScale = scale;
    untrack(() => {
      const { start, end } = selection;
      render();
      setSelection(start, end);
    });
  });

  const wraps = $derived(element.overflow === 'word-wrap' || element.overflow === 'auto-height');
  const align = $derived(element.horizontalAlign);
  const lineHeight = $derived(element.lineHeight ?? 1.2);

  function css(style: ResolvedStyle): string {
    return [
      `font-family:${fontStack(style.fontFamily)}`,
      `font-weight:${style.fontWeight}`,
      `font-size:${style.fontSize * scale}px`,
      `letter-spacing:${style.letterSpacing * scale}px`,
      `font-style:${style.fontStyle}`,
      `text-decoration:${style.underline ? 'underline' : 'none'}`,
      `color:${style.color ?? 'black'}`,
    ].join(';');
  }

  /**
   * Rebuilds the editable content from the draft. The host has no Svelte-rendered children: its
   * content belongs to the browser's editing and to this function alone.
   */
  function render() {
    if (!host) return;
    const nodes: Node[] = [];
    for (const run of elementRuns(draft)) {
      if (!run.text) continue;
      const span = document.createElement('span');
      span.dataset.run = '';
      span.setAttribute('style', css(resolveRun(draft, run)));
      span.textContent = run.text;
      nodes.push(span);
    }
    // A trailing line break only shows with something after it.
    if (!draft.text || draft.text.endsWith('\n')) {
      const end = document.createElement('br');
      end.dataset.end = '';
      nodes.push(end);
    }
    // eslint-disable-next-line svelte/no-dom-manipulating -- see above: Svelte renders nothing in here
    host.replaceChildren(...nodes);
  }
  /** Whether the content still has exactly one span per run, holding the run's text. */
  function matchesDraft(): boolean {
    if (!host) return false;
    const runs = elementRuns(draft).filter((run) => run.text);
    const spans = [...host.childNodes].filter((node) => !(node instanceof HTMLElement && 'end' in node.dataset));
    return (
      spans.length === runs.length &&
      spans.every(
        (node, index) => node instanceof HTMLElement && 'run' in node.dataset && node.textContent === runs[index].text,
      )
    );
  }
  /** The plain text the person sees, line breaks included. */
  function contentText(): string {
    if (!host) return '';
    let text = '';
    const walk = (node: Node, first: boolean) => {
      if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? '';
      else if (node instanceof HTMLBRElement) {
        if (!('end' in node.dataset)) text += '\n';
      } else if (node instanceof HTMLElement) {
        if (!first && /^(DIV|P)$/.test(node.tagName)) text += '\n';
        node.childNodes.forEach((child, index) => walk(child, index === 0));
      }
    };
    host.childNodes.forEach((child, index) => walk(child, index === 0));
    return text;
  }
  /** Characters before a DOM position, counted like `contentText`. */
  function offsetOf(container: Node, offset: number): number {
    if (!host) return 0;
    const range = document.createRange();
    range.selectNodeContents(host);
    range.setEnd(container, offset);
    const fragment = range.cloneContents();
    let count = 0;
    const walk = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) count += node.textContent?.length ?? 0;
      else if (node instanceof HTMLBRElement) count += 'end' in node.dataset ? 0 : 1;
      else node.childNodes.forEach(walk);
    };
    fragment.childNodes.forEach(walk);
    return count;
  }
  function readSelection(): { start: number; end: number } | undefined {
    const current = window.getSelection();
    if (!host || !current?.rangeCount) return undefined;
    const range = current.getRangeAt(0);
    if (!host.contains(range.startContainer) || !host.contains(range.endContainer)) return undefined;
    const start = offsetOf(range.startContainer, range.startOffset);
    const end = offsetOf(range.endContainer, range.endOffset);
    return { start: Math.min(start, end), end: Math.max(start, end) };
  }
  function position(at: number): { node: Node; offset: number } {
    let left = at;
    for (const span of host?.querySelectorAll<HTMLElement>('[data-run]') ?? []) {
      const node = span.firstChild ?? span;
      const length = span.textContent?.length ?? 0;
      if (left <= length) return { node, offset: left };
      left -= length;
    }
    return { node: host!, offset: host?.childNodes.length ?? 0 };
  }
  function setSelection(start: number, end: number) {
    const current = window.getSelection();
    if (!host || !current) return;
    const from = position(start);
    const to = position(end);
    const range = document.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    current.removeAllRanges();
    current.addRange(range);
    selection = { start, end };
  }
  function publish() {
    editor.textEdit = { id: draft.id, element: draft, start: selection.start, end: selection.end, apply };
  }
  function replace(next: Pick<TextElement, 'text' | 'runs'>, caret: number) {
    draft = { ...draft, text: next.text, runs: next.runs };
    render();
    setSelection(caret, caret);
    publish();
  }

  /**
   * Character settings for the selection. With only a caret they apply to the whole box, the way
   * a selected text frame is styled; the editor keeps no pending style for the next keystroke.
   */
  function apply(change: CharacterChange) {
    // `selectionchange` arrives after the keystroke that moved it; read the live selection when
    // it is still in the text (from the Inspector it is not, and the stored one stands).
    selection = readSelection() ?? selection;
    const { start, end } = selection;
    if (end > start) {
      // A range keeps explicit values so "not italic" stays not italic in an italic box.
      const explicit = (style: CharacterStyle): CharacterStyle => ({
        ...style,
        ...('fontStyle' in style && style.fontStyle === undefined ? { fontStyle: 'normal' as const } : {}),
        ...('underline' in style && style.underline === undefined ? { underline: false } : {}),
      });
      draft = {
        ...draft,
        runs: styleRange(
          draft,
          start,
          end,
          typeof change === 'function' ? (run) => explicit(change(run)) : explicit(change),
        ),
      };
    } else if (typeof change === 'function' && draft.runs?.length)
      // Worked out per run: every run changes only what the change is about.
      draft = { ...draft, runs: styleRange(draft, 0, draft.text.length, change) };
    else {
      const style = typeof change === 'function' ? change(resolveRun(draft, {})) : change;
      draft = { ...draft, ...boxStylePatch(draft, style) } as TextElement;
    }
    render();
    setSelection(start, end);
    commit();
    publish();
  }
  function toggle(kind: 'bold' | 'italic' | 'underline') {
    selection = readSelection() ?? selection;
    const current = rangeStyle(draft, selection.start, selection.end);
    if (kind === 'underline') return apply({ underline: current.underline !== true ? true : undefined });
    const on =
      kind === 'bold' ? !(current.fontWeight !== MIXED && current.fontWeight >= 600) : current.fontStyle !== 'italic';
    apply(faceToggle(kind, on, editor.document.fonts));
  }

  function beforeInput(event: InputEvent) {
    const range = readSelection() ?? selection;
    if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
      event.preventDefault();
      replace(replaceRange(draft, range.start, range.end, '\n'), range.start + 1);
    } else if (event.inputType === 'insertFromPaste' || event.inputType === 'insertFromDrop') {
      event.preventDefault();
      // Text from elsewhere arrives plain and takes the style where it lands.
      const text = (event.dataTransfer?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n');
      replace(replaceRange(draft, range.start, range.end, text), range.start + text.length);
    }
  }
  /**
   * Copied characters keep their styles between text boxes: the clipboard carries the runs beside
   * the plain text, in a type of its own and in HTML (which survives where custom types do not).
   * Other programs see only the text.
   */
  const RUNS_TYPE = 'application/x-makersbrain-runs+json';
  function copy(event: ClipboardEvent, cut: boolean) {
    const { start, end } = readSelection() ?? selection;
    if (end <= start || !event.clipboardData) return;
    event.preventDefault();
    const text = draft.text.slice(start, end);
    const payload = JSON.stringify({ text, runs: sliceRuns(draft, start, end) });
    event.clipboardData.setData('text/plain', text);
    event.clipboardData.setData(RUNS_TYPE, payload);
    const html = document.createElement('span');
    html.dataset.makersbrainRuns = payload;
    html.textContent = text;
    event.clipboardData.setData('text/html', html.outerHTML);
    if (cut) replace(replaceRange(draft, start, end, ''), start);
  }
  /** Runs copied from a text box, when the clipboard's plain text is still what was copied. */
  function copiedRuns(data: DataTransfer): TextRun[] | undefined {
    const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
    let payload = data.getData(RUNS_TYPE);
    if (!payload) {
      const html = new DOMParser().parseFromString(data.getData('text/html'), 'text/html');
      payload = html.querySelector<HTMLElement>('[data-makersbrain-runs]')?.dataset.makersbrainRuns ?? '';
    }
    try {
      const value = JSON.parse(payload) as { text?: unknown; runs?: unknown };
      if (value.text !== text || !Array.isArray(value.runs)) return undefined;
      const runs = textRuns(value.runs);
      if (!runs || runs.map((run) => run.text).join('') !== text) return undefined;
      // A face this label does not have is matched again by family and weight.
      const fonts = new Set(editor.document.fonts.map((font) => font.id));
      return runs.map(({ fontResourceId, ...run }) =>
        fontResourceId && fonts.has(fontResourceId) ? { ...run, fontResourceId } : run,
      );
    } catch {
      return undefined;
    }
  }
  function paste(event: ClipboardEvent) {
    const runs = event.clipboardData && copiedRuns(event.clipboardData);
    if (!runs) return; // plain text: handled as an input, taking the style where it lands
    event.preventDefault();
    const { start, end } = readSelection() ?? selection;
    const length = runs.reduce((sum, run) => sum + run.text.length, 0);
    replace(insertRuns(draft, start, end, runs), start + length);
  }

  function input() {
    if (composing) return;
    const text = contentText();
    if (text !== draft.text) {
      const caret = readSelection()?.end ?? text.length;
      draft = { ...draft, ...withText(draft, text, caret) };
      if (!matchesDraft()) {
        render();
        setSelection(caret, caret);
      } else selection = { start: caret, end: caret };
    }
    publish();
  }
  function keydown(event: KeyboardEvent) {
    const modifier = event.ctrlKey || event.metaKey;
    if (event.key === 'Escape') {
      event.preventDefault();
      discarding = true;
      onclose();
    } else if (event.key === 'Enter' && modifier) {
      event.preventDefault();
      commit();
      onclose();
    } else if (modifier && !event.altKey && ['b', 'i', 'u'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      toggle(({ b: 'bold', i: 'italic', u: 'underline' } as const)[event.key.toLowerCase() as 'b' | 'i' | 'u']);
    }
    // Keys stay with the text: the canvas must not move or delete the element meanwhile.
    event.stopPropagation();
  }
  function selectionChange() {
    const range = readSelection();
    if (!range || (range.start === selection.start && range.end === selection.end)) return;
    selection = range;
    publish();
  }

  onMount(() => {
    render();
    host?.focus();
    setSelection(0, draft.text.length);
    publish();
    document.addEventListener('selectionchange', selectionChange);
  });
  onDestroy(() => {
    document.removeEventListener('selectionchange', selectionChange);
    if (editor.textEdit?.id === draft.id) editor.textEdit = undefined;
  });
</script>

<div
  bind:this={host}
  class="inline-edit rich"
  role="textbox"
  aria-multiline="true"
  aria-label="Edit text"
  tabindex="0"
  contenteditable="true"
  spellcheck="false"
  style={`left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;min-height:${rect.height}px;text-align:${align};line-height:${lineHeight};white-space:${wraps ? 'pre-wrap' : 'pre'};overflow-wrap:${wraps ? 'anywhere' : 'normal'}`}
  onbeforeinput={beforeInput}
  oncopy={(event) => copy(event, false)}
  oncut={(event) => copy(event, true)}
  onpaste={paste}
  oninput={input}
  oncompositionstart={() => (composing = true)}
  oncompositionend={() => {
    composing = false;
    input();
  }}
  onkeydown={keydown}
  onblur={commit}
></div>

<style>
  .inline-edit {
    position: absolute;
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    border: 1px solid var(--mble-primary);
    background: var(--mble-paper);
    color: var(--mble-ink);
    outline: none;
    overflow: visible;
    pointer-events: auto;
    z-index: calc(var(--mble-z-canvas-chrome) + 3);
  }
</style>
