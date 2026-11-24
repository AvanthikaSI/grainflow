import { getServerSession, type NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { z } from "zod";
import { connectDB } from "@/src/lib/db";
import { verifyPassword } from "@/src/lib/password";
import { User } from "@/src/models";
import { isRole, type Role } from "@/src/lib/rbac";

const credentialsSchema = z.object({
  identifier: z.string().min(1),
  password: z.string().min(1),
});

export const authOptions: NextAuthOptions = {
  secret: process.env.NEXTAUTH_SECRET,
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  pages: { signIn: "/login", error: "/login" },
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        identifier: { label: "Email or username", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(raw) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;
        const identifier = parsed.data.identifier.trim().toLowerCase();
        await connectDB();
        const user = await User.findOne({
          $or: [{ email: identifier }, { username: identifier }],
          isActive: true,
        }).select("+passwordHash").lean();
        if (!user || !user.passwordHash) return null;
        const valid = await verifyPassword(parsed.data.password, String(user.passwordHash));
        if (!valid) return null;
        const role = isRole(user.role) ? user.role : null;
        if (!role) return null;
        return {
          id: String(user._id),
          name: user.name,
          email: user.email,
          role,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = (user as { id?: string }).id;
        token.role = (user as { role?: Role }).role;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = String(token.id ?? "");
        session.user.role = token.role;
      }
      return session;
    },
  },
};

export function getServerAuthSession() {
  return getServerSession(authOptions);
}
