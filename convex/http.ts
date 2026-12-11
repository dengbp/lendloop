import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { httpAction } from "./_generated/server";
import {
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  verifyWebhookSignature,
} from "./lib/security";

const http = httpRouter();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function authenticateInboundN8nRequest(
  request: Request,
  rawBody: string
): Promise<Response | null> {
  const secret = process.env.LENDLOOP_WEBHOOK_SECRET ?? "";
  const result = await verifyWebhookSignature({
    payload: rawBody,
    signatureHeader: request.headers.get(SIGNATURE_HEADER),
    timestampHeader: request.headers.get(TIMESTAMP_HEADER),
    secret,
  });

  if (!result.valid) {
    return jsonResponse({ error: "Unauthorized", detail: result.reason }, 401);
  }
  return null;
}

/**
 * GET /api/overdue-loans
 * Authenticated via HMAC signature over `${timestamp}.GET:/api/overdue-loans`.
 * Called daily by the n8n Overdue Reminders workflow.
 */
http.route({
  path: "/api/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const authErr = await authenticateInboundN8nRequest(request, "GET:/api/overdue-loans");
    if (authErr) return authErr;

    const url = new URL(request.url);
    const todayIso =
      url.searchParams.get("today") || new Date().toISOString().slice(0, 10);

    const loans = await ctx.runQuery(
      internal.automation.getOverdueLoansForAutomation,
      { todayIso }
    );

    return jsonResponse({ todayIso, count: loans.length, loans }, 200);
  }),
});

/**
 * POST /api/automation/reminder-ack
 * Idempotent write-back endpoint called by n8n after sending an overdue reminder
 * or request notification. Protected by HMAC-SHA256 + timestamp replay window.
 */
http.route({
  path: "/api/automation/reminder-ack",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    const authErr = await authenticateInboundN8nRequest(request, rawBody);
    if (authErr) return authErr;

    let body: {
      idempotencyKey?: string;
      loanId?: string;
      workflow?: "request_notification" | "overdue_reminder";
      summary?: string;
      reminderDateIso?: string;
    };
    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Invalid JSON payload" }, 400);
    }

    if (!body.idempotencyKey || !body.loanId) {
      return jsonResponse({ error: "idempotencyKey and loanId are required" }, 400);
    }

    const res = await ctx.runMutation(internal.automation.recordAutomationEvent, {
      idempotencyKey: body.idempotencyKey,
      loanId: body.loanId as Id<"loans">,
      workflow: body.workflow ?? "overdue_reminder",
      status: "sent",
      summary: body.summary ?? "Overdue reminder sent",
      reminderDateIso: body.reminderDateIso ?? new Date().toISOString().slice(0, 10),
    });

    return jsonResponse(res, 200);
  }),
});

/**
 * POST /api/automation/failure
 * Called by the n8n Error Workflow so failed automation executions are visibly logged
 * in Convex rather than failing silently.
 */
http.route({
  path: "/api/automation/failure",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    const authErr = await authenticateInboundN8nRequest(request, rawBody);
    if (authErr) return authErr;

    let body: { idempotencyKey?: string; loanId?: string; summary?: string };
    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Invalid JSON payload" }, 400);
    }

    const res = await ctx.runMutation(internal.automation.recordAutomationEvent, {
      idempotencyKey: body.idempotencyKey ?? `err:${Date.now()}`,
      loanId: body.loanId ? (body.loanId as Id<"loans">) : undefined,
      workflow: "error_handler",
      status: "failed",
      summary: body.summary ?? "n8n workflow execution error",
    });

    return jsonResponse(res, 200);
  }),
});

export default http;
