import test from "node:test";
import assert from "node:assert/strict";
import {
  compareSemver,
  isAllowedSupabaseReleaseUrl,
  isNewerVersion,
  parseAppRelease,
} from "../src/release.ts";

test("Comparación SemVer detecta versiones nuevas, prefijo v y pre-releases", () => {
  assert.equal(compareSemver("1.3.0", "1.3.0"), 0);
  assert.equal(compareSemver("v1.3.0", "1.3.0"), 0);
  assert.equal(isNewerVersion("1.3.1", "1.3.0"), true);
  assert.equal(isNewerVersion("1.10.0", "1.3.9"), true);
  assert.equal(isNewerVersion("v2.0.0", "1.99.99"), true);
  assert.equal(isNewerVersion("1.2.9", "1.3.0"), false);
  assert.equal(isNewerVersion("1.4.0", "1.4.0-beta.1"), true);
  assert.equal(isNewerVersion("1.4.0-beta.1", "1.4.0"), false);
  assert.equal(isNewerVersion("1.4.0-beta.2", "1.4.0-beta.1"), true);
  assert.equal(isNewerVersion("invalid", "1.3.0"), false);
});

test("Valida filas de app_releases y rechaza entradas inválidas o path traversal", () => {
  const valid = parseAppRelease(
    [
      {
        id: 1,
        platform: "android",
        version: "v1.4.0",
        file_path: "android/Hiro-Music-1.4.0.apk",
        notes: "Mejoras de audio",
        created_at: "2027-01-01T00:00:00Z",
      },
    ],
    "android",
  );
  assert.deepEqual(valid, {
    id: 1,
    platform: "android",
    version: "1.4.0",
    file_path: "android/Hiro-Music-1.4.0.apk",
    notes: "Mejoras de audio",
    created_at: "2027-01-01T00:00:00Z",
  });
  assert.equal(parseAppRelease({}, "windows"), null);
  assert.equal(
    parseAppRelease(
      {
        platform: "windows",
        version: "1.4.0",
        file_path: "../outside.exe",
      },
      "windows",
    ),
    null,
  );
  assert.equal(
    parseAppRelease(
      {
        platform: "android",
        version: "1.4.0",
        file_path: "app.apk",
      },
      "windows",
    ),
    null,
  );
});

test("Admite solo URLs firmadas HTTPS del bucket releases del proyecto Supabase", () => {
  const base = "https://boxvpzoccvvimjpqqypb.supabase.co";
  assert.equal(
    isAllowedSupabaseReleaseUrl(
      "https://boxvpzoccvvimjpqqypb.supabase.co/storage/v1/object/sign/releases/win/Hiro-1.4.0.exe?token=abc",
      base,
    ),
    true,
  );
  assert.equal(
    isAllowedSupabaseReleaseUrl(
      "http://boxvpzoccvvimjpqqypb.supabase.co/storage/v1/object/sign/releases/win/Hiro.exe?token=abc",
      base,
    ),
    false,
  );
  assert.equal(
    isAllowedSupabaseReleaseUrl(
      "https://evil.example.com/storage/v1/object/sign/releases/win/Hiro.exe?token=abc",
      base,
    ),
    false,
  );
  assert.equal(
    isAllowedSupabaseReleaseUrl(
      "https://boxvpzoccvvimjpqqypb.supabase.co/storage/v1/object/sign/avatars/pic.png?token=abc",
      base,
    ),
    false,
  );
});
