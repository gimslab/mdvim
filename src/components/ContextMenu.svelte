<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { computeContextMenuPosition } from '../lib/mouse';

  export type ContextMenuActionId = 'cut' | 'copy' | 'paste' | 'delete' | 'selectAll';

  export interface ContextMenuItem {
    id: ContextMenuActionId;
    label: string;
    shortcut?: string;
    disabled: boolean;
    separatorBefore?: boolean;
  }

  interface Props {
    x: number;
    y: number;
    items: ContextMenuItem[];
    onSelect: (id: ContextMenuActionId) => void;
    onClose: () => void;
  }

  let { x, y, items, onSelect, onClose }: Props = $props();

  let menuEl: HTMLDivElement | undefined = $state();
  let left = $state(0);
  let top = $state(0);
  let ready = $state(false);
  let highlightedIndex = $state(-1);

  async function reposition() {
    await tick();
    if (!menuEl) return;
    const rect = menuEl.getBoundingClientRect();
    const pos = computeContextMenuPosition(
      x,
      y,
      rect.width || 200,
      rect.height || 180,
      window.innerWidth,
      window.innerHeight
    );
    left = pos.left;
    top = pos.top;
    ready = true;
  }

  function moveHighlight(dir: 1 | -1) {
    if (items.length === 0) return;
    const enabledCount = items.filter((it) => !it.disabled).length;
    if (enabledCount === 0) {
      highlightedIndex = -1;
      return;
    }
    let idx = highlightedIndex;
    for (let step = 0; step < items.length; step++) {
      if (idx < 0) {
        idx = dir === 1 ? 0 : items.length - 1;
      } else {
        idx = (idx + dir + items.length) % items.length;
      }
      if (!items[idx].disabled) {
        highlightedIndex = idx;
        return;
      }
    }
  }

  onMount(() => {
    left = x;
    top = y;
    reposition();

    const onWindowMouseDown = (e: MouseEvent) => {
      if (menuEl && e.target instanceof Node && menuEl.contains(e.target)) {
        return;
      }
      onClose();
    };

    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        moveHighlight(1);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        moveHighlight(-1);
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        if (highlightedIndex >= 0 && items[highlightedIndex] && !items[highlightedIndex].disabled) {
          e.preventDefault();
          e.stopPropagation();
          onSelect(items[highlightedIndex].id);
        }
      }
    };

    const onWindowBlur = () => onClose();
    const onWindowResize = () => onClose();

    window.addEventListener('mousedown', onWindowMouseDown, true);
    window.addEventListener('keydown', onWindowKeyDown, true);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('resize', onWindowResize);

    return () => {
      window.removeEventListener('mousedown', onWindowMouseDown, true);
      window.removeEventListener('keydown', onWindowKeyDown, true);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('resize', onWindowResize);
    };
  });

  $effect(() => {
    void x;
    void y;
    void items.length;
    reposition();
  });
</script>

<!-- svelte-ignore a11y_interactive_supports_focus -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  bind:this={menuEl}
  class="context-menu"
  class:ready
  role="menu"
  style="left: {left}px; top: {top}px;"
  onmousedown={(e) => e.preventDefault()}
  oncontextmenu={(e) => e.preventDefault()}
>
  {#each items as item, idx (item.id)}
    {#if item.separatorBefore}
      <div class="ctx-separator" role="separator"></div>
    {/if}
    <button
      type="button"
      class="ctx-item {idx === highlightedIndex && !item.disabled ? 'highlighted' : ''}"
      role="menuitem"
      disabled={item.disabled}
      onmouseenter={() => {
        if (!item.disabled) highlightedIndex = idx;
      }}
      onmouseleave={() => {
        if (highlightedIndex === idx) highlightedIndex = -1;
      }}
      onclick={() => {
        if (!item.disabled) onSelect(item.id);
      }}
    >
      <span class="ctx-label">{item.label}</span>
      {#if item.shortcut}
        <span class="ctx-shortcut">{item.shortcut}</span>
      {/if}
    </button>
  {/each}
</div>

<style>
  .context-menu {
    position: fixed;
    z-index: 1200;
    min-width: 210px;
    padding: 5px;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-color, #e4e4e7);
    border-radius: 8px;
    box-shadow: 0 12px 28px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08);
    display: flex;
    flex-direction: column;
    gap: 2px;
    opacity: 0;
    user-select: none;
  }

  .context-menu.ready {
    opacity: 1;
  }

  .ctx-separator {
    height: 1px;
    margin: 4px 6px;
    background: var(--border-color, #e4e4e7);
  }

  .ctx-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    width: 100%;
    padding: 7px 10px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text-primary, #18181b);
    font-family: inherit;
    font-size: 13px;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
  }

  .ctx-item:not(:disabled):hover,
  .ctx-item.highlighted:not(:disabled) {
    background: #eff6ff;
    color: #1d4ed8;
  }

  .ctx-item:disabled {
    opacity: 0.42;
    cursor: default;
  }

  .ctx-shortcut {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 11px;
    color: #71717a;
  }

  .ctx-item:not(:disabled):hover .ctx-shortcut,
  .ctx-item.highlighted:not(:disabled) .ctx-shortcut {
    color: #3b82f6;
  }
</style>
