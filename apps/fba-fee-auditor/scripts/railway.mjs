// The online fee auditor on Railway.
//
//   node scripts/railway.mjs keys     copy the secret keys from this PC's
//                                     settings files to Railway (never shown)
//   node scripts/railway.mjs deploy   put the last commit online
//
// Deploying goes through here, not GitHub: the railway.json at the top of the
// repo is the PNL Calculator's, and would be used for this app too.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT = "dba94e09-8ec3-4135-8dff-dbc5954ef2ed";
const SERVICE = "fba-fee-auditor";
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(app, "..", "..");
// On Windows npm installs a .cmd wrapper, which Node can't start directly.
const npmExe = path.join(process.env.APPDATA ?? "", "npm", "node_modules", "@railway", "cli", "bin", "railway.exe");
const exe = fs.existsSync(npmExe) ? npmExe : "railway";

const work = fs.mkdtempSync(path.join(os.tmpdir(), "fee-auditor-"));
const railway = (args, opts = {}) => {
  const r = spawnSync(exe, args, { cwd: work, encoding: "utf8", ...opts });
  if (r.error || r.status !== 0) throw new Error(`railway ${args[0]} failed: ${r.error?.message ?? r.stderr ?? ""}`.trim());
  return r.stdout ?? "";
};

const readEnv = (file) =>
  Object.fromEntries(
    fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean)
      .map((m) => [m[1], m[2].trim().replace(/^(["'])(.*)\1$/, "$2")]),
  );

function keys() {
  const env = readEnv(path.join(app, ".env.local"));
  const hub = readEnv(path.resolve(repo, "..", "app-hub", ".env"));
  // Sign-in must use the public key of the same project the URL points at.
  if (new URL(hub.VITE_SUPABASE_URL).host !== new URL(env.PRODUCT_LIBRARY_SUPABASE_URL).host) throw new Error("The app hub uses a different Supabase project.");
  const online = JSON.parse(railway(["variable", "-s", SERVICE, "--json"]));
  const values = {
    AUTH_SUPABASE_ANON_KEY: hub.VITE_SUPABASE_PUBLISHABLE_KEY,
    PRODUCT_LIBRARY_SUPABASE_KEY: env.PRODUCT_LIBRARY_SUPABASE_KEY,
    PNL_SUPABASE_SERVICE_ROLE_KEY: env.PNL_SUPABASE_SERVICE_ROLE_KEY,
    CLICKUP_API_TOKEN: env.CLICKUP_API_TOKEN,
    RESEND_API_KEY: env.RESEND_API_KEY,
    // Lets the gateway start the daily report. Made once, kept after that.
    ...(online.SCHEDULER_KEY ? {} : { SCHEDULER_KEY: randomBytes(32).toString("hex") }),
  };
  const missing = Object.keys(values).filter((k) => !values[k]);
  if (missing.length) throw new Error(`Not found on this PC: ${missing.join(", ")}`);
  for (const [k, v] of Object.entries(values)) {
    railway(["variable", "set", k, "--stdin", "--skip-deploys", "-s", SERVICE], { input: v });
    console.log(`  ${k}  saved`);
  }
  console.log("Done. All keys are on Railway.");
}

function deploy() {
  const commit = execFileSync("git", ["log", "-1", "--format=%h %s"], { cwd: repo, encoding: "utf8" }).trim();
  const src = path.join(work, "src");
  fs.mkdirSync(src);
  // Only committed files: never .env.local, .data or work in progress.
  execFileSync("git", ["archive", "-o", path.join(work, "src.tar"), "HEAD"], { cwd: repo });
  execFileSync("tar", ["-xf", "../src.tar"], { cwd: src });
  fs.copyFileSync(path.join(src, "apps", SERVICE, "railway.json"), path.join(src, "railway.json"));
  console.log(`Deploying ${commit}`);
  railway(["link", "-p", PROJECT, "-e", "production", "-s", SERVICE], { cwd: src });
  railway(["up", "--ci", "-s", SERVICE, "-m", commit], { cwd: src, stdio: "inherit" });
}

const job = { keys, deploy }[process.argv[2]];
try {
  if (!job) throw new Error("Use: node scripts/railway.mjs keys | deploy");
  railway(["link", "-p", PROJECT, "-e", "production", "-s", SERVICE]);
  job();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
