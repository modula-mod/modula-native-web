// Read the generator's bounded, regular-file-only ustar format into memory.
// Never extract paths to disk, import code, create a script URL or start a job.
import { validateRnwArtifact } from "../../../../packages/rn-host/src/artifact-gate";
import { CONTRIBUTION_ROOT, isPlainObject } from "../../../../packages/rn-host/src/contract";
import { inspectDeviceOptions } from "./studio-device";
import { platforms, readProductManifest } from "./package-intake";

const block = 512;
const maxInflated = 64 * 1024 * 1024;
const metro = "var __BUNDLE_START_TIME__=globalThis.nativePerformanceNow?nativePerformanceNow():Date.now(),__DEV__=false,";
const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

async function inflate(file: File) {
  if (!/\.(modula|tgz)$/i.test(file.name) || !file.size || file.size > 50 * 1024 * 1024)
    throw new Error("Choose one .modula or .tgz archive up to 50 MiB.");
  const reader = file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  let total = 0;
  let bytes = new Uint8Array(64 * 1024);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return bytes.subarray(0, total);
      if (value.length > maxInflated - total) break;
      if (total + value.length > bytes.length) {
        const larger = new Uint8Array(Math.min(maxInflated, Math.max(total + value.length, 2 * bytes.length)));
        larger.set(bytes);
        bytes = larger;
      }
      bytes.set(value, total);
      total += value.length;
    }
  } catch {
    throw new Error("Unreadable gzip archive. Select the original package from the generator.");
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  throw new Error("Expanded package exceeds 64 MiB.");
}

function invalid(): never {
  throw new Error("Expected the generator’s regular-file archive with unique paths and intact headers.");
}

function filesIn(tar: Uint8Array) {
  const files = new Map<string, Uint8Array>();
  let pos = 0;
  while (pos + block <= tar.length) {
    const h = tar.subarray(pos, pos + block);
    if (!h.some(Boolean)) {
      if (tar.length - pos < 2 * block || tar.length % block || tar.subarray(pos).some(Boolean)) invalid();
      return files;
    }
    const field = (start: number, length: number) => {
      const value = h.subarray(start, start + length);
      const end = value.indexOf(0);
      if (end < 0) return decode.decode(value);
      if (value.subarray(end).some(Boolean)) invalid();
      return decode.decode(value.subarray(0, end));
    };
    const size = field(124, 12);
    const check = decode.decode(h.subarray(148, 156));
    if (files.size >= 320 || h[156] !== 48 || field(157, 100) || field(257, 6) !== "ustar" ||
        field(263, 2) !== "00" || !/^[0-7]{11}$/.test(size) || !/^[0-7]{6}\0 $/.test(check) ||
        h.reduce((sum, ch, i) => sum + (i >= 148 && i < 156 ? 32 : ch), 0) !== parseInt(check, 8)) invalid();
    const prefix = field(345, 155);
    const path = (prefix ? prefix + "/" : "") + field(0, 100);
    if (files.has(path) || !path.split("/").every(part => /^[a-zA-Z0-9._-]+$/.test(part) && part !== "." && part !== "..")) invalid();
    const start = pos + block;
    const length = parseInt(size, 8);
    pos = start + Math.ceil(length / block) * block;
    if (pos > tar.length || tar.subarray(start + length, pos).some(Boolean)) invalid();
    files.set(path, tar.subarray(start, start + length));
  }
  return invalid();
}

