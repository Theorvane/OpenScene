export const TIMELINE_MEDIA_DRAG_TYPE = 'application/x-window-loom-timeline';

export function projectAssetReference(asset: { readonly displayName: string; readonly id: string }): string {
  return `[프로젝트 파일: ${asset.displayName} · 자산 ID: ${asset.id}]`;
}

export const SUBTITLE_FILE_DRAG_TYPE = 'application/x-openscene-subtitle-file';

export function readDraggedAssetId(data: DataTransfer): string | undefined {
  try {
    const payload = JSON.parse(data.getData(TIMELINE_MEDIA_DRAG_TYPE)) as { kind?: unknown; assetId?: unknown } | null;
    return payload?.kind === 'asset' && typeof payload.assetId === 'string' ? payload.assetId : undefined;
  } catch {
    return undefined;
  }
}
