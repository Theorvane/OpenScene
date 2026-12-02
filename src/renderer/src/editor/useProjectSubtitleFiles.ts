import { useEffect, useState } from 'react';

export function useProjectSubtitleFiles(projectId: string) {
  const [files, setFiles] = useState<readonly { id: string; name: string }[]>([]);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    let revision = 0;
    let live = true;
    setFiles([]);
    setLoadError('');
    const refresh = async (): Promise<void> => {
      const request = ++revision;
      try {
        const response = await window.videoTool.listProjectSubtitles?.(projectId);
        if (!live || request !== revision || !response) return;
        if (response.ok) {
          setFiles(response.value);
          setLoadError('');
        } else setLoadError(response.error.message);
      } catch {
        if (live && request === revision) setLoadError('Could not load project subtitles.');
      }
    };
    const unsubscribe = window.videoTool.onProjectSubtitlesChanged?.(changedId => {
      if (changedId === projectId) void refresh();
    });
    void refresh();
    return () => { live = false; unsubscribe?.(); };
  }, [projectId]);
  return { files, loadError };
}
