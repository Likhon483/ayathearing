import { NextRequest } from "next/server";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { listRecentFacebookCommentLogs } from "@/lib/facebook/service";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function GET(request: NextRequest) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  try {
    const logs = await listRecentFacebookCommentLogs(60);
    return jsonWithCors(request, { logs }, { status: 200 });
  } catch (error) {
    console.error("[GET /api/admin/facebook/comments] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to load Facebook comment logs." },
      { status: 500 },
    );
  }
}
