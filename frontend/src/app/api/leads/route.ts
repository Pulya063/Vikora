import { proxyToBackend } from '../../../lib/backendProxy';
import { checkLeadRequest, EdgeRejection, rejection } from '../../../lib/edgeValidation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let body: ArrayBuffer;
  try { body = await checkLeadRequest(request); } catch (error) { if (error instanceof EdgeRejection) return rejection(error); throw error; }
  return proxyToBackend(request, 'leads', body);
}
