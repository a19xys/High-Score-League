import { attemptRequest } from '@/lib/api/attempts';
export const runtime = 'nodejs';
export async function PATCH(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  return attemptRequest(request, 'revoke', (await params).sessionId);
}
