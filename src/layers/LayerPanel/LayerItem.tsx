import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Tattoo } from '@/types/project';
import { imageStore } from '@/core/imageStore';
import { useProjectStore } from '@/core/store';
import { IconChevronDown, IconChevronUp, IconDuplicate, IconEye, IconEyeOff, IconMore, IconPencil, IconTrash } from '@/components/icons';
import { useDismiss } from '@/components/useDismiss';
import { effectiveMode } from '@/features/cutout/cutoutRuntime';

interface LayerItemProps {
  tattoo: Tattoo;
  selected: boolean;
  isTop: boolean;
  isBottom: boolean;
}

export function LayerItem({ tattoo, selected, isTop, isBottom }: LayerItemProps) {
  const [thumbSrc, setThumbSrc] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(tattoo.name);
  const inputRef = useRef<HTMLInputElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setMenuPos(null), []);
  useDismiss(menuPos !== null, [menuBtnRef, menuRef], closeMenu);

  const selectTattoo = useProjectStore((s) => s.selectTattoo);
  const toggleVisibility = useProjectStore((s) => s.toggleVisibility);
  const moveLayer = useProjectStore((s) => s.moveLayer);
  const duplicateTattoo = useProjectStore((s) => s.duplicateTattoo);
  const deleteTattoo = useProjectStore((s) => s.deleteTattoo);
  const renameTattoo = useProjectStore((s) => s.renameTattoo);
  const cutoutEnabled = useProjectStore((s) => s.featureFlags.cutout);
  const cutoutActive = cutoutEnabled && effectiveMode(tattoo) !== 'alpha';

  useEffect(() => {
    const entry = imageStore.get(tattoo.id);
    if (!entry) return;
    try {
      const off = document.createElement('canvas');
      const s = 30 / Math.max(entry.width, entry.height);
      off.width = Math.max(1, Math.round(entry.width * s));
      off.height = Math.max(1, Math.round(entry.height * s));
      off.getContext('2d')!.drawImage(entry.img, 0, 0, off.width, off.height);
      setThumbSrc(off.toDataURL());
    } catch {
      // thumbnail is best-effort
    }
  }, [tattoo.id, tattoo.naturalWidth, tattoo.naturalHeight]);

  useEffect(() => {
    if (renaming) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [renaming]);

  function toggleMenu() {
    if (menuPos) return closeMenu();
    const r = menuBtnRef.current!.getBoundingClientRect();
    // Fixed positioning so the scrolling layer list doesn't clip the menu.
    setMenuPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
  }

  function menuAction(fn: () => void) {
    fn();
    closeMenu();
  }

  function startRename() {
    setNameDraft(tattoo.name);
    setRenaming(true);
  }

  function commitRename() {
    setRenaming(false);
    if (nameDraft.trim()) renameTattoo(tattoo.id, nameDraft);
    else setNameDraft(tattoo.name);
  }

  return (
    <div
      className={'layer-item' + (selected ? ' selected' : '') + (!tattoo.visible ? ' hidden-layer' : '')}
      onClick={() => selectTattoo(tattoo.id)}
    >
      <div className="thumb">{thumbSrc && <img src={thumbSrc} alt="" />}</div>

      <div className="name" title="Double-click to rename" onDoubleClick={(e) => { e.stopPropagation(); startRename(); }}>
        {renaming ? (
          <input
            ref={inputRef}
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') {
                setNameDraft(tattoo.name);
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
        ) : (
          tattoo.name
        )}
      </div>

      <div className="badges">
        {cutoutActive && <span title="Cut out" />}
        {tattoo.warp.enabled && <span title="Bend active" />}
      </div>

      <button title={tattoo.visible ? 'Hide' : 'Show'} onClick={(e) => { e.stopPropagation(); toggleVisibility(tattoo.id); }}>
        {tattoo.visible ? <IconEye /> : <IconEyeOff />}
      </button>

      <button
        ref={menuBtnRef}
        title="More actions"
        aria-haspopup="menu"
        aria-expanded={menuPos !== null}
        onClick={(e) => {
          e.stopPropagation();
          toggleMenu();
        }}
      >
        <IconMore />
      </button>

      {menuPos &&
        createPortal(
        <div
          ref={menuRef}
          className="popover menu"
          role="menu"
          style={{ position: 'fixed', top: menuPos.top, right: menuPos.right }}
          onClick={(e) => e.stopPropagation()}
        >
          <button role="menuitem" onClick={() => menuAction(startRename)}>
            <IconPencil /> Rename
          </button>
          <button role="menuitem" onClick={() => menuAction(() => duplicateTattoo(tattoo.id))}>
            <IconDuplicate /> Duplicate
          </button>
          <div className="menu-sep" />
          <button role="menuitem" disabled={isTop} onClick={() => menuAction(() => moveLayer(tattoo.id, 1))}>
            <IconChevronUp /> Bring forward
          </button>
          <button role="menuitem" disabled={isBottom} onClick={() => menuAction(() => moveLayer(tattoo.id, -1))}>
            <IconChevronDown /> Send backward
          </button>
          <div className="menu-sep" />
          <button role="menuitem" className="danger" onClick={() => menuAction(() => deleteTattoo(tattoo.id))}>
            <IconTrash /> Delete
          </button>
        </div>,
          document.body
        )}
    </div>
  );
}
