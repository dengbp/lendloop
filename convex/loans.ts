import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import {
  canRespondToLoan,
  canViewAllLoans,
  requireAuthenticatedUser,
} from "./lib/rbac";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertValidDateRange(startDate: string, endDate: string): void {
  if (!ISO_DATE_RE.test(startDate) || !ISO_DATE_RE.test(endDate)) {
    throw new ConvexError("VALIDATION: Dates must use YYYY-MM-DD format.");
  }
  if (endDate < startDate) {
    throw new ConvexError("VALIDATION: End date must be on or after start date.");
  }
}

/**
 * Borrower requests to borrow an available tool for a date range.
 * Triggers signed n8n Request Notification workflow asynchronously via Convex scheduler.
 */
export const createBorrowRequest = mutation({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    endDate: v.string(),
  },
  handler: async (ctx, args) => {
    const borrower = await requireAuthenticatedUser(ctx);
    assertValidDateRange(args.startDate, args.endDate);

    const tool = await ctx.db.get(args.toolId);
    if (!tool) {
      throw new ConvexError("NOT_FOUND: Tool does not exist.");
    }
    if (tool.ownerId === borrower._id) {
      throw new ConvexError("VALIDATION: You cannot request to borrow your own tool.");
    }
    if (!tool.isAvailable) {
      throw new ConvexError("CONFLICT: This tool is currently loaned out.");
    }

    // Prevent duplicate pending requests by the same borrower for the same tool
    const existing = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", borrower._id))
      .collect();
    if (existing.some((l) => l.toolId === args.toolId && l.status === "pending")) {
      throw new ConvexError("CONFLICT: You already have a pending request for this tool.");
    }

    const now = Date.now();
    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      ownerId: tool.ownerId,
      borrowerId: borrower._id,
      startDate: args.startDate,
      endDate: args.endDate,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    });

    const owner = await ctx.db.get(tool.ownerId);

    // Trigger signed n8n webhook asynchronously (data-minimized payload)
    await ctx.scheduler.runAfter(0, internal.automation.dispatchRequestWebhook, {
      idempotencyKey: `req:${loanId}:pending:${now}`,
      loanId,
      eventType: "request_created",
      toolName: tool.name,
      status: "pending",
      startDate: args.startDate,
      endDate: args.endDate,
      recipientAlias: owner?.displayName ?? "Tool Owner",
      recipientRole: "owner",
    });

    return loanId;
  },
});

/**
 * Tool owner approves or declines an incoming request.
 * Strictly enforced server-side: ONLY the tool owner can approve/decline.
 */
export const respondToBorrowRequest = mutation({
  args: {
    loanId: v.id("loans"),
    decision: v.union(v.literal("approve"), v.literal("decline")),
  },
  handler: async (ctx, args) => {
    const actor = await requireAuthenticatedUser(ctx);
    const loan = await ctx.db.get(args.loanId);
    if (!loan) {
      throw new ConvexError("NOT_FOUND: Loan request not found.");
    }
    if (!canRespondToLoan(actor, loan, args.decision)) {
      throw new ConvexError("FORBIDDEN: Only the tool owner can approve or decline this request.");
    }
    if (loan.status !== "pending") {
      throw new ConvexError(`CONFLICT: Cannot ${args.decision} a request in '${loan.status}' state.`);
    }

    const tool = await ctx.db.get(loan.toolId);
    if (!tool) {
      throw new ConvexError("NOT_FOUND: Associated tool no longer exists.");
    }

    const now = Date.now();
    const nextStatus = args.decision === "approve" ? "approved" : "declined";

    if (args.decision === "approve") {
      if (!tool.isAvailable) {
        throw new ConvexError("CONFLICT: Tool is already loaned out on another approved request.");
      }
      await ctx.db.patch(tool._id, { isAvailable: false, updatedAt: now });
    }

    await ctx.db.patch(loan._id, { status: nextStatus, updatedAt: now });

    const borrower = await ctx.db.get(loan.borrowerId);

    await ctx.scheduler.runAfter(0, internal.automation.dispatchRequestWebhook, {
      idempotencyKey: `req:${loan._id}:${nextStatus}:${now}`,
      loanId: loan._id,
      eventType: nextStatus === "approved" ? "request_approved" : "request_declined",
      toolName: tool.name,
      status: nextStatus,
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipientAlias: borrower?.displayName ?? "Borrower",
      recipientRole: "borrower",
    });

    return { ok: true, status: nextStatus };
  },
});

