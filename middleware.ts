import { getToken } from "next-auth/jwt";
import { NextResponse, type NextRequest } from "next/server";
import { hasRole, pageRoles } from "@/src/lib/rbac";

export async function middleware(request: NextRequest) {
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });
  const { pathname } = request.nextUrl;

  if (!token?.id) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("callbackUrl", `${pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(loginUrl);
  }

  if (!hasRole(token.role, pageRoles(pathname))) {
    return NextResponse.redirect(new URL("/forbidden", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/stock",
    "/costing",
    "/planning",
    "/settings",
    "/records/:path*",
    "/admin/:path*",
    "/salesman/:path*",
    "/production/:path*",
    "/accountant/:path*",
    "/owner/:path*",
  ],
};
