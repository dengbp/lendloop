"use client";

import { UserButton } from "@clerk/nextjs";
import { useMutation, useQuery } from "convex/react";
import {
  Award,
  Bell,
  Calendar,
  CheckCircle2,
  Plus,
  Shield,
  Trash2,
  Wrench,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

const CATEGORIES = [
  "power tools",
  "garden",
  "kitchen",
  "camping",
  "other",
] as const;
type Category = (typeof CATEGORIES)[number];

const CONDITIONS = ["like new", "good", "fair"] as const;
type Condition = (typeof CONDITIONS)[number];

type Tab = "all" | "my-listings" | "my-requests" | "incoming" | "admin";

function formatRelativeActivity(timestamp?: number, summary?: string): string | null {
  if (!summary || !timestamp) return null;
  const diffMs = Date.now() - timestamp;
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  if (diffHours < 1) return `${summary} · just now`;
  if (diffHours < 24) return `${summary} · ${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${summary} · ${diffDays} day${diffDays === 1 ? "" : "s"} ago`;
}

export function AuthenticatedDashboard() {
  const syncUser = useMutation(api.users.syncCurrentUser);
  const currentUser = useQuery(api.users.getCurrentUser);

  const [activeTab, setActiveTab] = useState<Tab>("all");
  const [selectedCategory, setSelectedCategory] = useState<Category | "all">("all");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create/Edit tool form state
  const [editingToolId, setEditingToolId] = useState<Id<"tools"> | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<Category>("power tools");
  const [condition, setCondition] = useState<Condition>("good");
  const [description, setDescription] = useState("");

  // Borrow modal state
  const [borrowingToolId, setBorrowingToolId] = useState<Id<"tools"> | null>(null);
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().slice(0, 10);
  });

  useEffect(() => {
    void syncUser({});
  }, [syncUser]);

  const tools = useQuery(
    api.tools.listToolsAuthenticated,
    currentUser
      ? selectedCategory === "all"
        ? {}
        : { category: selectedCategory }
      : "skip"
  );
  const myListings = useQuery(api.tools.listMyListings, currentUser ? {} : "skip");
  const myRequests = useQuery(api.loans.listMyRequests, currentUser ? {} : "skip");
  const incomingRequests = useQuery(
    api.loans.listIncomingRequests,
    currentUser ? {} : "skip"
  );
  const allLoansAdmin = useQuery(
    api.loans.listAllLoansForAdmin,
    currentUser?.role === "admin" ? {} : "skip"
  );
  const allUsersAdmin = useQuery(
    api.users.listUsersForAdmin,
    currentUser?.role === "admin" ? {} : "skip"
  );

  const createTool = useMutation(api.tools.createTool);
  const updateTool = useMutation(api.tools.updateTool);
  const deleteTool = useMutation(api.tools.deleteTool);
  const createBorrowRequest = useMutation(api.loans.createBorrowRequest);
  const respondToBorrowRequest = useMutation(api.loans.respondToBorrowRequest);
  const markLoanReturned = useMutation(api.loans.markLoanReturned);
  const setTrustedLender = useMutation(api.users.setTrustedLender);

  const flash = (msg: string) => {
    setErrorMsg(null);
    setFeedback(msg);
  };
  const flashErr = (err: unknown) => {
    setFeedback(null);
    setErrorMsg(err instanceof Error ? err.message : String(err));
  };

  async function handleSaveTool(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingToolId) {
        await updateTool({ toolId: editingToolId, name, category, condition, description });
        flash("Tool listing updated.");
      } else {
        await createTool({ name, category, condition, description });
        flash("Tool listed and visible to neighbors.");
      }
      setEditingToolId(null);
      setName("");
      setDescription("");
      setCategory("power tools");
      setCondition("good");
    } catch (err) {
      flashErr(err);
    }
  }

  async function handleBorrowSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!borrowingToolId) return;
    try {
      await createBorrowRequest({ toolId: borrowingToolId, startDate, endDate });
      setBorrowingToolId(null);
      flash("Borrow request sent! Owner notification triggered via n8n.");
    } catch (err) {
      flashErr(err);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white px-6 py-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Wrench className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900">LendLoop</h1>
              {currentUser?.role === "admin" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                  <Shield className="h-3 w-3" />
                  Admin
                </span>
              )}
              {currentUser?.isTrustedLender && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
                  <Award className="h-3 w-3" />
                  Trusted Lender
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Borrow what you need. Lend what you don&apos;t.
            </p>
          </div>
        </div>
        <UserButton afterSignOutUrl="/" />
      </header>

      {feedback && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">
          {errorMsg}
        </div>
      )}

      <nav className="mb-6 flex flex-wrap gap-2">
        {(
          [
            ["all", "All Tools"],
            ["my-listings", "My Listings"],
            ["my-requests", "My Requests"],
            ["incoming", "Incoming Requests"],
            ...(currentUser?.role === "admin" ? ([["admin", "Admin Console"]] as const) : []),
          ] as [Tab, string][]
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            onClick={() => setActiveTab(tabKey)}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
              activeTab === tabKey
                ? "bg-slate-900 text-white"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {/* ALL TOOLS VIEW */}
      {activeTab === "all" && (
        <section>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Category:
            </span>
            <button
              type="button"
              onClick={() => setSelectedCategory("all")}
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                selectedCategory === "all"
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-600"
              }`}
            >
              All
            </button>
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`rounded-full px-3 py-1 text-xs font-medium capitalize ${
                  selectedCategory === cat
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-white text-slate-600"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {(tools ?? []).map((tool) => (
              <div
                key={tool._id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div>
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <h3 className="font-semibold text-slate-900">{tool.name}</h3>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        tool.isAvailable
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {tool.isAvailable ? "Available" : "Loaned Out"}
                    </span>
                  </div>
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="rounded bg-slate-100 px-2 py-0.5 capitalize">
                      {tool.category}
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 capitalize">
                      Condition: {tool.condition}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600">{tool.description}</p>
                  <div className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
                    <span>Lender: {tool.ownerDisplayName}</span>
                    {tool.ownerIsTrustedLender && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-700">
                        <Award className="h-3 w-3" />
                        Trusted Lender
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  {!tool.isOwnedByMe && tool.isAvailable ? (
                    <button
                      type="button"
                      onClick={() => setBorrowingToolId(tool._id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      <Calendar className="h-3.5 w-3.5" />
                      Request to Borrow
                    </button>
                  ) : (
                    <span className="text-xs text-slate-400">
                      {tool.isOwnedByMe ? "Your listing" : "Currently unavailable"}
                    </span>
                  )}

                  {tool.canDelete && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await deleteTool({ toolId: tool._id });
                          flash("Listing removed.");
                        } catch (err) {
                          flashErr(err);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* MY LISTINGS VIEW */}
      {activeTab === "my-listings" && (
        <section className="grid gap-6 lg:grid-cols-3">
          <form
            onSubmit={handleSaveTool}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-900">
              <Plus className="h-4 w-4" />
              {editingToolId ? "Edit Tool Listing" : "List a Tool"}
            </h2>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Tool Name
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., DeWalt 20V Cordless Drill"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as Category)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm capitalize"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Condition
                  </label>
                  <select
                    value={condition}
                    onChange={(e) => setCondition(e.target.value as Condition)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm capitalize"
                  >
                    {CONDITIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Short Description
                </label>
                <textarea
                  required
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Includes charger and 2 batteries. Pickup on porch."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="flex-1 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  {editingToolId ? "Save Changes" : "Publish Tool"}
                </button>
                {editingToolId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingToolId(null);
                      setName("");
                      setDescription("");
                    }}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </form>

          <div className="space-y-3 lg:col-span-2">
            {(myListings ?? []).map((tool) => (
              <div
                key={tool._id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div>
                  <h3 className="font-semibold text-slate-900">{tool.name}</h3>
                  <p className="text-xs capitalize text-slate-500">
                    {tool.category} · {tool.condition} ·{" "}
                    {tool.isAvailable ? "Available" : "Loaned out"}
                  </p>
                  <p className="mt-1 text-sm text-slate-600">{tool.description}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingToolId(tool._id);
                      setName(tool.name);
                      setCategory(tool.category);
                      setCondition(tool.condition);
                      setDescription(tool.description);
                    }}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await deleteTool({ toolId: tool._id });
                        flash("Tool deleted.");
                      } catch (err) {
                        flashErr(err);
                      }
                    }}
                    className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* MY REQUESTS VIEW */}
      {activeTab === "my-requests" && (
        <section className="space-y-3">
          {(myRequests ?? []).map((loan) => {
            const activity = formatRelativeActivity(
              loan.lastAutomationAt,
              loan.lastAutomationSummary
            );
            return (
              <div
                key={loan._id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div>
                  <h3 className="font-semibold text-slate-900">{loan.toolName}</h3>
                  <p className="text-xs text-slate-500">
                    Owner: {loan.ownerDisplayName} · {loan.startDate} → {loan.endDate}
                  </p>
                  {activity && (
                    <p className="mt-1 inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                      <Bell className="h-3 w-3 text-indigo-600" />
                      {activity}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold capitalize text-slate-700">
                    {loan.status}
                  </span>
                  {loan.status === "approved" && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await markLoanReturned({ loanId: loan._id });
                          flash("Loan marked as returned.");
                        } catch (err) {
                          flashErr(err);
                        }
                      }}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Mark Returned
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* INCOMING REQUESTS VIEW */}
      {activeTab === "incoming" && (
        <section className="space-y-3">
          {(incomingRequests ?? []).map((loan) => {
            const activity = formatRelativeActivity(
              loan.lastAutomationAt,
              loan.lastAutomationSummary
            );
            return (
              <div
                key={loan._id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div>
                  <h3 className="font-semibold text-slate-900">{loan.toolName}</h3>
                  <p className="text-xs text-slate-500">
                    Requested by {loan.borrowerDisplayName} · {loan.startDate} →{" "}
                    {loan.endDate}
                  </p>
                  {activity && (
                    <p className="mt-1 inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                      <Bell className="h-3 w-3 text-indigo-600" />
                      {activity}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold capitalize text-slate-700">
                    {loan.status}
                  </span>
                  {loan.status === "pending" && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await respondToBorrowRequest({
                              loanId: loan._id,
                              decision: "approve",
                            });
                            flash("Request approved.");
                          } catch (err) {
                            flashErr(err);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await respondToBorrowRequest({
                              loanId: loan._id,
                              decision: "decline",
                            });
                            flash("Request declined.");
                          } catch (err) {
                            flashErr(err);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Decline
                      </button>
                    </>
                  )}
                  {loan.status === "approved" && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await markLoanReturned({ loanId: loan._id });
                          flash("Marked as returned and re-listed as available.");
                        } catch (err) {
                          flashErr(err);
                        }
                      }}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      Mark Returned
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* ADMIN CONSOLE */}
      {activeTab === "admin" && currentUser?.role === "admin" && (
        <section className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-semibold text-slate-900">
              Trusted Lender Management
            </h2>
            <div className="space-y-2">
              {(allUsersAdmin ?? []).map((u) => (
                <div
                  key={u._id}
                  className="flex items-center justify-between rounded-lg border border-slate-100 p-3"
                >
                  <div>
                    <div className="text-sm font-medium text-slate-900">
                      {u.displayName}
                    </div>
                    <div className="text-xs text-slate-500">Role: {u.role}</div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await setTrustedLender({
                          targetUserId: u._id,
                          isTrusted: !u.isTrustedLender,
                        });
                        flash(`Updated Trusted Lender badge for ${u.displayName}.`);
                      } catch (err) {
                        flashErr(err);
                      }
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      u.isTrustedLender
                        ? "bg-amber-100 text-amber-800"
                        : "border border-slate-300 text-slate-700"
                    }`}
                  >
                    {u.isTrustedLender ? "Trusted Lender ✓" : "Mark Trusted"}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-semibold text-slate-900">
              All Neighborhood Loans ({allLoansAdmin?.length ?? 0})
            </h2>
            <div className="space-y-2">
              {(allLoansAdmin ?? []).map((loan) => {
                const activity = formatRelativeActivity(
                  loan.lastAutomationAt,
                  loan.lastAutomationSummary
                );
                return (
                  <div
                    key={loan._id}
                    className="rounded-lg border border-slate-100 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between font-semibold text-slate-900">
                      <span>{loan.toolName}</span>
                      <span className="capitalize text-indigo-700">{loan.status}</span>
                    </div>
                    <div className="mt-0.5 text-slate-500">
                      {loan.borrowerDisplayName} ← {loan.ownerDisplayName} ({loan.startDate} to{" "}
                      {loan.endDate})
                    </div>
                    {activity && (
                      <div className="mt-1 text-slate-600">Automation: {activity}</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* BORROW DATE-RANGE MODAL */}
      {borrowingToolId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handleBorrowSubmit}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h3 className="text-lg font-semibold text-slate-900">
              Request to Borrow Tool
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Select your borrow date range. The lender will be notified automatically.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Start Date
                </label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  End Date
                </label>
                <input
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBorrowingToolId(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
              >
                Submit Request
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
