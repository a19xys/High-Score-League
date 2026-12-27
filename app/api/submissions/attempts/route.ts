import { attemptRequest } from "@/lib/api/attempts";
export const runtime = "nodejs";
export function POST(request:Request){return attemptRequest(request,"submit");}
