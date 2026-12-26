import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { errorMessage } from "../lib/api";
import { FluentButton, SettingCard, SettingGroup } from "./fluent";

type Report = { id: number; files: number; folders: number; bytes: number; skipped: number };

export function Cleanup() {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState("");
  const confirm = report && report.id > 0 && report.files + report.folders > 0;
  async function run() {
    setBusy(true);
    setError("");
    try {
      setReport(await (confirm
        ? invoke<Report>("clean_temp", { id: report.id })
        : invoke<Report>("scan_temp")));
    } catch (e) {
      setReport(undefined);
      setError(errorMessage(e));
    } finally { setBusy(false); }
  }
  return <SettingGroup title="Windows storage">
    <SettingCard title="Clean temporary files" description="Scan your local Temp folder for empty folders and .tmp, .temp or .cache files at least 7 days old. Subfolders are never cleared."
      footer={<div role="status" className="text-xs leading-5 text-zinc-300">
        {error || (report && <>
          {report.id ? "Found" : "Removed"} {report.files} files and {report.folders} folders · {report.bytes.toLocaleString()} bytes
          {report.skipped > 0 && " · Skipped " + report.skipped}
          {confirm && <p className="text-amber-300">Deletion is permanent. Close other apps before continuing.</p>}
        </>)}
      </div>}>
      {confirm && <FluentButton disabled={busy} onClick={() => setReport(undefined)}>Cancel</FluentButton>}
      <FluentButton disabled={busy} onClick={() => void run()}>{busy ? "Working…" : confirm ? "Delete permanently" : "Scan"}</FluentButton>
    </SettingCard>
    <SettingCard title="Windows Disk Cleanup" description="Choose additional caches and temporary files in the Windows dialog.">
      <FluentButton disabled={busy || !!confirm} onClick={() => void invoke("disk_cleanup").catch(e => setError(errorMessage(e)))}>
        Open
      </FluentButton>
    </SettingCard>
  </SettingGroup>;
}
