import { inspectReactNativePackage } from "./rn-package";

export type Recipe = {
  publisherId: string; productId: string; kind: "module" | "panel"; title: string; version: string;
  repository: string; items: string[]; contact: string; notes: string;
};

export type Prepared = {
  archive: string; sha256: string; commit?: string; releaseTag?: string; packageSha256?: string; reviewSha256?: string;
};

export async function inspectPrepared(input: Recipe, result: Prepared, beta: boolean) {
  if (input.version === "0.0.0" && (beta || result.reviewSha256 !== undefined || result.commit !== undefined ||
      result.releaseTag !== undefined || result.packageSha256 !== undefined)) {
    throw new Error("iPhone test builds must stay private. Select a beta version and prepare a new package.");
  }
  const digest = /^[a-f0-9]{64}$/;
  if (typeof result.archive !== "string" || result.archive.length > 10_000_000 ||
    !digest.test(result.sha256) || (beta && (!digest.test(result.reviewSha256 ?? "") ||
    !digest.test(result.packageSha256 ?? "") || !/^[a-f0-9]{40}$/.test(result.commit ?? "") ||
    result.releaseTag !== input.productId + "-v" + input.version))) throw new Error("Missing package or release details.");
  const bytes = Uint8Array.from(atob(result.archive), c => c.charCodeAt(0));
  const file = new File([bytes], input.productId + "-" + input.version + ".modula", {type: "application/gzip"});
  const checked = await inspectReactNativePackage(file);
  if (input.version === "0.0.0" && !checked.device.kit) throw new Error("This build cannot be tested on iPhone.");
  if (checked.packageSha256 !== result.sha256 || checked.id !== input.productId ||
      checked.version !== input.version || checked.name !== input.title || checked.repository !== input.repository ||
      checked.surface !== input.kind || checked.publisher !== input.publisherId) throw new Error("The returned archive differs from this project.");
  return { file, device: checked.device };
}

export type MainBuild = Prepared & {
  productId: string; kind: "module" | "panel"; title: string; repository: string;
  version: string; channel: string; commit: string;
};

export async function inspectMain(
  product: { productId: string; publisherId: string }, verified: { repository: string }[], result: MainBuild, beta: boolean,
) {
  const digest = /^[a-f0-9]{64}$/;
  if (!result || typeof result.archive !== "string" || result.archive.length > 67_108_864 ||
      result.productId !== product.productId || !verified.some(s => s.repository.replace(/^https:\/\/github\.com\//, "").replace(/(?:\.git)?\/?$/, "") === result.repository) ||
      !digest.test(result.sha256) || !/^[a-f0-9]{40}$/.test(result.commit) || !/^[\w.-]{1,100}$/.test(result.version) ||
      (beta && (!digest.test(result.packageSha256 ?? "") || !digest.test(result.reviewSha256 ?? "") ||
        !result.releaseTag?.startsWith("modula-main-" + result.commit + "-") || !digest.test(result.releaseTag.slice(-64)) ||
        result.releaseTag.length !== 117))) {
    throw new Error("Missing or mismatched main build details.");
  }
  const bytes = Uint8Array.from(atob(result.archive), c => c.charCodeAt(0));
  const file = new File([bytes], result.productId + "-" + result.version + ".modula", {type: "application/gzip"});
  const checked = await inspectReactNativePackage(file, {commit: result.commit, beta, releaseTag: result.releaseTag, channel: result.channel});
  if (checked.packageSha256 !== result.sha256 || checked.id !== product.productId || checked.publisher !== product.publisherId ||
      checked.repository !== result.repository || checked.surface !== result.kind ||
      checked.version !== result.version || checked.name !== result.title) throw new Error("The returned archive differs from this project.");
  return { file, device: checked.device };
}
