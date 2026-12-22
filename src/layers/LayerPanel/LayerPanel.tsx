import { useProjectStore } from '@/core/store';
import { LayerItem } from './LayerItem';

interface LayerPanelProps {
  onAddTattoo: () => void;
}

export function LayerPanel({ onAddTattoo }: LayerPanelProps) {
  const tattoos = useProjectStore((s) => s.tattoos);
  const selectedId = useProjectStore((s) => s.selectedId);
  const bodyImage = useProjectStore((s) => s.bodyImage);

  return (
    <section className="layers" aria-label="Layers">
      <div className="layer-list-header">
        Layers{tattoos.length > 0 && <span className="count">{tattoos.length}</span>}
      </div>
      <div className="layer-list">
        {tattoos.length === 0 ? (
          <div className="layer-empty">
            {bodyImage ? (
              <>
                No tattoos yet.
                <br />
                <button className="link-btn" onClick={onAddTattoo}>
                  Add tattoo
                </button>{' '}
                or drag an image onto the photo.
              </>
            ) : (
              <>Load a body photo first.</>
            )}
          </div>
        ) : (
          [...tattoos].reverse().map((t, i) => (
            <LayerItem key={t.id} tattoo={t} selected={t.id === selectedId} isTop={i === 0} isBottom={i === tattoos.length - 1} />
          ))
        )}
      </div>
    </section>
  );
}
