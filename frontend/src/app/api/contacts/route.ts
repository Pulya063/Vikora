import { proxyToBackend } from '../../../lib/backendProxy';
import { checkPublicGet, EdgeRejection, rejection } from '../../../lib/edgeValidation';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  try { checkPublicGet(request); } catch (error) { if (error instanceof EdgeRejection) return rejection(error); throw error; }
  return proxyToBackend(request, 'contacts');
}
