"use client";

import { SignInButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { ShieldCheck, Wrench } from "lucide-react";
import { api } from "@convex/_generated/api";

export function PublicToolBoard() {
  const availableTools = useQuery(api.tools.listPublicAvailableTools);

  return (
    <main className="mx-auto max-w-5xl px-4 py-12">
      <header className="mb-10 flex flex-col gap-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
            <Wrench className="h-3.5 w-3.5" />
            Neighborhood Tool-Lending Board
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            LendLoop
          </h1>
          <p className="mt-1 text-base text-slate-600">
            Borrow what you need. Lend what you don&apos;t.
          </p>
        </div>

        <div className="flex flex-col items-start gap-2 sm:items-end">
          <SignInButton mode="modal">
            <button
              type="button"
              className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800"
            >
              Sign in to lend or borrow
            </button>
          </SignInButton>
          <span className="inline-flex items-center gap-1 text-xs text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            Owner identities stay private until you sign in
          </span>
        </div>
      </header>

      <section>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">
            Available Tools Nearby
          </h2>
          <span className="text-xs text-slate-500">
            Read-only public catalog (name &amp; category only)
          </span>
        </div>

        {availableTools === undefined ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading available tools...
          </div>
        ) : availableTools.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
            No tools are listed as available yet. Sign in to share the first tool
            with your neighbors.
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {availableTools.map((tool) => (
              <div
                key={tool._id}
                className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div>
                  <h3 className="font-semibold text-slate-900">{tool.name}</h3>
                  <p className="mt-0.5 text-xs capitalize text-slate-500">
                    {tool.category}
                  </p>
                </div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                  Available
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
