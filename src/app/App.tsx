import { useEffect, useRef, useState } from 'react';
import { useProjectStore, canUndo, canRedo } from '@/core/store';
import { EditorCanvas } from '@/editor/canvas/EditorCanvas';
import { InspectorPanel } from '@/editor/inspector/InspectorPanel';
import { LayerPanel } from '@/layers/LayerPanel/LayerPanel';
import { Toast } from '@/components/Toast';
import { detectSkinForBodyImage, getSkinMaskStatus } from '@/features/skin-detection/skinMaskRuntime';
import { HelpPopover } from '@/components/HelpPopover';
import { showToast } from '@/components/toastStore';
import { useKeyboardShortcuts } from '@/editor/interaction/useKeyboardShortcuts';
import { exportJpeg, downloadBlob } from '@/export/jpeg/exportJpeg';
import { TextTattooModal } from '@/features/text/TextTattooModal';
import { Logo } from '@/components/Logo';
import { isProjectFile, PROJECT_EXTENSION, saveProject } from '@/project/projectFile';
import {
  IconExport,
  IconFolder,
  IconSave,
  IconPlus,
  IconRedo,
  IconText,
  IconUndo,
  IconHand,
  IconPanel,
  IconClose,
  IconShade,
  IconUpload,
  IconWheelZoom,
  IconZoomIn,
  IconZoomOut
} from '@/components/icons';

