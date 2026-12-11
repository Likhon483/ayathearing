import { NextRequest } from "next/server";
import { handleCorsPreflight } from "@/lib/cors";
import { handleMetaTrackPost } from "@/lib/meta/track";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function POST(request: NextRequest) {
  return handleMetaTrackPost(request);
}