async function digest(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function inspectReactNativePackage(file: File, main?: { commit: string; beta: boolean; channel: string; releaseTag?: string }) {
  const members = filesIn(await inflate(file));
  // Registry releases put every entry below package/. Never combine roots,
  // and compute the final digest over the original archive bytes.
  const files = new Map<string, Uint8Array>();
  const root = members.has("package/modula.product.json") ? "package/" : "";
  for (const [path, bytes] of members) {
    if (!path.startsWith(root)) invalid();
    files.set(path.slice(root.length), bytes);
  }
  function metadata(path: string) {
    const value = files.get(path);
    if (!value || value.length > 512 * 1024) throw new Error("Missing or oversized " + path + ".");
    try { return decode.decode(value); }
    catch { throw new Error("Invalid text in " + path + "."); }
  }
  const json = metadata("modula.product.json");
  const hint = readProductManifest(json);
  if (hint.runtime?.mode !== "react-native") throw new Error("This edition has no MPS 1.1 React Native frontend. Keep it private for testing.");
  const manifest = JSON.parse(json);
  if (main) {
    const build = JSON.parse(metadata("main.json"));
    const adapter = main.beta ? JSON.parse(metadata("module.manifest.json")) : null;
    if (build?.builder !== "modula.studio.main.1" || build.branch !== "main" || build.repository !== hint.repository ||
        build.commit !== main.commit || manifest.source?.commit !== main.commit || manifest.release?.channel !== main.channel ||
        (main.beta && (main.channel !== "beta" || manifest.identity?.status !== "beta" || manifest.identity.visibility !== "beta" ||
        adapter?.source?.commit !== main.commit || adapter.source.releaseTag !== main.releaseTag ||
        adapter.source.repository !== hint.repository || adapter.moduleId !== hint.id || adapter.version !== hint.version))) {
      throw new Error("The package does not match the reviewed main commit.");
    }
  }
  const rn = manifest.frontend.reactNative;
  const web = files.get(rn.bundles.web.path);
  if (!web) throw new Error("The web bundle is missing.");
  const result = await validateRnwArtifact(manifest, web, { productId: hint.id, kind: hint.runtime.surface });
  if (!result.ok) throw new Error(result.refusals[0]?.message ?? "The host refused this React Native build.");

  let inventory: unknown;
  const hashes = metadata("hashes.json");
  try { inventory = JSON.parse(hashes); } catch { throw new Error("Unreadable hashes.json."); }
  if (!isPlainObject(inventory) || inventory.algorithm !== "sha256" || !isPlainObject(inventory.files) ||
      Object.keys(inventory.files).length !== files.size - 1) throw new Error("The archive inventory is incomplete.");
  for (const [path, bytes] of files) {
    if (path === "hashes.json") continue;
    if (!Object.hasOwn(inventory.files, path) || await digest(bytes) !== inventory.files[path])
      throw new Error("A file differs from hashes.json. Rebuild the package.");
  }
  const declared = new Set<string>();
  for (const item of rn.files) {
    declared.add(item.path);
    if (files.get(item.path)?.length !== item.sizeBytes || inventory.files[item.path] !== item.sha256)
      throw new Error("The React Native inventory differs from the packed files.");
  }
  for (const path of files.keys()) {
    if (path.startsWith("frontend/react-native/") && !declared.has(path))
      throw new Error("The package contains an undeclared React Native file.");
  }
  for (const platform of platforms) {
    if (platform === "web") continue;
    const bytes = files.get(rn.bundles[platform].path);
    if (!bytes || bytes.includes(0) || !decode.decode(bytes.subarray(0, metro.length)).startsWith(metro) ||
        !decode.decode(bytes).includes(CONTRIBUTION_ROOT))
      throw new Error("Rebuild the " + platform + " bundle with production Metro and the standard root.");
  }
  const iosDigest = await digest(files.get(rn.bundles.ios.path)!);
  const privateArchive = !root && file.name.toLowerCase().endsWith(".modula") && !main?.beta;
  return {
    device: inspectDeviceOptions(manifest, files, inventory.files, iosDigest, privateArchive),
    id: hint.id, publisher: hint.publisher, version: hint.version, name: hint.displayName, repository: hint.repository,
    ...hint.runtime, fileCount: files.size - 1, frontendSha256: result.artifact.frontendSha256,
    packageSha256: await digest(new Uint8Array(await file.arrayBuffer())),
  };
}
