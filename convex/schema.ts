import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const TOOL_CATEGORIES = [
  "power tools",
  "garden",
  "kitchen",
  "camping",
  "other",
] as const;

export const TOOL_CONDITIONS = [
  "like new",
  "good",
  "fair",
] as const;

export default defineSchema({
  users: defineTable({
    clerkId: v.string(),
    displayName: v.string(),
    // Kept minimal & never exposed on public endpoints
    contactChannel: v.optional(v.string()),
    role: v.union(v.literal("user"), v.literal("admin")),
    isTrustedLender: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_clerk_id", ["clerkId"])
    .index("by_role", ["role"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: v.union(
      v.literal("power tools"),
      v.literal("garden"),
      v.literal("kitchen"),
      v.literal("camping"),
      v.literal("other")
    ),
    condition: v.union(
      v.literal("like new"),
      v.literal("good"),
      v.literal("fair")
    ),
    description: v.string(),
    isAvailable: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"])
    .index("by_availability", ["isAvailable"]),

  loans: defineTable({
    toolId: v.id("tools"),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(), // ISO YYYY-MM-DD
    endDate: v.string(),   // ISO YYYY-MM-DD
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("declined"),
      v.literal("returned"),
      v.literal("cancelled")
    ),
    lastReminderDate: v.optional(v.string()), // YYYY-MM-DD for quick overdue dedupe
    lastAutomationSummary: v.optional(v.string()),
    lastAutomationAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_tool", ["toolId"])
    .index("by_owner", ["ownerId"])
    .index("by_borrower", ["borrowerId"])
    .index("by_status", ["status"]),

  automationEvents: defineTable({
    idempotencyKey: v.string(),
    loanId: v.optional(v.id("loans")),
    workflow: v.union(
      v.literal("request_notification"),
      v.literal("overdue_reminder"),
      v.literal("error_handler")
    ),
    status: v.union(v.literal("sent"), v.literal("failed")),
    summary: v.string(),
    createdAt: v.number(),
  })
    .index("by_idempotency_key", ["idempotencyKey"])
    .index("by_loan", ["loanId"]),
});
