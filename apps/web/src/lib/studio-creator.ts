import { inspectReactNativePackage } from "./rn-package";

export type Recipe = {
  publisherId: string; productId: string; kind: "module" | "panel"; title: string; version: string;
  repository: string; items: string[]; contact: string; notes: string;
};

export type Prepared = {
  archive: string; sha256: string; commit?: string; releaseTag?: string; packageSha256?: string; reviewSha256?: string;
};

export async function inspectPrepared(input: Recipe, result: Prepared, beta: boolean) {
  const digest = /^[a-f0-9]{64}$/;
  if (typeof result.archive !== "string" || result.archive.length > 10_000_000 ||
    !digest.test(result.sha256) || (beta && (!digest.test(result.reviewSha256 ?? "") ||
    !digest.test(result.packageSha256 ?? "") || !/^[a-f0-9]{40}$/.test(result.commit ?? "") ||
    result.releaseTag !== input.productId + "-v" + input.version))) throw new Error("Missing package or release details.");
  const bytes = Uint8Array.from(atob(result.archive), c => c.charCodeAt(0));
  const file = new File([bytes], input.productId + "-" + input.version + ".modula", {type: "application/gzip"});
  const checked = await inspectReactNativePackage(file);
  if (checked.packageSha256 !== result.sha256 || checked.id !== input.productId ||
      checked.version !== input.version || checked.name !== input.title || checked.repository !== input.repository ||
      checked.surface !== input.kind || checked.publisher !== input.publisherId) throw new Error("The returned archive differs from this project.");
  return file;
}
