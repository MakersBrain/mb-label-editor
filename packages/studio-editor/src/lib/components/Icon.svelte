<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  let {
    name,
  }: {
    name:
      | 'text'
      | 'rectangle'
      | 'ellipse'
      | 'triangle'
      | 'polygon'
      | 'star'
      | 'path'
      | 'line'
      | 'barcode'
      | 'qr'
      | 'undo'
      | 'redo'
      | 'delete'
      | 'group'
      | 'ungroup'
      | 'image'
      | 'svg'
      | 'more'
      | 'raise'
      | 'lower'
      | 'duplicate'
      | 'select'
      | 'pen'
      | 'pencil'
      | 'dipPen'
      | 'spiral'
      | 'box3d'
      | 'nodes'
      | 'data'
      | 'print';
  } = $props();
  const paths: Record<string, string> = {
    text: 'M3 3.75h10M8 3.75v8.5M5.75 12.25h4.5',
    rectangle: 'M2.75 4.25h10.5v7.5H2.75z',
    ellipse: 'M13.25 8a5.25 3.75 0 11-10.5 0 5.25 3.75 0 0110.5 0z',
    triangle: 'M8 3.25l5.25 9.5H2.75z',
    polygon: 'M8 2.5l4.75 3.45v5.1L8 14.5l-4.75-3.45v-5.1z',
    star: 'M8 2l1.8 4.1 4.45.45-3.35 2.95.95 4.35L8 11.6l-3.85 2.25.95-4.35L1.75 6.55l4.45-.45z',
    path: 'M2.5 12.5c2-7 4-7 6-4s4 3 7-5',
    line: 'M2.75 12.75l10.5-9.5',
    barcode: 'M3 3.5v9M5.25 3.5v9M7 3.5v9M9.25 3.5v9M11 3.5v9M13 3.5v9',
    qr: 'M2.75 2.75h4v4h-4zM9.25 2.75h4v4h-4zM2.75 9.25h4v4h-4zM9.25 9.25h1.5v1.5h-1.5zM11.75 11.75h1.5v1.5h-1.5z',
    undo: 'M6 4.25L2.75 7.5 6 10.75M2.75 7.5h6.75a3.75 3.75 0 010 7.5',
    redo: 'M10 4.25l3.25 3.25L10 10.75M13.25 7.5H6.5a3.75 3.75 0 000 7.5',
    delete: 'M3.25 4.75h9.5M6.5 4.75V3.25h3v1.5M5 4.75l.6 8.5h4.8l.6-8.5',
    group: 'M2.75 2.75h4v4h-4zM9.25 9.25h4v4h-4zM6.75 4.75h3.5v6.5',
    ungroup: 'M2.75 2.75h4v4h-4zM9.25 9.25h4v4h-4z',
    image: 'M2.75 3.25h10.5v9.5H2.75zM2.75 10.5l3-3 2.5 2.5 2-2 3 3M10.5 6a.75.75 0 110-1.5.75.75 0 010 1.5z',
    svg: 'M3 12.75c3-9 7-9 10-3M3 12.75h10',
    more: 'M4 8h.01M8 8h.01M12 8h.01',
    raise: 'M8 12.5v-8M4.75 7.75L8 4.5l3.25 3.25',
    lower: 'M8 3.5v8M4.75 8.25L8 11.5l3.25-3.25',
    duplicate: 'M5.75 5.75h7.5v7.5h-7.5zM2.75 10.25v-7.5h7.5',
    select: 'M3 2.5l10 7-4.2.7 2.1 3.3-1.7 1-2.1-3.3-2.3 3.5z',
    pen: 'M3 13l2.2-5.8L11.8 2.5l2 2-4.7 6.6zM5.2 7.2l3.6 3.6M10 4.3l1.7 1.7',
    pencil: 'M3 13l1.2-3.6 6.8-6.8 2.4 2.4-6.8 6.8zM8.1 4.9l2.4 2.4',
    dipPen: 'M3 13l3.2-5.8 2.2 2.2zM8.4 9.4l4.2-6.2 1.1 1.1-4.8 5.2M11.2 12.8h2',
    spiral: 'M8 8c0-2.2 3.2-2.2 3.2 0 0 3.7-6.4 3.7-6.4 0 0-5.5 9.4-5.5 9.4 0',
    box3d: 'M2.5 5.5L8 2.5l5.5 3v6L8 14.5l-5.5-3zM8 8.5v6M2.5 5.5L8 8.5l5.5-3',
    nodes: 'M3 11.5l4.2-7 5.2 4.8M3 11.5h2M7.2 4.5h2M12.4 9.3h1.1',
    data: 'M2.75 3.25h10.5v9.5H2.75zM2.75 6.25h10.5M2.75 9.5h10.5M6.5 3.25v9.5',
    print: 'M4.75 5.75v-3h6.5v3M4.75 10.75h-2v-5h10.5v5h-2M4.75 8.75h6.5v4.5h-6.5z',
  };
</script>

<svg class="icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false"
  ><path
    d={paths[name]}
    fill="none"
    stroke="currentColor"
    stroke-width="1.25"
    stroke-linecap="round"
    stroke-linejoin="round"
  /></svg
>

<style>
  .icon {
    flex: none;
    display: block;
    opacity: 0.85;
  }
</style>
