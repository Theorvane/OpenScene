import { useState, type DragEvent, type ReactElement } from 'react';

import type { MediaLibraryFilters, MediaLibrarySort } from '../../../../shared/mediaLibraryView';
import type { MediaKind } from '../../../../shared/timelineTypes';

export type MediaLibraryAsset = {
  readonly id: string;
  readonly displayName: string;
  readonly kind: MediaKind;
  readonly byteLabel: string;
  readonly durationLabel: string;
  readonly usageCount: number;
  readonly ready: boolean;
  readonly failureMessage?: string;
};

export type EditorMediaLibraryProps = {
  readonly mode: 'media' | 'audio';
  readonly hasProject: boolean;
  readonly busy: boolean;
  readonly availableCount: number;
  readonly assets: readonly MediaLibraryAsset[];
  readonly filters: MediaLibraryFilters;
  readonly filtersActive: boolean;
  readonly defaultFilters: MediaLibraryFilters;
  readonly sortOptions: readonly MediaLibrarySort[];
  readonly selectedAssetId: string;
  readonly onFiltersChange: (filters: MediaLibraryFilters) => void;
  readonly onImport: (kind?: MediaKind) => void;
  readonly onSelect: (assetId: string) => void;
  readonly onPlace: () => void;
  readonly onActivateAsset: (assetId: string) => void;
  readonly onRetry: (assetId: string) => void;
  readonly onAssetDragStart: (event: DragEvent<HTMLButtonElement>, assetId: string) => void;
};

const SORT_LABELS: Readonly<Record<MediaLibrarySort, string>> = {
  project: 'Project',
  name: 'Name',
  type: 'Type',
  duration: 'Duration'
};

const KIND_LABELS: Readonly<Record<MediaKind, string>> = {
  video: 'Video',
  audio: 'Audio',
  image: 'Image'
};

