import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from './useStore';

describe('useStore toasts', () => {
  beforeEach(() => {
    useStore.setState({ toasts: [], language: 'es' });
  });

  it('adds toast with optional undo action and dismisses it', () => {
    const onUndo = vi.fn();
    useStore.getState().addToast('Elemento renombrado', 'success', {
      label: 'Deshacer',
      onClick: onUndo,
    });

    const { toasts } = useStore.getState();
    expect(toasts).toHaveLength(1);
    expect(toasts[0].kind).toBe('success');
    expect(toasts[0].action?.label).toBe('Deshacer');

    toasts[0].action?.onClick();
    expect(onUndo).toHaveBeenCalledTimes(1);

    useStore.getState().dismissToast(toasts[0].id);
    expect(useStore.getState().toasts).toHaveLength(0);
  });

  it('manages continuous audio queue state', () => {
    const tracks = [
      { name: 'a.mp3', path: '/a.mp3', is_dir: false, size: 10, mtime: 0, mime: 'audio/mpeg', extension: 'mp3', has_thumbnail: false, is_symlink: false, read_only: false },
      { name: 'b.mp3', path: '/b.mp3', is_dir: false, size: 10, mtime: 0, mime: 'audio/mpeg', extension: 'mp3', has_thumbnail: false, is_symlink: false, read_only: false },
    ];
    useStore.getState().setAudioQueue(tracks as never, 1);
    expect(useStore.getState().audioQueue).toHaveLength(2);
    expect(useStore.getState().audioIndex).toBe(1);

    useStore.getState().clearAudioQueue();
    expect(useStore.getState().audioQueue).toHaveLength(0);
    expect(useStore.getState().audioIndex).toBe(-1);
  });
});
