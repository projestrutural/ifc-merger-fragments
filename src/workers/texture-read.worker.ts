/// <reference lib="webworker" />
// Reads the JBD_Textura property sets of an IFC off the page's thread.
import { readTextures } from "../lib/texture-ifc";
self.onmessage = async (ev: MessageEvent<Blob>) => {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  try { scope.postMessage(readTextures(new TextDecoder("latin1").decode(await ev.data.arrayBuffer()))); } catch { scope.postMessage([]); }
};
