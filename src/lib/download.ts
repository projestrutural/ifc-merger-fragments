/** Saves a file through the browser's download (works on desktop and phones). */
export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** System share sheet with the file itself, then zipped (Android refuses unknown types like .ifc). As IFC Merger Online. */
export async function shareFileDirect(bytes: Uint8Array, filename: string): Promise<"shared" | "cancelled" | "unsupported"> {
  if (typeof navigator === "undefined" || !navigator.canShare || typeof File !== "function") return "unsupported";
  let file = new File([bytes as BlobPart], filename, { type: "application/octet-stream" });
  if (!navigator.canShare({ files: [file] })) {
    const { zipSync } = await import("fflate");
    file = new File([zipSync({ [filename]: bytes }, { level: 6 }) as BlobPart], filename.replace(/\.[^.]+$/, "") + ".zip", { type: "application/zip" });
    if (!navigator.canShare({ files: [file] })) return "unsupported";
  }
  try { await navigator.share({ files: [file], title: file.name }); return "shared"; }
  catch (e) { return e instanceof DOMException && e.name === "AbortError" ? "cancelled" : "unsupported"; }
}
