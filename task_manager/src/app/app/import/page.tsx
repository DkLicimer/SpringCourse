// src/app/app/import/page.tsx
import React from "react";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { getLiveImportContext } from "@/server/actions/archiveImport";
import { ImportClient } from "./ImportClient";

export default async function ArchiveImportPage() {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    redirect("/app");
  }

  const liveContext = await getLiveImportContext();

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <ImportClient initialLiveContext={liveContext} />
    </div>
  );
}