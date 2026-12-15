/**
 * OSS 0.3.4 — reproducible RC packaging script (Windows / cross-platform).
 *
 * Produces (does NOT delete or overwrite earlier RCs):
 *   release/ERP-Agent-SaaS-v<ver>-rc.tar.gz       — source release
 *   release/ERP-Agent-SaaS-v<ver>-deploy.tar.gz   — runnable package (source + prebuilt dist + scripts)
 *   release/SHA256SUMS-v<ver>.txt                 — checksums for both
 *
 * Excludes: node_modules, dist (in the source RC), *.db*, .env, bootstrap-credentials,
 *           dev-tools/, .runtime/, release/, .git/, tests tmp, .m1/.m1r/.u3/.research.
 * Verifies: version consistency, secret scan (no API keys / private keys), no DB files.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..");
const pkgFile = join(ROOT, "apps", "erp_agent_saas", "server", "package.json");
const VERSION = JSON.parse(readFileSync(pkgFile, "utf8")).version;
const REL = join(ROOT, "release");
mkdirSync(REL, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const stage = join(tmpdir(), `rc-${VERSION}-${stamp}`);
const srcStage = join(stage, `ERP-Agent-SaaS-v${VERSION}-rc`);
const depStage = join(stage, `ERP-Agent-SaaS-v${VERSION}-deploy`);
rmSync(stage, { recursive: true, force: true });
mkdirSync(srcStage, { recursive: true });
mkdirSync(depStage, { recursive: true });

const FORBIDDEN = [
  "node_modules", "dev-tools", ".git", ".runtime", "release", ".m1", ".m1r", ".u3", ".research",
];

function shouldExclude(absPath) {
  const rel = relative(ROOT, absPath).replace(/\\/g, "/");
  const segs = rel.split("/");
  const base = segs.pop() ?? "";
  // exclude any forbidden directory at any depth (node_modules, dev-tools, .git, .runtime, release, ...)
  if (segs.some((s) => FORBIDDEN.includes(s)) || FORBIDDEN.includes(base)) return true;
  if (base === ".env" || (/^\.env\./.test(base) && base !== ".env.example")) return true;
  if (base === "bootstrap-credentials.txt") return true;
  if (base.endsWith(".db") || base.endsWith(".db-wal") || base.endsWith(".db-shm")) return true;
  if (/\.(pem|key|p12|pfx)$/i.test(base)) return true;
  return false;
}

function copyTree(src, dst, { includeDist = false } = {}) {
  cpSync(src, dst, {
    recursive: true,
    force: true,
    filter: (p) => {
      if (shouldExclude(p)) return false;
      const rel = relative(ROOT, p).replace(/\\/g, "/");
      if (!includeDist && /(^|\/)dist(\/|$)/.test(rel)) return false;
      if (rel === "apps/erp_agent_saas/server/data" || rel.startsWith("apps/erp_agent_saas/server/data/")) return false;
      if (rel === "apps/erp_agent_saas/data" || rel.startsWith("apps/erp_agent_saas/data/")) return false;
      return true;
    },
  });
}

// ---------------- source RC ----------------
for (const f of ["README.md", "README.zh-CN.md", "CHANGELOG.md", "SECURITY.md", "LICENSE", "CONTRIBUTING.md", "THIRD_PARTY_NOTICES.md", ".env.example", ".gitignore"]) {
  if (existsSync(join(ROOT, f))) cpSync(join(ROOT, f), join(srcStage, f));
}
// Include only the user/developer-facing docs (internal audit/test/milestone
// reports are NOT shipped and NOT public). See docs/oss034-milestone-001 and
// docs/oss033-milestone-001.
const DOC_SUBSET = ["docs/oss033-milestone-001", "docs/oss034-milestone-001", "assets/images"];
const INTERNAL_DOC_FILES = new Set(["MILESTONE_SUMMARY.md", "TEST_REPORT.md", "OPEN_SOURCE_RELEASE_REPORT.md"]);
for (const d of ["scripts", "apps", "assets"]) {
  if (existsSync(join(ROOT, d))) copyTree(join(ROOT, d), join(srcStage, d), { includeDist: false });
}
for (const d of DOC_SUBSET) {
  if (!existsSync(join(ROOT, d))) continue;
  cpSync(join(ROOT, d), join(srcStage, d), {
    recursive: true,
    force: true,
    filter: (p) => !INTERNAL_DOC_FILES.has(p.split(/[\\/]/).pop() ?? ""),
  });
}

// ---------------- deploy RC (source + prebuilt dist) ----------------
cpSync(srcStage, depStage, { recursive: true, force: true });
for (const [app, dir] of [["server", join(ROOT, "apps", "erp_agent_saas", "server", "dist")], ["ui", join(ROOT, "apps", "erp_agent_saas", "ui", "dist")]]) {
  if (existsSync(dir)) {
    const target = join(depStage, "apps", "erp_agent_saas", app, "dist");
    cpSync(dir, target, { recursive: true, force: true });
  }
}

// ---------------- checks ----------------
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walk(p)); else out.push(p);
  }
  return out;
}
function assertClean(label, root) {
  const files = walk(root);
  const bad = files.filter((f) => {
    const b = f.split(/[\\/]/).pop();
    return /^\.env$|\.db$|\.db-wal$|\.db-shm$|bootstrap-credentials|\.pem$|\.key$|\.p12$|\.pfx$/.test(b)
      || /[\\/]dev-tools[\\/]/.test(f) || /[\\/]node_modules[\\/]/.test(f);
  });
  if (bad.length > 0) throw new Error(`[${label}] forbidden files in stage: ${bad.slice(0, 5).join(", ")}`);
  const secretHits = [];
  const secretRe = /sk-[A-Za-z0-9]{20,}|BEGIN (RSA |EC )?PRIVATE KEY|AKIA[0-9A-Z]{16}/;
  for (const f of files) {
    if (!/\.(ts|tsx|mjs|js|json|md|txt|example|html|ps1|sql)$/.test(f)) continue;
    const text = readFileSync(f, "utf8");
    if (secretRe.test(text)) secretHits.push(f);
  }
  if (secretHits.length > 0) throw new Error(`[${label}] secret-like content: ${secretHits.slice(0, 5).join(", ")}`);
  return files.length;
}

const nSrc = assertClean("source", srcStage);
const nDep = assertClean("deploy", depStage);

// version consistency
const metaTs = readFileSync(join(srcStage, "apps", "erp_agent_saas", "server", "src", "routes", "meta.ts"), "utf8");
if (!metaTs.includes(`version: "${VERSION}"`)) throw new Error("meta.ts version mismatch");
const uiPkg = JSON.parse(readFileSync(join(srcStage, "apps", "erp_agent_saas", "ui", "package.json"), "utf8"));
if (uiPkg.version !== VERSION) throw new Error("ui package.json version mismatch");

// ---------------- tar + checksums ----------------
// tar with -C stage <folderName> for a clean single top-level folder

function tarFolder(folder) {
  const out = join(REL, folder + ".tar.gz");
  execFileSync("tar", ["-czf", out, "-C", stage, folder], { stdio: "ignore" });
  return out;
}
const srcTar = tarFolder(`ERP-Agent-SaaS-v${VERSION}-rc`);
const depTar = tarFolder(`ERP-Agent-SaaS-v${VERSION}-deploy`);

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex").toUpperCase();
}
const sums = [
  `${sha256(srcTar)}  ${srcTar.split(/[\\/]/).pop()}`,
  `${sha256(depTar)}  ${depTar.split(/[\\/]/).pop()}`,
];
writeFileSync(join(REL, `SHA256SUMS-v${VERSION}.txt`), sums.join("\n") + "\n", "utf8");

console.log(JSON.stringify({
  version: VERSION,
  source: { file: srcTar, bytes: statSync(srcTar).size, sha256: sha256(srcTar), files: nSrc },
  deploy: { file: depTar, bytes: statSync(depTar).size, sha256: sha256(depTar), files: nDep },
  sumsFile: join(REL, `SHA256SUMS-v${VERSION}.txt`),
}, null, 2));

rmSync(stage, { recursive: true, force: true });






