import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  api,
  setApiNodeId,
  setElevationHandler,
  setUnauthorizedHandler,
} from './client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('api client', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    setApiNodeId(null);
    setElevationHandler(null);
    setUnauthorizedHandler(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('retries automatically after 428 when elevationHandler resolves true', async () => {
    const elevationHandler = vi.fn(async () => true);
    setElevationHandler(elevationHandler);

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ detail: 'Modo elevado requerido' }, 428))
      .mockResolvedValueOnce(jsonResponse({ ok: true, item: { name: 'file.txt' } }, 200));

    const res = await api.chown('/host/etc/hosts', 'root', 'root', false);
    expect(elevationHandler).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ ok: true, item: { name: 'file.txt' } });
  });

  it('throws ApiError 428 when elevationHandler resolves false', async () => {
    const elevationHandler = vi.fn(async () => false);
    setElevationHandler(elevationHandler);

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Cancelado' }, 428));

    await expect(api.chown('/host/etc/hosts', 'root', 'root', false)).rejects.toMatchObject({
      name: 'Error',
      status: 428,
      message: 'Cancelado',
    });
    expect(elevationHandler).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('calls unauthorizedHandler on 401 except for login and elevate endpoints', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'No autorizado' }, 401));
    await expect(api.systemInfo()).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Credenciales inválidas' }, 401));
    await expect(api.login('admin', 'wrong')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Contraseña incorrecta' }, 401));
    await expect(api.elevate('wrong')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('adds X-Kova-Node header when active node id is set', async () => {
    setApiNodeId(7);
    fetchMock.mockResolvedValueOnce(jsonResponse({ app_name: 'Kova' }, 200));

    await api.systemInfo();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    const headers = init?.headers as Record<string, string>;
    expect(headers['X-Kova-Node']).toBe('7');
  });

  it('listDirForNode overrides active node header including null for local', async () => {
    setApiNodeId(7);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ current_path: '/', root_id: 'r', breadcrumbs: [], items: [], total: 0 }, 200))
      .mockResolvedValueOnce(jsonResponse({ current_path: '/', root_id: 'r', breadcrumbs: [], items: [], total: 0 }, 200));

    await api.listDirForNode(null, '/', false, 'name', 'asc');
    const localHeaders = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(localHeaders['X-Kova-Node']).toBeUndefined();

    await api.listDirForNode(3, '/', false, 'name', 'asc');
    const remoteHeaders = fetchMock.mock.calls[1][1]?.headers as Record<string, string>;
    expect(remoteHeaders['X-Kova-Node']).toBe('3');
  });

  it('cancelTask routes cancellation to explicit nodeIdOverride', async () => {
    setApiNodeId(7);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ task: { id: 'abc', status: 'cancelled' } }, 200))
      .mockResolvedValueOnce(jsonResponse({ task: { id: 'xyz', status: 'cancelled' } }, 200));

    await api.cancelTask('abc', null);
    const localHeaders = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(localHeaders['X-Kova-Node']).toBeUndefined();

    await api.cancelTask('xyz', 7);
    const remoteHeaders = fetchMock.mock.calls[1][1]?.headers as Record<string, string>;
    expect(remoteHeaders['X-Kova-Node']).toBe('7');
  });
});