/** OpenScene-owned media/audio asset bin presentation component. */
export function EditorMediaLibrary({
  mode,
  hasProject,
  busy,
  availableCount,
  assets,
  filters,
  filtersActive,
  defaultFilters,
  sortOptions,
  selectedAssetId,
  onFiltersChange,
  onImport,
  onSelect,
  onPlace,
  onActivateAsset,
  onRetry,
  onAssetDragStart
}: EditorMediaLibraryProps): ReactElement {
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const title = mode === 'audio' ? 'Audio library' : 'Media library';
  const selectedAsset = assets.find((asset) => asset.id === selectedAssetId) ?? null;
  const canPlaceSelected = hasProject && !busy && selectedAsset !== null && selectedAsset.ready;

  return (
    <section className="asset-bin" aria-label={title}>
      <div className="panel-heading asset-bin__header">
        <h2 className="asset-bin__title">{title}</h2>
        <div className="asset-bin__view-toggle" role="group" aria-label="Library view mode">
          <button
            type="button"
            className={`asset-bin__view-button${viewMode === 'grid' ? ' asset-bin__view-button--active' : ''}`}
            aria-pressed={viewMode === 'grid'}
            aria-label="Grid view"
            onClick={() => setViewMode('grid')}
          >
            Grid
          </button>
          <button
            type="button"
            className={`asset-bin__view-button${viewMode === 'list' ? ' asset-bin__view-button--active' : ''}`}
            aria-pressed={viewMode === 'list'}
            aria-label="List view"
            onClick={() => setViewMode('list')}
          >
            List
          </button>
        </div>
      </div>

      <div className="asset-bin__toolbar" role="toolbar" aria-label={`${title} actions`}>
        <button
          type="button"
          className="button asset-bin__toolbar-button"
          disabled={!hasProject || busy}
          onClick={() => onImport(mode === 'audio' ? 'audio' : undefined)}
        >
          {mode === 'audio' ? 'Import audio' : 'Import media'}
        </button>
        <button
          type="button"
          className="button asset-bin__toolbar-button"
          disabled={!canPlaceSelected}
          onClick={onPlace}
        >
          Place on timeline
        </button>
      </div>

      <div className="asset-bin__find">
        <input
          type="search"
          aria-label={mode === 'audio' ? 'Search audio assets' : 'Search media assets'}
          placeholder={mode === 'audio' ? 'Search audio…' : 'Search media…'}
          value={filters.query}
          disabled={!hasProject}
          onChange={(event) => onFiltersChange({ ...filters, query: event.currentTarget.value })}
        />
        <select
          aria-label="Sort assets"
          value={filters.sort}
          disabled={!hasProject}
          onChange={(event) => onFiltersChange({ ...filters, sort: event.currentTarget.value as MediaLibrarySort })}
        >
          {sortOptions.map((option) => (
            <option key={option} value={option}>{SORT_LABELS[option]}</option>
          ))}
        </select>
      </div>

      <div className="asset-bin__filter-row">
        <label className="asset-bin__unused">
          <input
            type="checkbox"
            checked={filters.unusedOnly}
            disabled={!hasProject}
            onChange={(event) => onFiltersChange({ ...filters, unusedOnly: event.currentTarget.checked })}
          />
          <span>Unused only</span>
        </label>
        {filtersActive && (
          <button
            type="button"
            className="button button--ghost asset-bin__reset"
            onClick={() => onFiltersChange(defaultFilters)}
          >
            Reset
          </button>
        )}
      </div>

      {!hasProject ? (
        <div className="empty-slate">Create or open a project to manage local media.</div>
      ) : availableCount === 0 ? (
        <button
          type="button"
          className="asset-bin__dropzone"
          disabled={busy}
          onClick={() => onImport(mode === 'audio' ? 'audio' : undefined)}
        >
          <span className="asset-bin__dropzone-icon" aria-hidden="true">+</span>
          <strong>{mode === 'audio' ? 'Import audio files' : 'Import local media'}</strong>
          <span>Files stay local in the project workspace.</span>
        </button>
      ) : assets.length === 0 ? (
        <div className="empty-slate">
          No assets match the current filter.
        </div>
      ) : (
        <div
          className={viewMode === 'grid' ? 'asset-grid asset-grid--tiles' : 'asset-grid asset-grid--list'}
          role="list"
          aria-label={mode === 'audio' ? 'Audio assets' : 'Project media assets'}
        >
          {assets.map((asset) => {
            const isSelected = asset.id === selectedAssetId;
            const usageText = asset.usageCount > 0 ? `Used ${asset.usageCount}×` : 'Unused';
            return (
              <div className="asset-tile-entry" role="listitem" key={asset.id}>
                <button
                  type="button"
                  className={
                    viewMode === 'grid'
                      ? `asset-tile${isSelected ? ' asset-tile--selected' : ''}`
                      : `asset-row${isSelected ? ' asset-row--selected' : ''}`
                  }
                  aria-pressed={isSelected}
                  aria-label={`${asset.displayName}, ${KIND_LABELS[asset.kind]}, ${asset.durationLabel}`}
                  draggable={asset.ready && !busy}
                  onClick={() => onSelect(asset.id)}
                  onDoubleClick={() => {
                    if (asset.ready && !busy) onActivateAsset(asset.id);
                  }}
                  onDragStart={(event) => onAssetDragStart(event, asset.id)}
                >
                  {viewMode === 'grid' ? (
                    <>
                      <span className={`asset-tile__preview${asset.kind === 'audio' ? ' asset-tile__preview--audio' : ''}`}>
                        <span className="asset-tile__kind badge">{KIND_LABELS[asset.kind]}</span>
                        <span className="asset-tile__glyph" aria-hidden="true">
                          {asset.kind === 'video' ? '▶' : asset.kind === 'audio' ? '♪' : '▣'}
                        </span>
                        <span className="asset-tile__duration">{asset.durationLabel}</span>
                      </span>
                      <span className="asset-tile__name" title={asset.displayName}>{asset.displayName}</span>
                      <span className="asset-tile__meta">{asset.byteLabel} · {usageText}</span>
                    </>
                  ) : (
                    <>
                      <span className="badge">{KIND_LABELS[asset.kind]}</span>
                      <span className="asset-tile__name" title={asset.displayName}>{asset.displayName}</span>
                      <span className="asset-tile__meta">{asset.durationLabel}</span>
                    </>
                  )}
                </button>
                {asset.failureMessage !== undefined && (
                  <button
                    type="button"
                    className="button button--ghost asset-bin__retry"
                    disabled={busy}
                    onClick={() => onRetry(asset.id)}
                  >
                    Retry metadata
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
