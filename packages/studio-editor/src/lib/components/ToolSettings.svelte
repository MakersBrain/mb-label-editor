<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import type { EditorStore } from '../store.svelte.js';
  import { joinPathElements, patchElement, pathOperation, updateGeneratedPath } from '../../core/commands.js';
  import { rebasePathCommands } from '../../core/geometry/path-operations.js';
  import Icon from './Icon.svelte';
  let { editor }: { editor: EditorStore } = $props();
  const number = (value: string) => Number(value);
  const selectedGenerated = $derived(
    editor.selectedElements.length === 1 &&
      editor.selectedElements[0].type === 'path' &&
      editor.selectedElements[0].generator
      ? editor.selectedElements[0]
      : undefined,
  );
  const selectedNodePath = $derived(
    editor.tool === 'nodes' && editor.selectedElements.length === 1 && editor.selectedElements[0].type === 'path'
      ? editor.selectedElements[0]
      : undefined,
  );
  const selectedPaths = $derived(
    editor.tool === 'nodes' ? editor.selectedElements.filter((item) => item.type === 'path') : [],
  );
  const selectedNodeCommand = $derived.by(() => {
    const key = [...editor.nodeSelection.keys][0];
    return key ? Number(key.split(':', 1)[0]) : undefined;
  });
  const selectedNodeOffset = $derived.by(() => {
    const key = [...editor.nodeSelection.keys][0];
    return key ? Number(key.split(':')[1]) : undefined;
  });
  const selectedNodePoint = $derived.by(() => {
    if (!selectedNodePath || selectedNodeCommand === undefined || selectedNodeOffset === undefined) return undefined;
    const command = selectedNodePath.commands[selectedNodeCommand];
    if (!command || command.kind === 'Z') return undefined;
    return {
      x: command.values[selectedNodeOffset] * selectedNodePath.transform.width,
      y: command.values[selectedNodeOffset + 1] * selectedNodePath.transform.height,
    };
  });
  function applyGeneratorDefaults() {
    if (!selectedGenerated?.generator) return;
    const current = selectedGenerated.generator;
    const generator =
      current.kind === 'spiral'
        ? {
            kind: 'spiral' as const,
            turns: editor.toolDefaults.turns,
            divergence: editor.toolDefaults.divergence,
            innerRadius: editor.toolDefaults.spiralInnerRadius,
            reverse: current.reverse,
          }
        : current.kind === 'box3d'
          ? {
              kind: 'box3d' as const,
              perspective: editor.toolDefaults.boxPerspective,
              vanishingX: editor.toolDefaults.boxVanishingX,
              vanishingY: editor.toolDefaults.boxVanishingY,
              depth: editor.toolDefaults.boxDepth,
              secondVanishingX: editor.toolDefaults.boxSecondVanishingX,
              secondVanishingY: editor.toolDefaults.boxSecondVanishingY,
              faceFills: current.faceFills,
            }
          : {
              kind: 'dipPen' as const,
              widthMm: editor.toolDefaults.dipWidth,
              thinning: editor.toolDefaults.dipThinning,
              angle: editor.toolDefaults.dipAngle,
              mass: editor.toolDefaults.dipMass,
              fixation: editor.toolDefaults.dipFixation,
              pressureSensitive: editor.toolDefaults.pressureSensitive,
              minWidth: editor.toolDefaults.minWidth,
              maxWidth: editor.toolDefaults.maxWidth,
            };
    editor.execute(updateGeneratedPath(selectedGenerated.id, generator));
  }
  function nodeAction(kind: 'corner' | 'smooth' | 'symmetric' | 'break' | 'line' | 'curve') {
    if (!selectedNodePath || selectedNodeCommand === undefined) return;
    editor.execute(pathOperation(selectedNodePath.id, { kind, commandIndex: selectedNodeCommand }));
  }
  function setNodeCoordinate(axis: 'x' | 'y', value: number) {
    if (
      !selectedNodePath ||
      selectedNodeCommand === undefined ||
      selectedNodeOffset === undefined ||
      !selectedNodePoint ||
      !Number.isFinite(value)
    )
      return;
    const commands = structuredClone(selectedNodePath.commands);
    const command = commands[selectedNodeCommand];
    if (!command || command.kind === 'Z') return;
    command.values[selectedNodeOffset + (axis === 'x' ? 0 : 1)] =
      value / (axis === 'x' ? selectedNodePath.transform.width : selectedNodePath.transform.height);
    const rebased = rebasePathCommands(commands, selectedNodePath.transform);
    editor.execute(patchElement(selectedNodePath.id, { commands: rebased.commands, transform: rebased.transform }));
  }
  function resetShapeSettings() {
    Object.assign(editor.toolDefaults, {
      sides: 6,
      innerRadius: 0.45,
      rounded: 0,
      randomAmount: 0,
      randomSeed: 1,
      shapeMode: 'polygon',
      fillDefault: false,
    });
  }