/**
 * Marks an approved loan as returned and restores tool availability.
 * Only the tool owner or the borrower may mark a loan returned.
 */
export const markLoanReturned = mutation({
  args: {
    loanId: v.id("loans"),
  },
  handler: async (ctx, args) => {
    const actor = await requireAuthenticatedUser(ctx);
    const loan = await ctx.db.get(args.loanId);
    if (!loan) {
      throw new ConvexError("NOT_FOUND: Loan not found.");
    }
    if (!canRespondToLoan(actor, loan, "return")) {
      throw new ConvexError("FORBIDDEN: Only the lender or borrower can mark this loan returned.");
    }
    if (loan.status !== "approved") {
      throw new ConvexError("CONFLICT: Only approved active loans can be marked returned.");
    }

    const now = Date.now();
    await ctx.db.patch(loan._id, { status: "returned", updatedAt: now });

    const tool = await ctx.db.get(loan.toolId);
    if (tool) {
      await ctx.db.patch(tool._id, { isAvailable: true, updatedAt: now });
    }

    const owner = await ctx.db.get(loan.ownerId);
    await ctx.scheduler.runAfter(0, internal.automation.dispatchRequestWebhook, {
      idempotencyKey: `req:${loan._id}:returned:${now}`,
      loanId: loan._id,
      eventType: "loan_returned",
      toolName: tool?.name ?? "Tool",
      status: "returned",
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipientAlias: owner?.displayName ?? "Tool Owner",
      recipientRole: "owner",
    });

    return { ok: true };
  },
});

async function hydrateLoans(
  ctx: { db: { get: (id: any) => Promise<any> } },
  loans: any[]
) {
  return await Promise.all(
    loans.map(async (loan) => {
      const [tool, owner, borrower] = await Promise.all([
        ctx.db.get(loan.toolId),
        ctx.db.get(loan.ownerId),
        ctx.db.get(loan.borrowerId),
      ]);
      return {
        _id: loan._id,
        toolId: loan.toolId,
        toolName: tool?.name ?? "Removed tool",
        toolCategory: tool?.category ?? "other",
        ownerDisplayName: owner?.displayName ?? "Neighbor",
        ownerIsTrustedLender: owner?.isTrustedLender ?? false,
        borrowerDisplayName: borrower?.displayName ?? "Neighbor",
        startDate: loan.startDate,
        endDate: loan.endDate,
        status: loan.status,
        lastReminderDate: loan.lastReminderDate,
        lastAutomationSummary: loan.lastAutomationSummary,
        lastAutomationAt: loan.lastAutomationAt,
        createdAt: loan.createdAt,
      };
    })
  );
}

export const listMyRequests = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireAuthenticatedUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", actor._id))
      .order("desc")
      .collect();
    return await hydrateLoans(ctx, loans);
  },
});

export const listIncomingRequests = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireAuthenticatedUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", actor._id))
      .order("desc")
      .collect();
    return await hydrateLoans(ctx, loans);
  },
});

/**
 * Admin-only: view all loans across the neighborhood board.
 */
export const listAllLoansForAdmin = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireAuthenticatedUser(ctx);
    if (!canViewAllLoans(actor)) {
      throw new ConvexError("FORBIDDEN: Only admins can view all loans.");
    }
    const loans = await ctx.db.query("loans").order("desc").collect();
    return await hydrateLoans(ctx, loans);
  },
});
