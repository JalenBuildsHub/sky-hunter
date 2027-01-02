import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const TEXT_EXTENSIONS = new Set([
  ".mjs",
  ".js",
  ".json",
  ".html",
  ".css",
  ".md",
  ".txt",
  ".xml",
  ".svg",
  ".yml",
  ".yaml",
]);

function walkRepoFiles(dir, relPrefix = "") {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkRepoFiles(abs, rel));
    } else {
      out.push({ rel, abs });
    }
  }
  return out;
}

function isTextFile(rel) {
  const base = path.basename(rel);
  if (base === "LICENSE") return true;
  return TEXT_EXTENSIONS.has(path.extname(rel).toLowerCase());
}

test("public repository contains zero private workstation paths, loopback hosts, or credential leaks", () => {
  const forbiddenPatterns = [
    { name: "Windows user profile path", re: /[A-Z]:\\Users\\/i },
    { name: "POSIX home profile path", re: /\/(?:Users|home)\/[A-Za-z0-9._-]+\// },
    { name: "Desktop absolute path", re: /[A-Z]:\\[^:\r\n]*\\Desktop\\/i },
    { name: "Loopback HTTP endpoint", re: /https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/i },
    { name: "GitHub token prefix", re: /\b(?:ghp|gho|github_pat)_[A-Za-z0-9_]{12,}/ },
    { name: "AWS access key ID", re: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: "PEM private key block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
    { name: "Live API secret key", re: /\bsk[-_](?:live|proj|ant)[-_][A-Za-z0-9]{12,}/ },
    { name: "Internal Workers subdomain", re: /\.workers\.dev\b/i },
  ];

  const violations = [];
  for (const file of walkRepoFiles(REPO_ROOT)) {
    if (!isTextFile(file.rel)) continue;
    if (file.rel === "tests/public-hygiene.test.mjs") continue;
    const text = fs.readFileSync(file.abs, "utf8");
    for (const rule of forbiddenPatterns) {
      if (rule.re.test(text)) {
        violations.push(`${file.rel}: matched forbidden pattern [${rule.name}]`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("public repository commits zero raw broker dumps or dotenv secret files", () => {
  const files = walkRepoFiles(REPO_ROOT).map((f) => f.rel);
  const disallowed = files.filter(
    (rel) =>
      /(?:^|\/)\.env(?:\.|$)/i.test(rel) ||
      /(?:^|\/)rubin_public_example\.json$/i.test(rel) ||
      /\.raw\.json$/i.test(rel),
  );
  assert.deepEqual(disallowed, []);
});

test("public pages and README maintain scientific integrity with zero fabricated discovery claims", () => {
  const docsToCheck = ["README.md", "llms.txt", "index.html", "guide/index.html", "methodology/index.html"];
  const hypePatterns = [
    /\bconfirmed\s+planet\s*(?:9|nine)\b/i,
    /\bdiscovered\s+planet\s*(?:9|nine)\b/i,
    /\bwe\s+discovered\s+a\s+new\s+(?:planet|supernova|y-dwarf|brown\s+dwarf)\b/i,
    /\bautomated\s+discovery\s+confirmation\b/i,
  ];
  const violations = [];
  for (const rel of docsToCheck) {
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    for (const re of hypePatterns) {
      if (re.test(text)) {
        violations.push(`${rel}: matched unsupported discovery claim ${re}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("MIT LICENSE exists and HTML pages carry valid canonical links, JSON-LD, and Rubin non-affiliation notice", () => {
  const license = fs.readFileSync(path.join(REPO_ROOT, "LICENSE"), "utf8");
  assert.match(license, /^MIT License/m);

  const htmlPages = ["index.html", "guide/index.html", "methodology/index.html"];
  for (const rel of htmlPages) {
    const html = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\/jalenbuildshub\.github\.io\/sky-hunter\//);
    const jsonLdMatches = [...html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.ok(jsonLdMatches.length >= 1, `${rel} missing JSON-LD`);
    for (const m of jsonLdMatches) {
      assert.doesNotThrow(() => JSON.parse(m[1]), `${rel} has invalid JSON-LD`);
    }
  }

  const indexHtml = fs.readFileSync(path.join(REPO_ROOT, "index.html"), "utf8");
  assert.match(indexHtml, /not affiliated with or endorsed by/i);
  assert.match(indexHtml, /Möller et al\. 2021/);
});

test("static assets/og-card.png is a valid PNG free of text/EXIF metadata leak chunks", () => {
  const buf = fs.readFileSync(path.join(REPO_ROOT, "assets/og-card.png"));
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.subarray(0, 8).equals(pngSig), "Invalid PNG signature");

  const leakedTextChunks = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    if (type === "tEXt" || type === "zTXt" || type === "iTXt" || type === "eXIf") {
      leakedTextChunks.push(type);
    }
    off += 12 + len;
  }
  assert.deepEqual(leakedTextChunks, []);
});