</script>

{#if editor.tool}
  <div class="tool-settings" role="toolbar" aria-label={`${editor.tool} settings`}>
    <strong>{editor.tool === 'dipPen' ? 'Dip pen' : editor.tool}</strong>
    {#if ['rectangle', 'ellipse', 'triangle', 'path', 'pen', 'pencil', 'dipPen', 'polygon', 'star', 'spiral'].includes(editor.tool)}
      <label
        >Stroke <input
          type="number"
          min="0.05"
          step="0.05"
          value={editor.toolDefaults.strokeWidth}
          aria-label="Stroke width in millimetres"
          oninput={(event) => (editor.toolDefaults.strokeWidth = Math.max(0.05, number(event.currentTarget.value)))}
        /><span>mm</span></label
      >
    {/if}
    {#if ['rectangle', 'ellipse', 'triangle'].includes(editor.tool)}
      <label
        ><input
          type="checkbox"
          checked={editor.toolDefaults.fillDefault}
          onchange={(event) => (editor.toolDefaults.fillDefault = event.currentTarget.checked)}
        /> Fill</label
      >
      <label
        >Fill color <input
          type="color"
          value={editor.toolDefaults.fillColor}
          aria-label="Fill color"
          onchange={(event) => (editor.toolDefaults.fillColor = event.currentTarget.value)}
        /></label
      >
    {/if}
    {#if selectedGenerated}<button type="button" onclick={applyGeneratorDefaults}
        >Apply settings to selected generated path</button
      >{/if}
    {#if editor.tool === 'box3d' && selectedGenerated?.generator?.kind === 'box3d'}
      {#each ['Front', 'Left', 'Right', 'Top'] as face, index (face)}<label
          >{face}
          <input
            type="color"
            aria-label={`${face} face fill`}
            value={selectedGenerated.generator.faceFills?.[index] ?? editor.toolDefaults.fillColor}
            onchange={(event) => {
              const current = selectedGenerated?.generator;
              if (current?.kind !== 'box3d') return;
              const faceFills = [...(current.faceFills ?? [])];
              faceFills[index] = event.currentTarget.value;
              editor.execute(updateGeneratedPath(selectedGenerated.id, { ...current, faceFills }));
            }}
          /></label
        >{/each}
    {/if}
    {#if editor.tool === 'polygon' || editor.tool === 'star'}
      <label
        ><input
          type="checkbox"
          checked={editor.toolDefaults.fillDefault}
          onchange={(event) => (editor.toolDefaults.fillDefault = event.currentTarget.checked)}
        /> Fill</label
      >
      <label
        >Fill color <input
          type="color"
          value={editor.toolDefaults.fillColor}
          aria-label="Fill color"
          onchange={(event) => (editor.toolDefaults.fillColor = event.currentTarget.value)}
        /></label
      >
      {#if editor.tool === 'polygon'}<label
          >Mode <select
            aria-label="Shape mode"
            value={editor.toolDefaults.shapeMode}
            onchange={(event) => (editor.toolDefaults.shapeMode = event.currentTarget.value as 'polygon' | 'star')}
            ><option value="polygon">Polygon</option><option value="star">Star</option></select
          ></label
        >{/if}
      <label
        >Sides <input
          type="number"
          min="3"
          max="24"
          step="1"
          value={editor.toolDefaults.sides}
          oninput={(event) =>
            (editor.toolDefaults.sides = Math.max(3, Math.min(24, Math.round(number(event.currentTarget.value)))))}
        /></label
      >
    {/if}
    {#if editor.tool === 'star' || (editor.tool === 'polygon' && editor.toolDefaults.shapeMode === 'star')}
      <label
        >Inner radius <input
          type="number"
          min="0.1"
          max="0.9"
          step="0.05"
          value={editor.toolDefaults.innerRadius}
          oninput={(event) =>
            (editor.toolDefaults.innerRadius = Math.max(0.1, Math.min(0.9, number(event.currentTarget.value))))}
        /></label
      >
    {/if}
    {#if editor.tool === 'polygon' || editor.tool === 'star'}
      <label
        >Rounded <input
          type="number"
          min="0"
          max="0.45"
          step="0.05"
          value={editor.toolDefaults.rounded}
          oninput={(event) =>
            (editor.toolDefaults.rounded = Math.max(0, Math.min(0.45, number(event.currentTarget.value))))}
        /></label
      >
      <label
        >Random <input
          type="number"
          min="0"
          max="0.45"
          step="0.05"
          value={editor.toolDefaults.randomAmount}
          oninput={(event) =>
            (editor.toolDefaults.randomAmount = Math.max(0, Math.min(0.45, number(event.currentTarget.value))))}
        /></label
      >
      <label
        >Seed <input
          type="number"
          min="0"
          step="1"
          value={editor.toolDefaults.randomSeed}
          oninput={(event) =>
            (editor.toolDefaults.randomSeed = Math.max(0, Math.floor(number(event.currentTarget.value))))}
        /></label
      >
      <button type="button" onclick={resetShapeSettings}>Reset</button>
    {/if}
    {#if editor.tool === 'spiral'}
      <label
        >Turns <input
          type="number"
          min="0.25"
          max="32"
          step="0.25"
          value={editor.toolDefaults.turns}
          oninput={(event) =>
            (editor.toolDefaults.turns = Math.max(0.25, Math.min(32, number(event.currentTarget.value))))}
        /></label
      >
      <label
        >Divergence <input
          type="number"
          min="0.05"
          max="8"
          step="0.05"
          value={editor.toolDefaults.divergence}
          oninput={(event) =>
            (editor.toolDefaults.divergence = Math.max(0.05, Math.min(8, number(event.currentTarget.value))))}
        /></label
      >
      <label
        >Inner radius <input
          type="number"
          min="0"
          max="0.95"
          step="0.05"
          value={editor.toolDefaults.spiralInnerRadius}
          oninput={(event) =>
            (editor.toolDefaults.spiralInnerRadius = Math.max(0, Math.min(0.95, number(event.currentTarget.value))))}
        /></label
      >
      <label
        ><input
          type="checkbox"
          checked={editor.toolDefaults.spiralReverse}
          onchange={(event) => (editor.toolDefaults.spiralReverse = event.currentTarget.checked)}
        /> Reverse direction</label
      >
    {/if}
    {#if editor.tool === 'dipPen'}
      <label
        >Width <input
          type="number"
          min="0.5"
          max="20"
          step="0.5"
          value={editor.toolDefaults.dipWidth}
          oninput={(event) =>
            (editor.toolDefaults.dipWidth = Math.max(0.5, Math.min(20, number(event.currentTarget.value))))}
        /><span>mm</span></label
      >
      <label
        >Thinning <input
          type="number"
          min="0"
          max="100"
          step="1"
          value={editor.toolDefaults.dipThinning}
          oninput={(event) =>
            (editor.toolDefaults.dipThinning = Math.max(0, Math.min(100, number(event.currentTarget.value))))}
        /></label
      >
      <label
        >Angle <input
          type="number"
          min="0"
          max="180"
          step="1"
          value={editor.toolDefaults.dipAngle}
          oninput={(event) =>
            (editor.toolDefaults.dipAngle = Math.max(0, Math.min(180, number(event.currentTarget.value))))}
        /><span>°</span></label
      >
      <label
        >Mass <input
          type="number"
          min="0.2"
          max="10"
          step="0.1"
          value={editor.toolDefaults.dipMass}
          oninput={(event) =>
            (editor.toolDefaults.dipMass = Math.max(0.2, Math.min(10, number(event.currentTarget.value))))}
        /></label
      >
      <label
        >Fixation <input
          type="number"
          min="-180"
          max="180"
          step="1"
          value={editor.toolDefaults.dipFixation}
          oninput={(event) =>
            (editor.toolDefaults.dipFixation = Math.max(-180, Math.min(180, number(event.currentTarget.value))))}
        /><span>°</span></label
      >
      <label
        ><input
          type="checkbox"
          checked={editor.toolDefaults.pressureSensitive}
          onchange={(event) => (editor.toolDefaults.pressureSensitive = event.currentTarget.checked)}
        /> Pressure</label
      >
      {#if editor.toolDefaults.pressureSensitive}
        <label
          >Min width <input
            type="number"
            min="0.05"
            max="20"
            step="0.1"
            value={editor.toolDefaults.minWidth}
            oninput={(event) =>
              (editor.toolDefaults.minWidth = Math.max(
                0.05,
                Math.min(editor.toolDefaults.maxWidth, number(event.currentTarget.value)),
              ))}
          /><span>mm</span></label
        >
        <label
          >Max width <input
            type="number"
            min="0.05"
            max="20"
            step="0.1"
            value={editor.toolDefaults.maxWidth}
            oninput={(event) =>
              (editor.toolDefaults.maxWidth = Math.max(
                editor.toolDefaults.minWidth,
                Math.min(20, number(event.currentTarget.value)),
              ))}
          /><span>mm</span></label
        >
      {/if}
    {/if}
    {#if editor.tool === 'nodes'}
      <button
        type="button"
        title="Cusp"
        aria-label="Cusp"
        onclick={() => nodeAction('corner')}
        disabled={!selectedNodePath || selectedNodeCommand === undefined}><Icon name="nodes" /></button
      >
      <button
        type="button"
        title="Smooth"
        aria-label="Smooth"
        onclick={() => nodeAction('smooth')}
        disabled={!selectedNodePath || selectedNodeCommand === undefined}><Icon name="path" /></button
      >
      <button
        type="button"
        title="Symmetric"
        aria-label="Symmetric"
        onclick={() => nodeAction('symmetric')}
        disabled={!selectedNodePath || selectedNodeCommand === undefined}><Icon name="ellipse" /></button
      >
      <button
        type="button"
        title="Break"
        aria-label="Break"
        onclick={() => nodeAction('break')}
        disabled={!selectedNodePath || selectedNodeCommand === undefined}><Icon name="delete" /></button
      >
      <button
        type="button"
        title="Straight segment"
        aria-label="Straight segment"
        onclick={() => nodeAction('line')}
        disabled={!selectedNodePath || selectedNodeCommand === undefined}><Icon name="line" /></button
      >
      <button
        type="button"
        title="Curve segment"
        aria-label="Curve segment"
        onclick={() => nodeAction('curve')}
        disabled={!selectedNodePath || selectedNodeCommand === undefined}><Icon name="path" /></button
      >
      <button
        type="button"
        title="Reverse"
        aria-label="Reverse"
        onclick={() => selectedNodePath && editor.execute(pathOperation(selectedNodePath.id, { kind: 'reverse' }))}
        disabled={!selectedNodePath}><Icon name="redo" /></button
      >
      <button
        type="button"
        title="Join subpaths"
        aria-label="Join subpaths"
        onclick={() => selectedNodePath && editor.execute(pathOperation(selectedNodePath.id, { kind: 'join' }))}
        disabled={!selectedNodePath}><Icon name="group" /></button
      >
      <button
        type="button"
        onclick={() => editor.execute(joinPathElements(selectedPaths.map((item) => item.id)))}
        disabled={selectedPaths.length < 2}>Join selected paths</button
      >
      <button
        type="button"
        title="Close path"
        aria-label="Close path"
        onclick={() => selectedNodePath && editor.execute(pathOperation(selectedNodePath.id, { kind: 'close' }))}
        disabled={!selectedNodePath}><Icon name="group" /></button
      >
      <button
        type="button"
        title="Open path"
        aria-label="Open path"
        onclick={() => selectedNodePath && editor.execute(pathOperation(selectedNodePath.id, { kind: 'open' }))}
        disabled={!selectedNodePath}><Icon name="ungroup" /></button
      >
      <label
        >X <input
          type="number"
          step="0.1"
          disabled={!selectedNodePoint}
          value={selectedNodePoint?.x ?? ''}
          oninput={(event) => setNodeCoordinate('x', number(event.currentTarget.value))}
        /><span>mm</span></label
      >
      <label
        >Y <input
          type="number"
          step="0.1"
          disabled={!selectedNodePoint}
          value={selectedNodePoint?.y ?? ''}
          oninput={(event) => setNodeCoordinate('y', number(event.currentTarget.value))}
        /><span>mm</span></label
      >
      <label
        ><input
          type="checkbox"
          checked={editor.toolDefaults.showNodeHandles}
          onchange={(event) => (editor.toolDefaults.showNodeHandles = event.currentTarget.checked)}
        /> Handles</label
      >
    {/if}
    {#if editor.tool === 'pencil'}
      <label
        >Smoothing <input
          type="number"
          min="0"
          max="100"
          step="1"
          value={editor.toolDefaults.pencilSmoothing}
          oninput={(event) =>
            (editor.toolDefaults.pencilSmoothing = Math.max(0, Math.min(100, number(event.currentTarget.value))))}
        /></label
      >
      <label
        >Cap <select
          aria-label="Pencil cap style"
          value={editor.toolDefaults.pencilCap}
          onchange={(event) =>
            (editor.toolDefaults.pencilCap = event.currentTarget.value as 'butt' | 'round' | 'square')}
          ><option value="butt">Butt</option><option value="round">Round</option><option value="square">Square</option
          ></select
        ></label
      >
      <label
        ><input
          type="checkbox"
          checked={editor.toolDefaults.pressureSensitive}
          onchange={(event) => (editor.toolDefaults.pressureSensitive = event.currentTarget.checked)}
        /> Pressure</label
      >
      {#if editor.toolDefaults.pressureSensitive}
        <label
          >Min width <input
            type="number"
            min="0.05"
            max="20"
            step="0.1"
            value={editor.toolDefaults.minWidth}
            oninput={(event) =>
              (editor.toolDefaults.minWidth = Math.max(
                0.05,
                Math.min(editor.toolDefaults.maxWidth, number(event.currentTarget.value)),
              ))}
          /><span>mm</span></label
        >
        <label
          >Max width <input
            type="number"
            min="0.05"
            max="20"
            step="0.1"
            value={editor.toolDefaults.maxWidth}
            oninput={(event) =>
              (editor.toolDefaults.maxWidth = Math.max(
                editor.toolDefaults.minWidth,
                Math.min(20, number(event.currentTarget.value)),
              ))}
          /><span>mm</span></label
        >
      {/if}
    {/if}
    {#if editor.tool === 'pen'}
      <label
        >Angle snap <input
          type="number"
          min="0"
          max="90"
          step="1"
          value={editor.toolDefaults.penAngleSnap}
          oninput={(event) =>
            (editor.toolDefaults.penAngleSnap = Math.max(0, Math.min(90, number(event.currentTarget.value))))}
        /><span>°</span></label
      >
    {/if}
    {#if editor.tool === 'box3d'}
      <label
        >Perspective <select
          value={editor.toolDefaults.boxPerspective}
          onchange={(event) =>
            (editor.toolDefaults.boxPerspective = event.currentTarget.value as 'one-point' | 'two-point')}
          ><option value="one-point">One point</option><option value="two-point">Two point</option></select
        ></label
      >
      <label
        >Vanishing X <input
          type="number"
          min="-1"
          max="2"
          step="0.05"
          value={editor.toolDefaults.boxVanishingX}
          oninput={(event) =>
            (editor.toolDefaults.boxVanishingX = Math.max(-1, Math.min(2, number(event.currentTarget.value))))}
        /></label
      >
      <label
        >Vanishing Y <input
          type="number"
          min="-1"
          max="2"
          step="0.05"
          value={editor.toolDefaults.boxVanishingY}
          oninput={(event) =>
            (editor.toolDefaults.boxVanishingY = Math.max(-1, Math.min(2, number(event.currentTarget.value))))}
        /></label
      >
      <label
        >Depth <input
          type="number"
          min="0.05"
          max="2"
          step="0.05"
          value={editor.toolDefaults.boxDepth}
          oninput={(event) =>
            (editor.toolDefaults.boxDepth = Math.max(0.05, Math.min(2, number(event.currentTarget.value))))}
        /></label
      >
      {#if editor.toolDefaults.boxPerspective === 'two-point'}
        <label
          >Second X <input
            type="number"
            min="-1"
            max="2"
            step="0.05"
            value={editor.toolDefaults.boxSecondVanishingX}
            oninput={(event) =>
              (editor.toolDefaults.boxSecondVanishingX = Math.max(-1, Math.min(2, number(event.currentTarget.value))))}
          /></label
        >
        <label
          >Second Y <input
            type="number"
            min="-1"
            max="2"
            step="0.05"
            value={editor.toolDefaults.boxSecondVanishingY}
            oninput={(event) =>
              (editor.toolDefaults.boxSecondVanishingY = Math.max(-1, Math.min(2, number(event.currentTarget.value))))}
          /></label
        >
      {/if}
    {/if}
  </div>
{/if}

<style>
  .tool-settings {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    flex-wrap: wrap;
    padding: 0.35rem 0.65rem;
    border-bottom: 1px solid var(--mble-border);
    background: var(--mble-background);
    font-size: var(--mble-text-body);
  }
  .tool-settings button {
    display: inline-grid;
    place-items: center;
    min-width: 2rem;
    min-height: 2rem;
    padding: 0.25rem;
  }
  label {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }
  input {
    width: 4.5rem;
  }
  span {
    color: var(--mble-text-muted);
  }
</style>
