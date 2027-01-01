export type UpdatePlatform = "windows" | "android";

export type AppRelease = {
  id?: string | number;
  platform: UpdatePlatform;
  version: string;
  file_path: string;
  notes: string;
  created_at?: string;
};

export type UpdateProgress = {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
};

export type InstallUpdateResult =
  { status: "installing" | "permission_required" } | { error: string };

type ParsedSemver = {
  major: number;
  minor: number;
  patch: number;
  prerelease: (number | string)[];
};

const SEMVER_REGEX =
  /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function cleanVersionString(raw: string): string {
  return raw.trim().replace(/^[vV]+/, "");
}

export function parseSemver(raw: string): ParsedSemver | null {
  const trimmed = raw.trim();
  const match = SEMVER_REGEX.exec(trimmed);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = match[2] !== undefined ? Number(match[2]) : 0;
  const patch = match[3] !== undefined ? Number(match[3]) : 0;
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  const prerelease = match[4]
    ? match[4]
        .split(".")
        .filter((part) => part.length > 0)
        .map((part) => (/^\d+$/.test(part) ? Number(part) : part))
    : [];
  return { major, minor, patch, prerelease };
}

export function compareSemver(a: string, b: string): number {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (!left || !right) return 0;

  if (left.major !== right.major) return left.major > right.major ? 1 : -1;
  if (left.minor !== right.minor) return left.minor > right.minor ? 1 : -1;
  if (left.patch !== right.patch) return left.patch > right.patch ? 1 : -1;

  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0;
  if (left.prerelease.length === 0) return 1;
  if (right.prerelease.length === 0) return -1;

  const len = Math.max(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < len; i++) {
    const l = left.prerelease[i];
    const r = right.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const lNum = typeof l === "number";
    const rNum = typeof r === "number";
    if (lNum && rNum) return l > r ? 1 : -1;
    if (lNum !== rNum) return lNum ? -1 : 1;
    return String(l) > String(r) ? 1 : -1;
  }
  return 0;
}

export function isNewerVersion(remote: string, current: string): boolean {
  if (!parseSemver(remote) || !parseSemver(current)) return false;
  return compareSemver(remote, current) > 0;
}

export function normalizeReleasePath(rawPath: string): string {
  return rawPath.trim().replace(/^\/+/, "");
}

export function parseAppRelease(
  raw: unknown,
  expectedPlatform?: UpdatePlatform,
): AppRelease | null {
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (!candidate || typeof candidate !== "object") return null;
  const row = candidate as Record<string, unknown>;

  const platform = row.platform;
  if (platform !== "windows" && platform !== "android") return null;
  if (expectedPlatform && platform !== expectedPlatform) return null;

  if (typeof row.version !== "string") return null;
  const version = cleanVersionString(row.version);
  if (!version || !parseSemver(version)) return null;

  if (typeof row.file_path !== "string") return null;
  const filePath = normalizeReleasePath(row.file_path);
  if (!filePath || filePath.includes("..")) return null;

  const notes =
    typeof row.notes === "string"
      ? row.notes.trim()
      : typeof row.changelog === "string"
        ? row.changelog.trim()
        : "";
  const createdAt =
    typeof row.created_at === "string" ? row.created_at : undefined;
  const id =
    typeof row.id === "string" || typeof row.id === "number"
      ? row.id
      : undefined;

  return {
    ...(id !== undefined ? { id } : {}),
    platform,
    version,
    file_path: filePath,
    notes,
    ...(createdAt ? { created_at: createdAt } : {}),
  };
}

export function isAllowedSupabaseReleaseUrl(
  rawUrl: string,
  supabaseBaseUrl: string,
): boolean {
  const target = URL.parse(rawUrl);
  const base = URL.parse(supabaseBaseUrl);
  if (!target || !base) return false;
  if (target.protocol !== "https:") return false;
  if (target.username || target.password) return false;
  if (target.origin !== base.origin) return false;
  return (
    target.pathname.startsWith("/storage/v1/object/sign/releases/") ||
    target.pathname.startsWith("/storage/v1/object/public/releases/")
  );
}