export function App() {
  useKeyboardShortcuts();

  const bodyImage = useProjectStore((s) => s.bodyImage);
  const tattoos = useProjectStore((s) => s.tattoos);
  const featureFlags = useProjectStore((s) => s.featureFlags);
  const zoomFactor = useProjectStore((s) => s.zoomFactor);
  const loadError = useProjectStore((s) => s.loadError);
  const dismissError = useProjectStore((s) => s.dismissError);
  const setBodyImage = useProjectStore((s) => s.setBodyImage);
  const openProject = useProjectStore((s) => s.openProject);
  const selectedId = useProjectStore((s) => s.selectedId);
  const pan = useProjectStore((s) => s.pan);
  const addTattooFiles = useProjectStore((s) => s.addTattooFiles);
  const addTextTattoo = useProjectStore((s) => s.addTextTattoo);
  const setZoom = useProjectStore((s) => s.setZoom);
  const resetView = useProjectStore((s) => s.resetView);
  const wheelZoomEnabled = useProjectStore((s) => s.wheelZoomEnabled);
  const setWheelZoomEnabled = useProjectStore((s) => s.setWheelZoomEnabled);
  const panModeEnabled = useProjectStore((s) => s.panModeEnabled);
  const setPanModeEnabled = useProjectStore((s) => s.setPanModeEnabled);
  const setFeatureFlag = useProjectStore((s) => s.setFeatureFlag);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);
  const undoAvailable = useProjectStore(canUndo);
  const redoAvailable = useProjectStore(canRedo);

  const [zoomPct, setZoomPct] = useState(100);
  const [bodyDragOver, setBodyDragOver] = useState(false);
  const [tattooDragActive, setTattooDragActive] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [projectBusy, setProjectBusy] = useState(false);
  /** Only matters below 1000 px, where the right panel becomes a slide-in drawer. */
  const [drawerOpen, setDrawerOpen] = useState(false);
  const tattooDragDepth = useRef(0);

  const bodyFileInputRef = useRef<HTMLInputElement>(null);
  const tattooFileInputRef = useRef<HTMLInputElement>(null);
  const projectFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (loadError) {
      showToast(loadError);
      dismissError();
    }
  }, [loadError, dismissError]);

  useEffect(() => {
    if (!drawerOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest?.('.modal-overlay')) setDrawerOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  async function handleExport() {
    if (!bodyImage) return;
    setExporting(true);
    try {
      const blob = await exportJpeg(bodyImage, tattoos, featureFlags);
      downloadBlob(blob, 'needlenotes-export.jpg');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  }

  async function handleSaveProject() {
    if (!bodyImage) return;
    setProjectBusy(true);
    try {
      const { regionStrokes } = useProjectStore.getState();
      const blob = await saveProject({ bodyImage, tattoos, selectedId, featureFlags, regionStrokes, zoomFactor, pan });
      downloadBlob(blob, 'tattoo-projekt' + PROJECT_EXTENSION);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Project could not be saved.');
    } finally {
      setProjectBusy(false);
    }
  }

  async function handleOpenProject(file: File) {
    if (bodyImage && !window.confirm('This replaces the current project. Unsaved changes will be lost. Continue?')) {
      return;
    }
    setProjectBusy(true);
    try {
      await openProject(file);
    } finally {
      setProjectBusy(false);
    }
  }

  return (
    <>
      <header>
        <div className="brand">
          <Logo className="brand-logo" aria-hidden="true" />
          <span>Needle<span className="dot">·</span>Notes</span>
        </div>

        <div className="toolbar" role="toolbar" aria-label="Tools">
          <div className="tool-group">
            <button className="btn" title="Load body photo" onClick={() => bodyFileInputRef.current?.click()}>
              <IconUpload /> <span className="lbl">Photo</span>
            </button>
            <button className="btn" title="Add tattoo image" disabled={!bodyImage} onClick={() => tattooFileInputRef.current?.click()}>
              <IconPlus /> <span className="lbl">Tattoo</span>
            </button>
            <button className="btn" title="Create text tattoo" disabled={!bodyImage} onClick={() => setTextModalOpen(true)}>
              <IconText /> <span className="lbl">Text</span>
            </button>
          </div>

          <div className="tool-group">
            <button className="btn" title="Open project" disabled={projectBusy} onClick={() => projectFileInputRef.current?.click()}>
              <IconFolder /> <span className="lbl">Open</span>
            </button>
            <button className="btn" title="Save project" disabled={!bodyImage || projectBusy} onClick={() => void handleSaveProject()}>
              <IconSave /> <span className="lbl">Save</span>
            </button>
          </div>

          <div className="tool-group">
            <button className="btn icon" disabled={!undoAvailable} aria-label="Undo" title="Undo (Ctrl+Z)" onClick={undo}>
              <IconUndo />
            </button>
            <button className="btn icon" disabled={!redoAvailable} aria-label="Redo" title="Redo (Ctrl+Y)" onClick={redo}>
              <IconRedo />
            </button>
          </div>
        </div>

        <div className="spacer" />
        <button
          className={'btn icon drawer-toggle' + (drawerOpen ? ' active' : '')}
          aria-label="Layers & settings"
          title="Layers & settings"
          aria-expanded={drawerOpen}
          aria-controls="sidePanel"
          onClick={() => setDrawerOpen((o) => !o)}
        >
          <IconPanel />
          {tattoos.length > 0 && <span className="badge">{tattoos.length}</span>}
        </button>
        <HelpPopover />
        <button className="btn primary" title="Export as JPG" disabled={!bodyImage || exporting} onClick={handleExport}>
          <IconExport /> <span className="lbl">{exporting ? 'Exporting…' : 'Export JPG'}</span>
        </button>

        <input
          ref={bodyFileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="visually-hidden"
          onChange={(e) => {
            if (e.target.files?.[0]) void setBodyImage(e.target.files[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={tattooFileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          className="visually-hidden"
          onChange={(e) => {
            if (e.target.files?.length) void addTattooFiles(Array.from(e.target.files));
            e.target.value = '';
          }}
        />
        <input
          ref={projectFileInputRef}
          type="file"
          accept={PROJECT_EXTENSION + ',.zip,application/zip'}
          className="visually-hidden"
          onChange={(e) => {
            if (e.target.files?.[0]) void handleOpenProject(e.target.files[0]);
            e.target.value = '';
          }}
        />
      </header>

      <div className="workspace">
        <div className="stage">
          <div
            className="canvas-outer"
            onDragEnter={(e) => {
              if (!bodyImage) return;
              e.preventDefault();
              tattooDragDepth.current++;
              setTattooDragActive(true);
            }}
            onDragOver={(e) => {
              if (bodyImage) e.preventDefault();
            }}
            onDragLeave={() => {
              tattooDragDepth.current = Math.max(0, tattooDragDepth.current - 1);
              if (tattooDragDepth.current === 0) setTattooDragActive(false);
            }}
            onDrop={(e) => {
              if (!bodyImage) return;
              e.preventDefault();
              tattooDragDepth.current = 0;
              setTattooDragActive(false);
              const files = Array.from(e.dataTransfer.files ?? []);
              const project = files.find(isProjectFile);
              if (project) void handleOpenProject(project);
              else if (files.length) void addTattooFiles(files);
            }}
          >
            <EditorCanvas onZoomLabel={setZoomPct} />

            {!bodyImage && (
              <div
                className={'dropzone' + (bodyDragOver ? ' drag-over' : '')}
                onDragEnter={(e) => {
                  e.preventDefault();
                  setBodyDragOver(true);
                }}
                onDragOver={(e) => e.preventDefault()}
                onDragLeave={(e) => {
                  e.preventDefault();
                  setBodyDragOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setBodyDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f && isProjectFile(f)) void handleOpenProject(f);
                  else if (f) void setBodyImage(f);
                }}
              >
                <div className="big">Drop a body photo here</div>
                <div className="small">or click to choose a file · JPG, PNG or WebP – or a project file ({PROJECT_EXTENSION}) · stays local in your browser</div>
                <button className="btn primary" onClick={() => bodyFileInputRef.current?.click()}>
                  Choose file
                </button>
              </div>
            )}

            {bodyImage && featureFlags.formMap && (
              <div className="form-legend overlay" aria-live="polite">
                <div>
                  <span className="swatch recess" /> Recess / shadow – place dark areas here
                </div>
                <div>
                  <span className="swatch bulge" /> Bulge / light – leave skin open here
                </div>
                <div className="note">Only visible in the editor, not in the export.</div>
              </div>
            )}

            <div className={'tattoo-drop-hint' + (tattooDragActive ? ' show' : '')}>Drop tattoo here</div>
            <Toast />
          </div>

          <div className="statusbar">
            <div className="zoom-controls">
              <button className="btn icon small" aria-label="Zoom out" onClick={() => setZoom(zoomFactor / 1.2)}>
                <IconZoomOut />
              </button>
              <span>{zoomPct}%</span>
              <button className="btn icon small" aria-label="Zoom in" onClick={() => setZoom(zoomFactor * 1.2)}>
                <IconZoomIn />
              </button>
              <button className="btn small" onClick={resetView}>
                Fit
              </button>
              <button
                className={'btn icon small toggle' + (wheelZoomEnabled ? ' active' : '')}
                aria-label="Wheel zoom"
                aria-pressed={wheelZoomEnabled}
                title="Wheel zoom: the mouse wheel over the photo zooms at the pointer position"
                onClick={() => setWheelZoomEnabled(!wheelZoomEnabled)}
              >
                <IconWheelZoom />
              </button>
              <button
                className={'btn icon small toggle' + (panModeEnabled ? ' active' : '')}
                aria-label="Pan view"
                aria-pressed={panModeEnabled}
                title="Pan: drag with the left mouse button to move the view"
                onClick={() => setPanModeEnabled(!panModeEnabled)}
              >
                <IconHand />
              </button>
            </div>
            <div className="spacer" />
            <button
              className={'btn small toggle' + (featureFlags.formMap ? ' active' : '')}
              aria-pressed={featureFlags.formMap}
              disabled={!bodyImage}
              title="Light/shadow map: shows the body's recesses and bulges (editor only)"
              onClick={() => {
                const on = !featureFlags.formMap;
                setFeatureFlag('formMap', on);
                // Without the skin mask the map also colours the background.
                if (on && getSkinMaskStatus() === 'idle') void detectSkinForBodyImage();
              }}
            >
              <IconShade /> Light/shadow
            </button>
          </div>
        </div>

        <aside id="sidePanel" className={'panel-right' + (drawerOpen ? ' open' : '')}>
          <div className="drawer-head">
            <span>Layers &amp; settings</span>
            <button className="btn icon small" aria-label="Close" onClick={() => setDrawerOpen(false)}>
              <IconClose />
            </button>
          </div>
          <LayerPanel onAddTattoo={() => tattooFileInputRef.current?.click()} />
          <div className="inspector">
            <InspectorPanel />
          </div>
        </aside>
      </div>

      {textModalOpen && <TextTattooModal onClose={() => setTextModalOpen(false)} onApply={(spec) => void addTextTattoo(spec)} />}
    </>
  );
}
