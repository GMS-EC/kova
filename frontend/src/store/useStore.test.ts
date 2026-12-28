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
});
