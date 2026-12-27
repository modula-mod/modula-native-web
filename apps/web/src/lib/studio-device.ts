// Called after the MPS archive, inventory and all three bundles pass inspection.
// The only export is an unsigned Debug input. No keys, URLs or registry records.
import { isPlainObject } from "../../../../packages/rn-host/src/contract";

const object = (value: unknown) => isPlainObject(value) ? value : {};
const empty = (value: unknown) => Array.isArray(value) && value.length === 0;
const utf8 = new TextEncoder();

// Fixed names, two regular files, uncompressed. Keep the executable bytes inside
// an archive, never give them a script URL or take output paths from a manifest.
function deviceArchive(ios: Uint8Array<ArrayBuffer>, descriptor: string): Blob {
  const local: BlobPart[] = [], directory: BlobPart[] = [];
  let offset = 0, directorySize = 0;
  for (const [path, content] of [["ios.jsbundle", ios], ["ios-local-import.json", utf8.encode(descriptor)]] as const) {
    const name = utf8.encode(path);
    let crc = 0xffffffff;
    for (const b of content) {
      crc ^= b;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(12, 33, true); // 1980-01-01
    header.setUint32(14, ~crc, true);
    header.setUint32(18, content.length, true);
    header.setUint32(22, content.length, true);
    header.setUint16(26, name.length, true);
    local.push(header.buffer, name, content);
    const record = new DataView(new ArrayBuffer(46));
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    new Uint8Array(record.buffer).set(new Uint8Array(header.buffer, 4), 6);
    record.setUint32(42, offset, true);
    directory.push(record.buffer, name);
    directorySize += record.byteLength + name.length;
    offset += header.byteLength + name.length + content.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, 2, true);
  end.setUint16(10, 2, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...directory, end.buffer], { type: "application/zip" });
}

function supportsLocalPermissions(root: Record<string, unknown>, settings: boolean) {
  const identity = object(root.identity), rn = object(object(root.frontend).reactNative);
  const capabilities = object(root.capabilities), declared = object(rn.capabilities);
  const matches = (list: unknown) => settings
    ? Array.isArray(list) && list.length === 1 && list[0] === "settings.own@1" : empty(list);
  return (identity.kind === "panel" || identity.kind === "module") && rn.kind === identity.kind &&
    empty(rn.collections) && object(root.backend).mode === "none" && Object.keys(object(root.backend)).length === 1 &&
    object(root.network).class === "none" && empty(root.permissions) && matches(capabilities.requires) &&
    empty(capabilities.requests) && empty(capabilities.provides) && matches(declared.required) && empty(declared.optional) &&
    !("gameRuntime" in root) && !("distribution" in root) &&
    ["jobs", "secrets", "entitlements"].every(k => !(k in root) || empty(root[k]));
}

export function inspectDeviceOptions(root: Record<string, unknown>, files: Map<string, Uint8Array>,
                                     inventory: Record<string, unknown>, iosDigest: string, privateArchive: boolean) {
  const identity = object(root.identity), release = object(root.release), source = object(root.source);
  const rn = object(object(root.frontend).reactNative), ios = object(object(rn.bundles).ios);
  const art = object(root.presentation), support = object(root.support);
  const { id, displayName: name, version, kind } = identity;
  const development = identity.status === "development" && identity.visibility === "private" && release.channel === "development";
  const issues: string[] = [];
  if (identity.status !== "beta" || identity.visibility !== "beta" || release.channel !== "beta" ||
      typeof version !== "string" || !/^\d+\.\d+\.\d+-beta\.\d+$/.test(version))
    issues.push("Choose a version ending in -beta.N and set status, visibility and channel to beta.");
  if (typeof release.notes !== "string" || release.notes.trim().length < 20)
    issues.push("Add at least 20 characters of release notes.");
  function validArt(value: unknown, role: string) {
    const item = object(value), path = item.path;
    return item.role === "product." + role && (item.developmentAsset === undefined || item.developmentAsset === false) &&
      typeof path === "string" && path.startsWith("assets/") && !!files.get(path)?.length &&
      typeof item.sha256 === "string" && item.sha256 === inventory[path];
  }
  if (!validArt(art.icon, "icon") || !validArt(art.cover, "cover"))
    issues.push("Replace development artwork with a final icon and cover. Include their hashes.");
  if (!Array.isArray(art.screenshots) || !art.screenshots.length || !art.screenshots.every(s => validArt(s, "screenshot")))
    issues.push("Include a screenshot of the running product and its file hash.");
  if (!["support", "privacy", "documentation", "securityContact", "publisherContact"].every(key => {
    const url = support[key];
    return typeof url === "string" && url.length <= 2048 && /^https:\/\/[a-z\d.-]+\.[a-z]{2,}(?:\/[^\s]*)?$/i.test(url) &&
      !/example\.(com|org|net)/i.test(url);
  })) issues.push("Add HTTPS links for support, privacy, documentation, publisher and security contacts.");
  const basic = supportsLocalPermissions(root, false);
  if (!basic) issues.push("This beta path supports frontend-only modules and panels. Keep required capabilities and use a compatible release path.");

  function makeKit() {
    const bundle = typeof ios.path === "string" ? files.get(ios.path) : undefined;
    if (!privateArchive || !development || !bundle?.length || bundle.length > 12_000_000 ||
        !/^[0-9a-f]{64}$/.test(iosDigest) || ios.sha256 !== iosDigest ||
        files.has("module.manifest.json") || "signature" in release || "signature" in root ||
        "releaseTag" in source || "releaseAssetName" in source || (kind !== "module" && kind !== "panel") ||
        typeof version !== "string" || !/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(version) ||
        typeof id !== "string" || id.length > 128 || !/^[a-z][a-z0-9]*([.-][a-z0-9]+)+$/.test(id) ||
        !id.includes(".") || id.split(".").some(part => part.length > 63) ||
        typeof name !== "string" || !name.trim() || name.length > 80 || /[\p{Cc}\p{Bidi_Control}]/u.test(name) ||
        (!basic && !supportsLocalPermissions(root, true))) return null;
    const permissions = basic ? ["diagnostics.ready"] : ["diagnostics.ready", "settings.own"];
    const descriptor = JSON.stringify({
      contract: "modula.rn-local-import", contractVersion: "1", id, name, version,
      platform: "ios", bundleSha256: iosDigest, bridgeVersion: "0.1.0", permissions, collections: [],
    }, null, 2) + "\n";
    const bytes = Uint8Array.from(bundle);
    return {
      filename: id + "-" + version + "-iPhone-Debug.zip", placement: kind === "panel" ? "Panel" : "Module",
      bundleSha256: iosDigest, settings: !basic, archive: () => deviceArchive(bytes, descriptor),
    };
  }
  return { issues, development, kit: makeKit() };
}
