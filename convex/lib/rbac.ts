import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export type UserRole = "user" | "admin";

/**
 * Pure authorization helpers — exported separately so unit tests can verify every RBAC rule
 * without needing a live Convex deployment.
 */
export function canModifyTool(
  actor: Pick<Doc<"users">, "_id" | "role">,
  tool: Pick<Doc<"tools">, "ownerId">,
  action: "edit" | "delete"
): boolean {
  if (tool.ownerId === actor._id) {
    return true;
  }
  // Admins can remove any listing, while edit stays scoped to the listing owner
  if (action === "delete" && actor.role === "admin") {
    return true;
  }
  return false;
}

export function canRespondToLoan(
  actor: Pick<Doc<"users">, "_id" | "role">,
  loan: Pick<Doc<"loans">, "ownerId" | "borrowerId">,
  action: "approve" | "decline" | "return" | "cancel"
): boolean {
  if (action === "approve" || action === "decline") {
    return loan.ownerId === actor._id;
  }
  if (action === "cancel") {
    return loan.borrowerId === actor._id;
  }
  if (action === "return") {
    return loan.ownerId === actor._id || loan.borrowerId === actor._id;
  }
  return false;
}

export function canManageTrustedLender(actor: Pick<Doc<"users">, "role">): boolean {
  return actor.role === "admin";
}

export function canViewAllLoans(actor: Pick<Doc<"users">, "role">): boolean {
  return actor.role === "admin";
}

/**
 * Resolves the authenticated Convex user record from the Clerk JWT identity.
 * Enforces server-side authentication on every protected query/mutation.
 */
export async function requireAuthenticatedUser(
  ctx: QueryCtx | MutationCtx
): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError("UNAUTHENTICATED: Please sign in to perform this action.");
  }

  const user = await ctx.db
    .query("users")
    .withIndex("by_clerk_id", (q) => q.eq("clerkId", identity.subject))
    .unique();

  if (!user) {
    throw new ConvexError(
      "USER_NOT_PROVISIONED: Complete initial user sync before performing actions."
    );
  }
  return user;
}

export async function requireAdminUser(
  ctx: QueryCtx | MutationCtx
): Promise<Doc<"users">> {
  const user = await requireAuthenticatedUser(ctx);
  if (user.role !== "admin") {
    throw new ConvexError("FORBIDDEN: Admin role is required for this operation.");
  }
  return user;
}
