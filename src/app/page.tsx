"use client";

import { SignedIn, SignedOut } from "@clerk/nextjs";
import { AuthenticatedDashboard } from "@/components/AuthenticatedDashboard";
import { PublicToolBoard } from "@/components/PublicToolBoard";

export default function HomePage() {
  return (
    <>
      <SignedOut>
        <PublicToolBoard />
      </SignedOut>
      <SignedIn>
        <AuthenticatedDashboard />
      </SignedIn>
    </>
  );
}
