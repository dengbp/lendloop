import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  canManageTrustedLender,
  requireAdminUser,
  requireAuthenticatedUser,
} from "./lib/rbac";

/**
 * Upserts the signed-in Clerk user into Convex.
 * Role assignment is strictly server-controlled:
 * - Reads optional `publicMetadata.role === "admin"` from the verified Clerk JWT token claim if configured,
 *   otherwise defaults to `"user"`. Client payloads can NEVER self-escalate to admin.
 */
export const syncCurrentUser = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new ConvexError("UNAUTHENTICATED");
    }

    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerk_id", (q) => q.eq("clerkId", identity.subject))
      .unique();

    const displayName =
      identity.name ||
      [identity.givenName, identity.familyName].filter(Boolean).join(" ") ||
      identity.nickname ||
      "Neighbor";

    // Optional Clerk custom JWT claim `role: "admin"` (configured only in Clerk dashboard)
    const jwtRole = (identity as Record<string, unknown>).role === "admin" ? "admin" : "user";

    if (existing) {
      await ctx.db.patch(existing._id, {
        displayName,
        // Preserve admin role if already granted in DB or Clerk JWT
        role: existing.role === "admin" || jwtRole === "admin" ? "admin" : "user",
      });
      return existing._id;
    }

    return await ctx.db.insert("users", {
      clerkId: identity.subject,
      displayName,
      contactChannel: identity.email ?? undefined,
      role: jwtRole,
      isTrustedLender: false,
      createdAt: Date.now(),
    });
  },
});

export const getCurrentUser = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;

    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_id", (q) => q.eq("clerkId", identity.subject))
      .unique();

    if (!user) return null;

    return {
      _id: user._id,
      displayName: user.displayName,
      role: user.role,
      isTrustedLender: user.isTrustedLender,
    };
  },
});

/**
 * Admin-only: list lenders so an admin can toggle the "Trusted Lender" badge.
 */
export const listUsersForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdminUser(ctx);
    const users = await ctx.db.query("users").collect();
    // Data minimization: omit raw email/contactChannel from admin list UI
    return users.map((u) => ({
      _id: u._id,
      displayName: u.displayName,
      role: u.role,
      isTrustedLender: u.isTrustedLender,
      createdAt: u.createdAt,
    }));
  },
});

/**
 * Admin-only: mark or unmark a lender as "Trusted Lender".
 */
export const setTrustedLender = mutation({
  args: {
    targetUserId: v.id("users"),
    isTrusted: v.boolean(),
  },
  handler: async (ctx, args) => {
    const actor = await requireAuthenticatedUser(ctx);
    if (!canManageTrustedLender(actor)) {
      throw new ConvexError("FORBIDDEN: Only admins can mark a lender as Trusted Lender.");
    }

    const target = await ctx.db.get(args.targetUserId);
    if (!target) {
      throw new ConvexError("NOT_FOUND: Target user does not exist.");
    }

    await ctx.db.patch(args.targetUserId, {
      isTrustedLender: args.isTrusted,
    });

    return { ok: true, targetUserId: args.targetUserId, isTrusted: args.isTrusted };
  },
});
