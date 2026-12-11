import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import {
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  signWebhookPayload,
} from "./lib/security";

/**
 * Outbound Convex -> n8n Webhook Action.
 * Signs the minimized JSON payload with HMAC-SHA256 and includes bounded retries.
 */
export const dispatchRequestWebhook = internalAction({
  args: {
    idempotencyKey: v.string(),
    loanId: v.id("loans"),
    eventType: v.string(),
    toolName: v.string(),
    status: v.string(),
    startDate: v.string(),
    endDate: v.string(),
    recipientAlias: v.string(),
    recipientRole: v.union(v.literal("owner"), v.literal("borrower")),
  },
  handler: async (ctx, args) => {
    const webhookUrl = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.LENDLOOP_WEBHOOK_SECRET;

    if (!webhookUrl || !secret) {
      // Log visibly instead of failing silently when local env isn't wired yet
      await ctx.runMutation(internal.automation.recordAutomationEvent, {
        idempotencyKey: `${args.idempotencyKey}:unconfigured`,
        loanId: args.loanId,
        workflow: "request_notification",
        status: "failed",
        summary: "Webhook skipped: N8N_REQUEST_WEBHOOK_URL or LENDLOOP_WEBHOOK_SECRET not configured",
      });
      return { ok: false, reason: "not_configured" };
    }

    // Strict data minimization: only fields strictly needed for notification
    const payloadObj = {
      idempotencyKey: args.idempotencyKey,
      eventType: args.eventType,
      loanId: args.loanId,
      toolName: args.toolName,
      status: args.status,
      startDate: args.startDate,
      endDate: args.endDate,
      recipientAlias: args.recipientAlias,
      recipientRole: args.recipientRole,
    };
    const rawBody = JSON.stringify(payloadObj);

    const maxAttempts = 3;
    let lastErr = "";

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const timestamp = Math.floor(Date.now() / 1000);
        const signature = await signWebhookPayload(rawBody, secret, timestamp);

        const response = await fetch(webhookUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [SIGNATURE_HEADER]: signature,
            [TIMESTAMP_HEADER]: String(timestamp),
          },
          body: rawBody,
        });

        if (response.ok) {
          await ctx.runMutation(internal.automation.recordAutomationEvent, {
            idempotencyKey: args.idempotencyKey,
            loanId: args.loanId,
            workflow: "request_notification",
            status: "sent",
            summary: `Notification dispatched (${args.status})`,
          });
          return { ok: true, attempt };
        }
        lastErr = `HTTP ${response.status}`;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
      // Bounded backoff between attempts
      await new Promise((resolve) => setTimeout(resolve, attempt * 400));
    }

    await ctx.runMutation(internal.automation.recordAutomationEvent, {
      idempotencyKey: `${args.idempotencyKey}:failed`,
      loanId: args.loanId,
      workflow: "request_notification",
      status: "failed",
      summary: `Webhook delivery failed after ${maxAttempts} attempts (${lastErr})`,
    });
    return { ok: false, error: lastErr };
  },
});

/**
 * Internal query backing GET /api/overdue-loans (called daily by n8n Overdue Reminders workflow).
 * Returns ONLY minimal non-sensitive fields for approved loans whose endDate < todayISO
 * and that have not already received a reminder today.
 */
export const getOverdueLoansForAutomation = internalQuery({
  args: {
    todayIso: v.string(),
  },
  handler: async (ctx, args) => {
    const approvedLoans = await ctx.db
      .query("loans")
      .withIndex("by_status", (q) => q.eq("status", "approved"))
      .collect();

    const overdue = approvedLoans.filter(
      (loan) => loan.endDate < args.todayIso && loan.lastReminderDate !== args.todayIso
    );

    return await Promise.all(
      overdue.map(async (loan) => {
        const [tool, borrower] = await Promise.all([
          ctx.db.get(loan.toolId),
          ctx.db.get(loan.borrowerId),
        ]);
        return {
          loanId: loan._id,
          toolName: tool?.name ?? "Borrowed Tool",
          borrowerAlias: borrower?.displayName ?? "Neighbor",
          endDate: loan.endDate,
          idempotencyKey: `overdue:${loan._id}:${args.todayIso}`,
        };
      })
    );
  },
});

/**
 * Idempotent write-back mutation for n8n workflows.
 * If an identical idempotencyKey was already recorded, returns { deduplicated: true }
 * without creating duplicate audit entries or overwriting loan state.
 */
export const recordAutomationEvent = internalMutation({
  args: {
    idempotencyKey: v.string(),
    loanId: v.optional(v.id("loans")),
    workflow: v.union(
      v.literal("request_notification"),
      v.literal("overdue_reminder"),
      v.literal("error_handler")
    ),
    status: v.union(v.literal("sent"), v.literal("failed")),
    summary: v.string(),
    reminderDateIso: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotency_key", (q) =>
        q.eq("idempotencyKey", args.idempotencyKey)
      )
      .unique();

    if (existing) {
      return { ok: true, deduplicated: true, eventId: existing._id };
    }

    const now = Date.now();
    const eventId = await ctx.db.insert("automationEvents", {
      idempotencyKey: args.idempotencyKey,
      loanId: args.loanId,
      workflow: args.workflow,
      status: args.status,
      summary: args.summary,
      createdAt: now,
    });

    if (args.loanId) {
      const loan = await ctx.db.get(args.loanId);
      if (loan) {
        const patch: Record<string, unknown> = {
          lastAutomationSummary: args.summary,
          lastAutomationAt: now,
          updatedAt: now,
        };
        if (args.workflow === "overdue_reminder" && args.status === "sent" && args.reminderDateIso) {
          patch.lastReminderDate = args.reminderDateIso;
        }
        await ctx.db.patch(args.loanId, patch);
      }
    }

    return { ok: true, deduplicated: false, eventId };
  },
});
