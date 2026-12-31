import { describe, expect, it, vi } from 'vitest';
import { load } from './+page';
import { formatCurrency } from '$lib/formatters';

function event(id: string, fetch: typeof globalThis.fetch) {
  return { params: { id }, fetch } as Parameters<typeof load>[0];
}

describe('detalle de comprobante', () => {
  it.each(['36', 'otro:36', 'factura:', 'factura:36abc', 'file:0', 'factura:36:2'])(
    'returns 404 without fetching data for invalid id %s',
    async (id) => {
      const fetch = vi.fn<typeof globalThis.fetch>();
      await expect(load(event(id, fetch))).rejects.toMatchObject({ status: 404 });
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it('returns 404 for a missing prefixed id', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
      if (url === '/api/categories') return Response.json({ items: [] });
      return new Response(null, { status: 404 });
    });
    await expect(load(event('factura:36', fetch))).rejects.toMatchObject({ status: 404 });
  });

  it('does not disguise a backend failure as a missing record', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
      if (url === '/api/categories') return Response.json({ items: [] });
      return new Response(null, { status: 500 });
    });
    await expect(load(event('factura:36', fetch))).rejects.toThrow(
      'No se pudo cargar el comprobante'
    );
  });

  it.each([null, 0])('preserves the reported total %s in the loaded invoice', async (total) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
      if (url === '/api/categories') return Response.json({ items: [] });
      if (url !== '/api/invoices/36') throw new Error(`Unexpected URL: ${url}`);
      return Response.json({ invoice: { id: 36, total, emitterCuit: '30-12345678-9' } });
    });
    const result = await load(event('factura:36', fetch));
    if (!result) throw new Error('Expected a loaded invoice');
    const { comprobante } = result;
    expect(comprobante.kind).toBe('factura');
    expect(comprobante.final?.total).toBe(total);
    expect(formatCurrency(comprobante.final?.total)).toBe(total === null ? '—' : '$0,00');
  });

  it('keeps the expected-to-invoice redirect', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
      if (url === '/api/categories') return Response.json({ items: [] });
      if (url === '/api/invoices?expectedInvoiceId=36')
        return Response.json({ invoices: [{ id: 7 }] });
      throw new Error(`Unexpected URL: ${url}`);
    });
    await expect(load(event('expected:36', fetch))).rejects.toMatchObject({
      status: 302,
      location: '/comprobantes/factura:7',
    });
  });

  it.each(['file', 'pending'])(
    'keeps the %s alias for files with linked invoices',
    async (prefix) => {
      const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
        if (url === '/api/categories') return Response.json({ items: [] });
        if (url === '/api/files/36') return Response.json({ file: { id: 36 } });
        if (url === '/api/invoices?fileId=36') return Response.json({ invoices: [{ id: 7 }] });
        throw new Error(`Unexpected URL: ${url}`);
      });
      await expect(load(event(`${prefix}:36`, fetch))).rejects.toMatchObject({
        status: 302,
        location: '/comprobantes/factura:7',
      });
    }
  );
});
