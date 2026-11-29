#!/usr/bin/env node
/**
 * Release guard: refuses a tag that is not newer than the latest published release, because `gh release create
 * --latest` would point the Foundry manifest (releases/latest/download/module.json) back to an older version.
 * Fails closed: only a 404 from GET /releases/latest (no release yet) counts as a first release.
 *
 * Usage (CI): GH_TOKEN=… GITHUB_REPOSITORY=owner/repo GITHUB_REF_NAME=vX.Y.Z node tools/release-guard.mjs
 */
import { pathToFileURL } from "node:url";
import { compareVersions, isReleaseVersion } from "../scripts/lib/version.mjs";

/**
 * @param {string} tag                                  The tag being released ("v1.2.3").
 * @param {{status: number, tagName?: string}} latest   Result of GET /repos/{repo}/releases/latest.
 * @returns {{ok: boolean, message: string}}
 */
export function checkRelease(tag, latest) {
  if (!isReleaseTag(tag)) return { ok: false, message: `invalid tag "${tag}"` };
  if (latest.status === 404) return { ok: true, message: `${tag} is the first release` };
  if (latest.status !== 200) return { ok: false, message: `could not read the latest release (HTTP ${latest.status})` };
  if (!isReleaseTag(latest.tagName)) return { ok: false, message: `the latest release has an invalid tag "${latest.tagName}"` };
  if (compareVersions(tag.slice(1), latest.tagName.slice(1)) <= 0) {
    return { ok: false, message: `${tag} is not newer than the latest release ${latest.tagName}` };
  }
  return { ok: true, message: `${tag} is newer than ${latest.tagName}` };
}

/** "vX.Y.Z", the only tag form the release workflow publishes. */
function isReleaseTag(tag) {
  return typeof tag === "string" && tag.startsWith("v") && isReleaseVersion(tag.slice(1));
}

async function fetchLatest(repo, token) {
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    });
    if (!response.ok) return { status: response.status };
    return { status: response.status, tagName: (await response.json()).tag_name };
  } catch {
    return { status: 0 };
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { GITHUB_REPOSITORY: repo, GITHUB_REF_NAME: tag, GH_TOKEN: token } = process.env;
  const result = checkRelease(tag, await fetchLatest(repo, token));
  console.log(result.ok ? result.message : `::error::${result.message}`);
  process.exitCode = result.ok ? 0 : 1;
}
