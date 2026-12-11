import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { canModifyTool, requireAuthenticatedUser } from "./lib/rbac";

const categoryValidator = v.union(
  v.literal("power tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("other")
);

const conditionValidator = v.union(
  v.literal("like new"),
  v.literal("good"),
  v.literal("fair")
);

/**
 * PUBLIC READ-ONLY QUERY — strict data minimization!
 * Returns ONLY available tools with { _id, name, category } — NO owner details,
 * NO internal user IDs, NO contact info.
 */
export const listPublicAvailableTools = query({
  args: {},
  handler: async (ctx) => {
    const available = await ctx.db
      .query("tools")
      .withIndex("by_availability", (q) => q.eq("isAvailable", true))
      .order("desc")
      .collect();

    return available.map((t) => ({
      _id: t._id,
      name: t.name,
      category: t.category,
    }));
  },
});

/**
 * AUTHENTICATED QUERY — returns all tools with availability status & filterable by category,
 * plus whether the owner is a Trusted Lender (without leaking owner contact PII).
 */
export const listToolsAuthenticated = query({
  args: {
    category: v.optional(categoryValidator),
  },
  handler: async (ctx, args) => {
    const actor = await requireAuthenticatedUser(ctx);

    const tools = args.category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category", (q) => q.eq("category", args.category!))
          .order("desc")
          .collect()
      : await ctx.db.query("tools").order("desc").collect();

    const ownerCache = new Map<string, { displayName: string; isTrustedLender: boolean }>();

    return await Promise.all(
      tools.map(async (tool) => {
        const key = String(tool.ownerId);
        let ownerInfo = ownerCache.get(key);
        if (!ownerInfo) {
          const owner = await ctx.db.get(tool.ownerId);
          ownerInfo = {
            displayName: owner?.displayName ?? "Neighbor",
            isTrustedLender: owner?.isTrustedLender ?? false,
          };
          ownerCache.set(key, ownerInfo);
        }

        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          isAvailable: tool.isAvailable,
          ownerId: tool.ownerId,
          ownerDisplayName: ownerInfo.displayName,
          ownerIsTrustedLender: ownerInfo.isTrustedLender,
          isOwnedByMe: tool.ownerId === actor._id,
          canDelete: canModifyTool(actor, tool, "delete"),
          createdAt: tool.createdAt,
        };
      })
    );
  },
});

export const listMyListings = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireAuthenticatedUser(ctx);
    return await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", actor._id))
      .order("desc")
      .collect();
  },
});

export const createTool = mutation({
  args: {
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = await requireAuthenticatedUser(ctx);
    const name = args.name.trim();
    const description = args.description.trim();

    if (name.length < 2 || name.length > 80) {
      throw new ConvexError("VALIDATION: Tool name must be between 2 and 80 characters.");
    }
    if (description.length < 5 || description.length > 500) {
      throw new ConvexError("VALIDATION: Description must be between 5 and 500 characters.");
    }

    const now = Date.now();
    return await ctx.db.insert("tools", {
      ownerId: actor._id,
      name,
      category: args.category,
      condition: args.condition,
      description,
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateTool = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = await requireAuthenticatedUser(ctx);
    const tool = await ctx.db.get(args.toolId);
    if (!tool) {
      throw new ConvexError("NOT_FOUND: Tool does not exist.");
    }
    if (!canModifyTool(actor, tool, "edit")) {
      throw new ConvexError("FORBIDDEN: You can only edit your own tool listings.");
    }

    const name = args.name.trim();
    const description = args.description.trim();
    if (name.length < 2 || name.length > 80) {
      throw new ConvexError("VALIDATION: Tool name must be between 2 and 80 characters.");
    }
    if (description.length < 5 || description.length > 500) {
      throw new ConvexError("VALIDATION: Description must be between 5 and 500 characters.");
    }

    await ctx.db.patch(args.toolId, {
      name,
      category: args.category,
      condition: args.condition,
      description,
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});

export const deleteTool = mutation({
  args: {
    toolId: v.id("tools"),
  },
  handler: async (ctx, args) => {
    const actor = await requireAuthenticatedUser(ctx);
    const tool = await ctx.db.get(args.toolId);
    if (!tool) {
      throw new ConvexError("NOT_FOUND: Tool does not exist.");
    }
    if (!canModifyTool(actor, tool, "delete")) {
      throw new ConvexError("FORBIDDEN: Only the owner or an admin can delete this listing.");
    }

    // Prevent deleting a tool that currently has an active approved loan
    const activeLoans = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", args.toolId))
      .collect();
    if (activeLoans.some((l) => l.status === "approved")) {
      throw new ConvexError(
        "CONFLICT: Cannot delete a tool while it is actively loaned out. Mark it returned first."
      );
    }

    await ctx.db.delete(args.toolId);
    return { ok: true };
  },
});
