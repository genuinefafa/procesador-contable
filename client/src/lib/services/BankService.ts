/**
 * Client service for /api/bank: movements (bronze + silver), imports and the
 * fixed class/category catalog.
 */

import { accountToPath } from '@shared/bank';
import type { ApiResult } from './ComprobanteService';
import type {
  BankCatalog,
  BankImport,
  BankImportResponse,
  BankMovement,
  BankMovementDetail,
} from './BankService.types';

export type * from './BankService.types';

async function errorOf(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? fallback;
}

class BankService {
  /** Every current movement (the whole history, about 2600 rows); filtering is local. */
  async getMovements(): Promise<ApiResult<BankMovement[]>> {
    try {
      const response = await fetch('/api/bank/movements');
      if (!response.ok) {
        return {
          success: false,
          error: await errorOf(response, 'No se pudieron cargar los movimientos.'),
        };
      }
      const data = (await response.json()) as { movements: BankMovement[] };
      return { success: true, data: data.movements };
    } catch (err) {
      console.error('Error fetching bank movements:', err);
      return { success: false, error: 'No se pudieron cargar los movimientos.' };
    }
  }

  async getMovement(
    account: string,
    transactionNumber: number
  ): Promise<ApiResult<BankMovementDetail>> {
    try {
      const response = await fetch(
        `/api/bank/movements/${accountToPath(account)}/${transactionNumber}`
      );
      if (!response.ok) {
        return {
          success: false,
          error: await errorOf(response, 'No se pudo cargar el movimiento.'),
        };
      }
      const data = (await response.json()) as { movement: BankMovementDetail };
      return { success: true, data: data.movement };
    } catch (err) {
      console.error('Error fetching bank movement:', err);
      return { success: false, error: 'No se pudo cargar el movimiento.' };
    }
  }

  async getImports(): Promise<ApiResult<BankImport[]>> {
    try {
      const response = await fetch('/api/bank/imports');
      if (!response.ok) {
        return { success: false, error: 'No se pudieron cargar las importaciones.' };
      }
      const data = (await response.json()) as { imports: BankImport[] };
      return { success: true, data: data.imports };
    } catch (err) {
      console.error('Error fetching bank imports:', err);
      return { success: false, error: 'No se pudieron cargar las importaciones.' };
    }
  }

  async getCatalog(): Promise<ApiResult<BankCatalog>> {
    try {
      const response = await fetch('/api/bank/categories');
      if (!response.ok) {
        return { success: false, error: 'No se pudieron cargar las categorías.' };
      }
      const data = (await response.json()) as BankCatalog;
      return { success: true, data: { classes: data.classes, categories: data.categories } };
    } catch (err) {
      console.error('Error fetching bank categories:', err);
      return { success: false, error: 'No se pudieron cargar las categorías.' };
    }
  }

  /** Uploads the ICBC movements JSON: the server stores it, imports and classifies. */
  async importFile(file: File): Promise<ApiResult<BankImportResponse>> {
    try {
      const form = new FormData();
      form.append('file', file);
      const response = await fetch('/api/bank/imports', { method: 'POST', body: form });
      if (!response.ok) {
        return {
          success: false,
          error: await errorOf(response, 'No se pudo importar el archivo.'),
        };
      }
      return { success: true, data: (await response.json()) as BankImportResponse };
    } catch (err) {
      console.error('Error importing bank file:', err);
      return { success: false, error: 'No se pudo importar el archivo.' };
    }
  }
}

export const bankService = new BankService();
