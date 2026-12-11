import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";

if (typeof globalThis.crypto === "undefined") {
  (globalThis as unknown as { crypto: typeof webcrypto }).crypto = webcrypto;
}
import {
  canManageTrustedLender,
  canModifyTool,
  canRespondToLoan,
  canViewAllLoans,
} from "../convex/lib/rbac";
import {
  signWebhookPayload,
  timingSafeEqualHex,
  verifyWebhookSignature,
} from "../convex/lib/security";

const TEST_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

test("HMAC webhook signing & verification succeeds for valid payload and timestamp", async () => {
  const payload = JSON.stringify({ loanId: "loan_123", status: "approved" });
  const now = 1_765_000_000;
  const sig = await signWebhookPayload(payload, TEST_SECRET, now);

  const result = await verifyWebhookSignature({
    payload,
    signatureHeader: sig,
    timestampHeader: String(now),
    secret: TEST_SECRET,
    nowSeconds: now + 30,
  });

  assert.equal(result.valid, true);
});

test("HMAC verification rejects tampered payload", async () => {
  const payload = JSON.stringify({ loanId: "loan_123", status: "approved" });
  const now = 1_765_000_000;
  const sig = await signWebhookPayload(payload, TEST_SECRET, now);

  const result = await verifyWebhookSignature({
    payload: JSON.stringify({ loanId: "loan_123", status: "returned" }),
    signatureHeader: sig,
    timestampHeader: String(now),
    secret: TEST_SECRET,
    nowSeconds: now + 10,
  });

  assert.equal(result.valid, false);
  assert.match(result.reason ?? "", /Invalid HMAC signature/);
});

test("HMAC verification rejects replayed stale timestamps (> 5 min)", async () => {
  const payload = "GET:/api/overdue-loans";
  const oldTs = 1_765_000_000;
  const sig = await signWebhookPayload(payload, TEST_SECRET, oldTs);

  const result = await verifyWebhookSignature({
    payload,
    signatureHeader: sig,
    timestampHeader: String(oldTs),
    secret: TEST_SECRET,
    nowSeconds: oldTs + 600,
  });

  assert.equal(result.valid, false);
  assert.match(result.reason ?? "", /replay window/i);
});

test("timingSafeEqualHex rejects mismatched lengths and empty strings", () => {
  assert.equal(timingSafeEqualHex("", ""), false);
  assert.equal(timingSafeEqualHex("abc", "abcd"), false);
  assert.equal(timingSafeEqualHex("sha256=deadbeef", "sha256=DEADBEEF"), true);
});

test("RBAC enforces strict tool ownership and admin delete rules", () => {
  const owner = { _id: "u_owner" as any, role: "user" as const };
  const stranger = { _id: "u_other" as any, role: "user" as const };
  const admin = { _id: "u_admin" as any, role: "admin" as const };
  const tool = { ownerId: "u_owner" as any };

  assert.equal(canModifyTool(owner, tool, "edit"), true);
  assert.equal(canModifyTool(owner, tool, "delete"), true);

  assert.equal(canModifyTool(stranger, tool, "edit"), false);
  assert.equal(canModifyTool(stranger, tool, "delete"), false);

  // Admin can remove any listing, while edit stays scoped to owner
  assert.equal(canModifyTool(admin, tool, "delete"), true);
  assert.equal(canModifyTool(admin, tool, "edit"), false);
});

test("RBAC enforces loan approval/decline/return boundaries and admin-only actions", () => {
  const owner = { _id: "u_owner" as any, role: "user" as const };
  const borrower = { _id: "u_borrower" as any, role: "user" as const };
  const stranger = { _id: "u_stranger" as any, role: "user" as const };
  const admin = { _id: "u_admin" as any, role: "admin" as const };

  const loan = { ownerId: "u_owner" as any, borrowerId: "u_borrower" as any };

  // Approve / decline: owner only
  assert.equal(canRespondToLoan(owner, loan, "approve"), true);
  assert.equal(canRespondToLoan(borrower, loan, "approve"), false);
  assert.equal(canRespondToLoan(stranger, loan, "decline"), false);

  // Return: owner or borrower only
  assert.equal(canRespondToLoan(owner, loan, "return"), true);
  assert.equal(canRespondToLoan(borrower, loan, "return"), true);
  assert.equal(canRespondToLoan(stranger, loan, "return"), false);

  // Admin-only privileges
  assert.equal(canViewAllLoans(admin), true);
  assert.equal(canViewAllLoans(owner), false);
  assert.equal(canManageTrustedLender(admin), true);
  assert.equal(canManageTrustedLender(borrower), false);
});
