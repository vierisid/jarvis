#!/usr/bin/env bash
# Tests for the release tag gate in .github/workflows/release-exec.yml (#644).
# Needs bash and bun (for Bun.YAML); no network, no Docker, no GitHub.
#
# The validator is a `run:` block inside the workflow, not a script file, on
# purpose: its job holds `permissions: {}` and checks nothing out, so there is
# no file to call. This test therefore pulls that block out of the YAML and
# executes it VERBATIM against each fixture, with the env the runner would give
# it. A copy of the regex kept here would pass forever while the workflow
# drifted.
#
# Three parts:
#   1. the validator: accept/reject for each tag, what reaches $GITHUB_OUTPUT,
#      that a hostile tag is never evaluated (a sentinel file stays absent),
#      that a real run must be building the tag it publishes, and that a UTF-8
#      locale does not widen the alphabet;
#   2. the structure that makes the validator the ONLY control that matters:
#      no `run:` contains a `${{ }}` expression; the raw tag (by expression, by
#      bracket syntax, or through $GITHUB_REF/$GITHUB_REF_NAME) is read nowhere
#      but the validator's env; the gate's outputs forward exactly what the
#      validator wrote; every output a job reads exists; every job that reads
#      one lists validate-tag in `needs:` (the needs context holds direct
#      dependencies only, so a missing entry silently yields ""); no consumer
#      runs after a failed gate; and every job sits downstream of it;
#   3. the structure check run against mutated copies of the workflow, one hole
#      per copy, each of which must be reported -- so a structure check that
#      has been neutered fails here instead of passing everything.
#   Plus (#685) the dry-run decision in release-exec.yml and
#   sidecar-release.yml: each site that makes it is evaluated under a tag
#   push, a real dispatch and a dry dispatch, and they must agree.
#   Plus (#781, #779) the artifact handoffs into the jobs that sign and
#   publish: sidecar-release.yml publish-sidecar, and installer-release.yml
#   sign-windows and publish. Each check is executed verbatim against
#   tampered, extra, missing and undigested fixtures.
#   Plus (#680, #868) the image path: one build in build-image, into an OCI
#   archive, by a job with no registry scope; smoke-image loading and
#   running exactly that archive and rehearsing its push on a loopback
#   registry; publish-docker, the only job holding packages: write, pushing
#   it by digest and tagging it after the approval chain, by the very script
#   the rehearsal runs. The push script and the archive load are executed
#   verbatim against docker and skopeo stubs, with tampered, wrong and
#   missing inputs.
#   Plus (#817) post-sign verification in a job without id-token, on the
#   digest that ships, gating the publish.
#   Plus (#870) the macOS split: the darwin legs and build-macos build an
#   unsigned bundle and upload it under unsigned-*, and sign-sidecar-darwin
#   and sign-macos take it by that digest, unpack only the bundle, sign, and
#   hand on their own digest. The digest checks and unpack steps executed
#   verbatim against tampered, extra, missing, linked and escaping fixtures.
#   Plus (#921) macOS signing fails closed: each signer decides in a
#   readiness step (executed verbatim against every combination of secrets,
#   dry run and escape hatch), a job holding no secret refuses an unsigned
#   answer on a real run and checks the team that signed what ships with
#   verify-macos-signature.sh (executed against codesign, stapler, spctl and
#   hdiutil stand-ins), and the publish waits for it.
#   Plus (#684, #818) the version gates of sidecar-release.yml and
#   installer-release.yml, executed verbatim against hostile VERSION files,
#   and no ${{ }} inside any run: of either workflow, nor (#998) of
#   release.yml, whose tag guard is executed verbatim against a gh stub
#   answering as gh does for each outcome measured.
#   Plus one sink executed directly -- pack-brain's `npm version` -- with a
#   hostile value and no validator in front of it, to show the env-quoted form
#   is safe on its own and not just because the gate stopped the input.
#
# Run from anywhere:  .github/scripts/release-exec.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKFLOW="${RELEASE_EXEC_WORKFLOW:-${HERE}/../workflows/release-exec.yml}"

pass=0
fail=0
ok() {
	pass=$((pass + 1))
	echo "  ok   - $1"
}
no() {
	fail=$((fail + 1))
	echo "  FAIL - $1"
	[ -n "${2:-}" ] && printf '%s\n' "$2" | sed 's/^/         /'
}

WORK="$(mktemp -d)" || exit 1
trap 'rm -rf "$WORK"' EXIT

command -v bun >/dev/null || {
	echo "bun is required (Bun.YAML)" >&2
	exit 1
}

# yq <mode> [args]: read a workflow (default $WORKFLOW, or $YQ_FILE) with Bun's
# YAML parser.
yq() {
	# shellcheck disable=SC2016 # JavaScript source, not shell: nothing should expand.
	WORKFLOW="${YQ_FILE:-$WORKFLOW}" SCRIPTS_DIR="${BUILD_SCRIPTS_DIR:-$HERE}" bun -e '
const mode = process.argv[1];
const doc = Bun.YAML.parse(await Bun.file(process.env.WORKFLOW).text());
const jobs = doc.jobs ?? {};
const needsOf = (j) => [jobs[j]?.needs ?? []].flat();
const findStep = (job, pred) => (jobs[job]?.steps ?? []).find(pred);
// The release gates (v0.17.2). publish-docker, github-release and
// discord-notify spell out their gate instead of taking the default
// success(), which counts every skipped job above as a failure, the
// publish-sidecar call skipped by design (no sidecar release due) included.
// A skipped publish-sidecar passes only with sidecar-build saying nothing
// was due (released false, no digests). release-complete fails a run that
// published brain without the rest. Each if is pinned byte for byte here
// (the structure check) and evaluated case by case (the gates mode).
const SIDECAR_DONE = "(needs.publish-sidecar.result == \x27success\x27 || (needs.publish-sidecar.result == \x27skipped\x27 && needs.sidecar-build.outputs.released == \x27false\x27 && needs.sidecar-build.outputs.digests == \x27\x27))";
const GATES = {
  "publish-docker": "${{ !cancelled() && needs.validate-tag.result == \x27success\x27 && needs.build-image.result == \x27success\x27 && needs.smoke-image.result == \x27success\x27 && needs.sidecar-build.result == \x27success\x27 && needs.publish-brain.result == \x27success\x27 && " + SIDECAR_DONE + " }}",
  "github-release": "${{ !cancelled() && needs.validate-tag.result == \x27success\x27 && needs.sidecar-build.result == \x27success\x27 && needs.publish-docker.result == \x27success\x27 && " + SIDECAR_DONE + " }}",
  "discord-notify": "${{ !cancelled() && inputs.dry_run != true && needs.validate-tag.result == \x27success\x27 && needs.github-release.result == \x27success\x27 }}",
  "release-complete": "${{ !cancelled() && needs.publish-brain.result == \x27success\x27 && (needs.publish-docker.result != \x27success\x27 || needs.github-release.result != \x27success\x27) }}",
};

// A small evaluator for the GitHub expression subset these use: literals,
// inputs.dry_run, ! == != && || and parentheses, with GitHub loose
// equality (different types compare as numbers, so null == false is true)
// and its truthiness. Anything else is reported, never guessed at.
// With a ctx (the release gates, v0.17.2) it also knows needs.<job>.result,
// needs.<job>.outputs.<name> (ctx.needs; a missing one is null) and the
// status functions (ctx.status).
const evaluate = (src, value, ctx) => {
  const m = /^\$\{\{([\s\S]*)\}\}$/.exec(String(src).trim());
  if (!m) throw new Error("not a single ${{ }} expression");
  const toks = m[1].match(/\s+|\x27(?:[^\x27]|\x27\x27)*\x27|&&|\|\||==|!=|!|\(|\)|[A-Za-z_][\w.-]*|\S/g).filter((t) => !/^\s+$/.test(t));
  let i = 0;
  const peek = () => toks[i];
  const num = (v) => v === null ? 0 : typeof v === "boolean" ? Number(v) : typeof v === "string" ? (v.trim() === "" ? 0 : Number(v)) : v;
  const eq = (a, b) => typeof a === typeof b && a !== null && b !== null
    ? (typeof a === "string" ? a.toLowerCase() === b.toLowerCase() : a === b)
    : (a === null && b === null) || num(a) === num(b);
  const truthy = (v) => !(v === false || v === null || v === "" || v === 0 || Number.isNaN(v));
  const primary = () => {
    const t = toks[i++];
    if (t === "(") { const v = or(); if (toks[i++] !== ")") throw new Error("unbalanced parentheses"); return v; }
    if (t === "true") return true;
    if (t === "false") return false;
    if (t === "null") return null;
    if (/^\x27/.test(t ?? "")) return t.slice(1, -1).replace(/\x27\x27/g, "\x27");
    // EVAL_INPUTS (a JSON object) evaluates any inputs.<name> against it,
    // an undeclared one as null, as GitHub does (#952 uses it for the
    // publish_only gates). Without it only inputs.dry_run is known.
    if (EVAL_INPUTS && /^inputs\.[A-Za-z_][\w-]*$/.test(t ?? "")) { const k = t.slice(7).toLowerCase(); return k in EVAL_INPUTS ? EVAL_INPUTS[k] : null; }
    if (/^inputs\.dry_run$/i.test(t ?? "")) return value;
    if (ctx && /^(?:always|success|failure|cancelled)$/.test(t ?? "") && toks[i] === "(" && toks[i + 1] === ")") { i += 2; return t === "always" ? true : Boolean(ctx.status[t]); }
    const nm = /^needs\.([A-Za-z_][\w-]*)\.(result|outputs\.([A-Za-z_][\w-]*))$/.exec(t ?? "");
    if (ctx && nm) { const j = ctx.needs[nm[1]]; if (!j) return null; const r = nm[3] === undefined ? j.result : j.outputs?.[nm[3]]; return r === undefined ? null : r; }
    throw new Error("cannot evaluate " + JSON.stringify(t));
  };
  // GitHub precedence: ! binds tighter than == and !=, which bind tighter
  // than &&, then ||. So !a == b is (!a) == b.
  const not = () => { if (peek() === "!") { i++; return !truthy(not()); } return primary(); };
  const cmp = () => {
    const a = not();
    if (peek() === "==" || peek() === "!=") { const op = toks[i++]; const b = not(); return op === "==" ? eq(a, b) : !eq(a, b); }
    return a;
  };
  const and = () => { let v = cmp(); while (peek() === "&&") { i++; const r = cmp(); v = truthy(v) ? r : v; } return v; };
  const or = () => { let v = and(); while (peek() === "||") { i++; const r = and(); v = truthy(v) ? v : r; } return v; };
  const v = or();
  if (i !== toks.length) throw new Error("trailing " + JSON.stringify(toks.slice(i).join(" ")));
  return { v, truthy };
};
const EVAL_INPUTS = process.env.EVAL_INPUTS === undefined ? null : JSON.parse(process.env.EVAL_INPUTS);
if (mode === "gates") {
  // v0.17.2: what the jobs after the npm publishes do, in each case. The
  // jobs above them take the results a case gives (success otherwise); the
  // four gated jobs are decided in order from their if, verbatim, as GitHub
  // does: with no status function in it, an if is success() && (if), and
  // success() is false when any job above, all the way up, did not succeed.
  // A job that runs succeeds, unless the case fails it; release-complete
  // fails whenever it runs, which is its job. One line per wrong answer.
  const SIM = ["publish-docker", "github-release", "discord-notify", "release-complete"];
  const NEW_SIDECAR = { "sidecar-build": { released: "true", digests: "linux-x64=a" }, "publish-sidecar": { released: "true" } };
  const SAME_SIDECAR = { "sidecar-build": { released: "false", digests: "" } };
  const CASES = [
    ["a release with a new sidecar", {}, NEW_SIDECAR, false, false, {}, "success success success skipped"],
    ["a brain-only release, sidecar/VERSION already on npm (v0.17.2)", { "publish-sidecar": "skipped" }, SAME_SIDECAR, false, false, {}, "success success success skipped"],
    ["the sidecar publish failed", { "publish-sidecar": "failure" }, NEW_SIDECAR, false, false, {}, "skipped skipped skipped failure"],
    ["publish-sidecar skipped while a sidecar release was due", { "publish-sidecar": "skipped" }, NEW_SIDECAR, false, false, {}, "skipped skipped skipped failure"],
    ["publish-sidecar skipped with digests but released false", { "publish-sidecar": "skipped" }, { "sidecar-build": { released: "false", digests: "linux-x64=a" } }, false, false, {}, "skipped skipped skipped failure"],
    ["publish-sidecar cancelled", { "publish-sidecar": "cancelled" }, NEW_SIDECAR, false, false, {}, "skipped skipped skipped failure"],
    ["the sidecar build failed", { "sidecar-build": "failure", "publish-sidecar": "skipped", "publish-brain": "skipped" }, {}, false, false, {}, "skipped skipped skipped skipped"],
    ["the brain publish failed, sidecar unchanged", { "publish-brain": "failure", "publish-sidecar": "skipped" }, SAME_SIDECAR, false, false, {}, "skipped skipped skipped skipped"],
    ["the brain publish failed, sidecar published", { "publish-brain": "failure" }, NEW_SIDECAR, false, false, {}, "skipped skipped skipped skipped"],
    ["the run cancelled at the approval", { "publish-brain": "cancelled", "publish-sidecar": "cancelled" }, NEW_SIDECAR, false, true, {}, "skipped skipped skipped skipped"],
    ["the run cancelled after brain published", { "publish-sidecar": "skipped" }, SAME_SIDECAR, false, true, {}, "skipped skipped skipped skipped"],
    ["the smoke test failed", { "smoke-image": "failure", "sidecar-build": "skipped", "pack-brain": "skipped", "publish-sidecar": "skipped", "publish-brain": "skipped" }, {}, false, false, {}, "skipped skipped skipped skipped"],
    ["publish-docker failed", {}, NEW_SIDECAR, false, false, { "publish-docker": "failure" }, "failure skipped skipped failure"],
    ["github-release failed, sidecar unchanged", { "publish-sidecar": "skipped" }, SAME_SIDECAR, false, false, { "github-release": "failure" }, "success failure skipped failure"],
    ["a dry run (the sidecar is always rehearsed)", {}, NEW_SIDECAR, true, false, {}, "success success skipped skipped"],
    ["a dry run whose sidecar rehearsal failed", { "publish-sidecar": "failure" }, NEW_SIDECAR, true, false, {}, "skipped skipped skipped failure"],
  ];
  if (process.env.GATES_LABELS) { console.log(CASES.map((c) => c[0]).join("\n")); process.exit(0); }
  const out = [];
  const above = (j, seen = new Set()) => { for (const n of needsOf(j)) if (!seen.has(n)) { seen.add(n); above(n, seen); } return seen; };
  for (const [label, given, outputs, dry, cancelled, fails, want] of CASES) {
    const res = {};
    for (const j of Object.keys(jobs)) if (!SIM.includes(j)) res[j] = given[j] ?? "success";
    const got = [];
    for (const j of SIM) {
      if (!jobs[j]) { got.push("missing"); continue; }
      const up = [...above(j)];
      const undecided = up.filter((a) => !(a in res));
      if (undecided.length) { out.push(label + ": " + j + " needs " + undecided.join(", ") + ", decided after it"); got.push("?"); continue; }
      const src = String(jobs[j].if ?? "success()").trim();
      const status = { cancelled, success: !cancelled && up.every((a) => res[a] === "success"), failure: up.some((a) => res[a] === "failure") };
      const ctx = { needs: Object.fromEntries(needsOf(j).map((n) => [n, { result: res[n], outputs: outputs[n] ?? {} }])), status };
      let r;
      try { r = evaluate(src.startsWith("${{") ? src : "${{ " + src + " }}", dry, ctx); }
      catch (e) { out.push(label + ": " + j + " if: " + e.message); got.push("?"); continue; }
      let run = r.truthy(r.v);
      if (!/\b(?:always|failure|cancelled|success)\s*\(/.test(src)) run = run && status.success;
      res[j] = !run ? "skipped" : j === "release-complete" ? "failure" : fails[j] ?? "success";
      got.push(res[j]);
    }
    if (got.join(" ") !== want)
      out.push(label + ": " + SIM.map((j, k) => j + " " + got[k]).join(", ") + "; want " + SIM.map((j, k) => j + " " + want.split(" ")[k]).join(", "));
  }
  if (out.length) console.log(out.join("\n"));
  process.exit(0);
}
if (mode === "validator" || mode === "step") {
  const step = mode === "validator"
    ? findStep("validate-tag", (s) => s.id === "validate")
    : findStep(process.argv[2], (s) => s.name === process.argv[3] || s.id === process.argv[3]);
  if (!step || typeof step.run !== "string") process.exit(3);
  process.stdout.write(step.run);
  process.exit(0);
}
if (mode === "run-expressions") {
  // #684: the same rule as the structure check below, for any workflow:
  // no `run:` (or github-script `script:`) contains a ${{ }} expression.
  const found = [];
  for (const [name, job] of Object.entries(jobs))
    for (const [i, s] of (job.steps ?? []).entries()) {
      const label = name + ": step " + (s.name ?? s.id ?? s.uses ?? String(i));
      if (typeof s.run === "string" && s.run.includes("${{")) found.push(label + " has a ${{ }} expression inside run:");
      if (typeof s.with?.script === "string" && s.with.script.includes("${{")) found.push(label + " has a ${{ }} expression inside a script: input");
    }
  if (found.length) console.log(found.join("\n"));
  process.exit(0);
}
if (mode === "dry-run") {
  // #685: one dry-run decision. Every place that must make it (DRY_RUN, and
  // where `env` is not available: the sidecar call inputs, discord-notify,
  // the environment names) spells it `inputs.dry_run == true`, each is
  // EVALUATED under every way the workflow starts, and they must agree. No
  // other expression reads dry_run, nothing redefines DRY_RUN, and every
  // consumer compares DRY_RUN with true and nothing else (a bare
  // `if: env.DRY_RUN` is the string "false", which is truthy).
  const out = [];
  const file = require("node:path").basename(process.env.WORKFLOW);
  const ENV_NAME = "${{ inputs.dry_run == true && \x27release-dry-run\x27 || \x27release\x27 }}";
  const FLAG = "${{ inputs.dry_run == true }}";
  // [description, getter, canonical text, kind]
  const sites = [["env.DRY_RUN", (d) => d.env?.DRY_RUN, FLAG, "env"]];
  if (file === "release-exec.yml") sites.push(
    // #952: the sidecar workflow is called twice, once to build and once to
    // publish, and each call is told the decision on its own.
    ["jobs.sidecar-build.with.dry_run", (d) => d.jobs?.["sidecar-build"]?.with?.dry_run, FLAG, "flag"],
    ["jobs.publish-sidecar.with.dry_run", (d) => d.jobs?.["publish-sidecar"]?.with?.dry_run, FLAG, "flag"],
    // discord-notify also names its gate (v0.17.2), pinned in GATES; here
    // it is evaluated with everything above it successful.
    ["jobs.discord-notify.if", (d) => d.jobs?.["discord-notify"]?.if, GATES["discord-notify"], "notify"],
    ["jobs.publish-brain.environment.name", (d) => d.jobs?.["publish-brain"]?.environment?.name, ENV_NAME, "environment"]);
  else if (file === "sidecar-release.yml") sites.push(
    ["jobs.publish-sidecar.environment.name", (d) => d.jobs?.["publish-sidecar"]?.environment?.name, ENV_NAME, "environment"]);
  // #869: the installer readiness step reads DRY_RUN, whose one site is
  // env.DRY_RUN itself, already in sites. #920 then gated `publish` on the
  // release environment, and an environment name cannot read `env`, so the
  // installer now makes the decision a second time the way the other two
  // workflows do, and is held to the same canonical spelling.
  else if (file === "installer-release.yml") sites.push(
    ["jobs.publish.environment.name", (d) => d.jobs?.publish?.environment?.name, ENV_NAME, "environment"]);
  else out.push("no dry-run sites are known for " + file);
  // EVAL_EXPR set: evaluate it for EVAL_VALUE (JSON) and print the result,
  // so the evaluator itself can be checked against known GitHub answers.
  if (process.env.EVAL_EXPR !== undefined) {
    try { console.log(JSON.stringify(evaluate(process.env.EVAL_EXPR, JSON.parse(process.env.EVAL_VALUE)).v)); }
    catch (e) { console.log("error: " + e.message); }
    process.exit(0);
  }
  // A tag push has no inputs; a dispatch or a workflow_call passes a boolean.
  const starts = [["a tag push", null, false], ["a real dispatch", false, false], ["a dry-run dispatch", true, true]];
  for (const [what, get, canon, kind] of sites) {
    const src = get(doc);
    if (src === undefined) { out.push(what + " is missing"); continue; }
    if (src !== canon) out.push(what + " is " + JSON.stringify(src) + ", not the one spelling " + JSON.stringify(canon));
    for (const [how, value, dry] of starts) {
      let r;
      const ctx = kind === "notify" ? { needs: { "validate-tag": { result: "success" }, "github-release": { result: "success" } }, status: { cancelled: false, success: true, failure: false } } : undefined;
      try { r = evaluate(src, value, ctx); } catch (e) { out.push(what + ": " + e.message); break; }
      const { v, truthy } = r;
      // An env value is the expression result as a string; null becomes "".
      const ok = kind === "env" ? (v === null ? "" : String(v)) === String(dry)
        : kind === "flag" ? v === dry
        : kind === "notify" ? truthy(v) === !dry
        : v === (dry ? "release-dry-run" : "release");
      if (!ok) out.push(what + " disagrees on " + how + " (dry run " + dry + "): it gives " + JSON.stringify(v));
    }
  }
  // Every other reading of the input is a second decision.
  const known = new Set(sites.map(([what]) => what));
  const walk = (o, path) => {
    if (typeof o === "string") {
      // An `if:` is an expression with or without the ${{ }} around it.
      const exprs = /\.if$/.test(path) && !o.includes("${{") ? [o] : o.match(/\$\{\{[\s\S]*?\}\}/g) ?? [];
      // The input, by dot or bracket (contexts are case-insensitive, and
      // github.event.inputs.dry_run contains inputs.dry_run), or the whole
      // inputs context serialised. env.DRY_RUN is the consumer, checked below.
      const readsInput = /\binputs\s*(?:\.\s*dry_run\b|\[\s*["\x27]?dry_run\b)|\btoJSON\s*\(\s*inputs\s*\)/i;
      for (const e of exprs)
        if (readsInput.test(e) && !known.has(path)) out.push(path + " reads dry_run on its own: " + e);
      return;
    }
    if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) walk(v, path + "." + k);
  };
  walk(doc.jobs ?? {}, "jobs");
  walk(doc.concurrency ?? {}, "concurrency");
  for (const [k, v] of Object.entries(doc.env ?? {})) if (k !== "DRY_RUN") walk(v, "env." + k);
  const consumerIf = /^(?:\$\{\{\s*)?env\.DRY_RUN\s*(?:==|!=)\s*\x27true\x27(?:\s*\}\})?$/;
  const consumerRun = /"\$\{?DRY_RUN\}?"\s*!?=\s*"true"/g;
  for (const [name, job] of Object.entries(doc.jobs ?? {})) {
    if (job.env && "DRY_RUN" in job.env) out.push(name + ": redefines DRY_RUN");
    for (const [i, s] of (job.steps ?? []).entries()) {
      const label = name + ": step " + (s.name ?? s.id ?? s.uses ?? String(i));
      if (s.env && "DRY_RUN" in s.env) out.push(label + " redefines DRY_RUN");
      if (/DRY_RUN/.test(String(s.if ?? "")) && !consumerIf.test(String(s.if).trim()))
        out.push(label + " tests DRY_RUN as " + JSON.stringify(s.if) + ", not env.DRY_RUN == or != \x27true\x27");
      if (typeof s.run === "string" && /DRY_RUN/.test(s.run.replace(consumerRun, "")))
        out.push(label + " reads DRY_RUN other than as \"$DRY_RUN\" = or != \"true\"");
    }
  }
  if (out.length) console.log(out.join("\n"));
  process.exit(0);
}
if (mode === "sidecar-digests") {
  // #781: every sidecar-* artifact publish-sidecar publishes crosses with a
  // digest carried as a job output, and is checked against it first.
  const out = [];
  const isUpload = (st) => String(st.uses ?? "").toLowerCase().startsWith("actions/upload-artifact@");
  // Legs of a job: 1 with no matrix, or with a matrix that is exactly one
  // include entry and no axis. Any axis multiplies the legs (and include can
  // add more), so anything else counts as many: they would share one
  // outputs block.
  const legsOf = (j) => {
    const m = jobs[j]?.strategy?.matrix;
    if (m === undefined) return 1;
    if (!m || typeof m !== "object") return Infinity;
    const keys = Object.keys(m);
    return keys.length === 1 && keys[0] === "include" && Array.isArray(m.include) ? m.include.length : Infinity;
  };
  // The digest is taken of the finished file: after it, the job only uploads.
  // want: the artifact names uploaded after it, as a regex; outs: the
  // outputs that must be exactly the digest step outputs of the same name.
  const digestLast = (name, want = /^sidecar-/, outs = ["sha256"]) => {
    const steps = jobs[name]?.steps ?? [];
    const at = steps.findIndex((st) => st.id === "digest");
    if (at < 0) { out.push(name + ": no step with id digest"); return; }
    if (!steps.slice(at + 1).length || !steps.slice(at + 1).every(isUpload))
      out.push(name + ": steps other than uploads run after the digest is taken, so it may not describe what is uploaded");
    if (!steps.slice(at + 1).some((st) => want.test(String(st.with?.name ?? ""))))
      out.push(name + ": does not upload a " + want.source + " artifact after the digest");
    if (steps[at]["continue-on-error"] !== undefined) out.push(name + ": the digest step has continue-on-error");
    for (const o of outs)
      if (jobs[name]?.outputs?.[o] !== "${{ steps.digest.outputs." + o + " }}")
        out.push(name + ": output " + o + " must be ${{ steps.digest.outputs." + o + " }} (got " + JSON.stringify(jobs[name]?.outputs?.[o]) + ")");
  };
  // A matrix shares ONE outputs block across its legs, so any leg can write
  // a name another leg owns. Whatever uploads a sidecar-* artifact is
  // therefore a job with at most one leg, and so the only writer of its own
  // digest.
  for (const [name, job] of Object.entries(jobs))
    if ((job.steps ?? []).some((st) => isUpload(st) && /^sidecar-/.test(String(st.with?.name ?? ""))) && legsOf(name) > 1)
      out.push(name + ": uploads a sidecar-* artifact from a matrix of " + legsOf(name) + " legs, any of which can set the digest output");
  // Each leg job: one leg, the npm package its name says. The linux legs
  // upload what ships; the darwin legs upload their unsigned bundle under
  // unsigned-<leg>, and only sign-sidecar-darwin uploads sidecar-darwin-*
  // (#870), with the digest of each as an output of its own.
  const expectEnv = {};
  for (const leg of ["linux-x64", "linux-arm64", "darwin-arm64", "darwin-x64"]) {
    const j = "build-sidecar-" + leg;
    if (!jobs[j]) { out.push("no " + j + " job"); continue; }
    const inc = jobs[j].strategy?.matrix?.include ?? [];
    if (legsOf(j) !== 1 || inc[0]?.npm_pkg !== leg) out.push(j + ": must build exactly the " + leg + " leg (got " + JSON.stringify(inc.map((l) => l.npm_pkg)) + ")");
    if (leg.startsWith("darwin")) {
      digestLast(j, /^unsigned-/);
      // Whatever the build leg uploads, it is not what ships.
      for (const st of jobs[j].steps ?? [])
        if (isUpload(st) && /^sidecar-/.test(String(st.with?.name ?? "")) && (st.if === undefined || /darwin/.test(String(st.if)) && !/!=/.test(String(st.if))))
          out.push(j + ": uploads " + JSON.stringify(st.with?.name) + " itself; the darwin bundle that ships is the one sign-sidecar-darwin uploads (#870)");
      expectEnv[leg] = "needs.sign-sidecar-darwin.outputs.sha256_" + leg.replace(/-/g, "_");
    } else {
      digestLast(j);
      expectEnv[leg] = "needs." + j + ".outputs.sha256";
    }
  }
  digestLast("sign-sidecar-windows");
  expectEnv["win32-x64"] = "needs.sign-sidecar-windows.outputs.sha256";
  // #870: the darwin signer takes each unsigned bundle by the digest of the
  // build leg that made it, in the step right after its downloads, bound by
  // name so the two legs cannot cross over, and uploads both signed bundles
  // after its digest step, one output each. One job, no matrix.
  const SD = "sign-sidecar-darwin";
  if (!jobs[SD]) out.push("no " + SD + " job");
  else {
    if (legsOf(SD) !== 1) out.push(SD + ": has a matrix, whose legs would share one outputs block");
    digestLast(SD, /^sidecar-darwin-(?:arm64|x64)$/, ["sha256_darwin_arm64", "sha256_darwin_x64"]);
    const steps = jobs[SD].steps ?? [];
    const isDl = (st) => String(st.uses ?? "").toLowerCase().startsWith("actions/download-artifact@");
    const ups = steps.filter(isUpload).map((st) => [st.with?.name, st.with?.path]);
    if (JSON.stringify(ups) !== JSON.stringify([["sidecar-darwin-arm64", "${{ runner.temp }}/out/darwin-arm64/jarvis-app.tar.gz"], ["sidecar-darwin-x64", "${{ runner.temp }}/out/darwin-x64/jarvis-app.tar.gz"]]))
      out.push(SD + ": uploads " + JSON.stringify(ups) + ", not sidecar-darwin-arm64 and sidecar-darwin-x64 from the paths its digest step hashes");
    const dls = steps.map((st, i) => [st, i]).filter(([st]) => isDl(st));
    if (JSON.stringify(dls.map(([st]) => [st.with?.name, st.with?.path])) !== JSON.stringify([["unsigned-darwin-arm64", "${{ runner.temp }}/unsigned/darwin-arm64"], ["unsigned-darwin-x64", "${{ runner.temp }}/unsigned/darwin-x64"]]) ||
        dls.length !== 2 || dls[1][1] !== dls[0][1] + 1)
      out.push(SD + ": must download exactly unsigned-darwin-arm64 and unsigned-darwin-x64, in two consecutive steps, each into runner.temp/unsigned/<leg>");
    const chk = dls.length ? steps[dls[dls.length - 1][1] + 1] : undefined;
    const CENV = { SHA_DARWIN_ARM64: "${{ needs.build-sidecar-darwin-arm64.outputs.sha256 }}", SHA_DARWIN_X64: "${{ needs.build-sidecar-darwin-x64.outputs.sha256 }}" };
    if (!chk || typeof chk.run !== "string" || !/\bshasum\s+-a\s+256\s+-c\b/.test(chk.run) ||
        JSON.stringify(Object.entries(chk.env ?? {}).sort()) !== JSON.stringify(Object.entries(CENV).sort()))
      out.push(SD + ": the step right after its downloads is not a shasum -a 256 -c with env exactly " + JSON.stringify(CENV));
    else if (chk.if !== undefined || chk["continue-on-error"] !== undefined || dls.some(([st]) => st.if !== undefined || st["continue-on-error"] !== undefined))
      out.push(SD + ": its downloads or digest check can be skipped or allowed to fail");
    for (const n of ["build-sidecar-darwin-arm64", "build-sidecar-darwin-x64"])
      if (!needsOf(SD).includes(n)) out.push(SD + ": does not list " + n + " in needs, so its outputs read as empty");
  }
  const pub = jobs["publish-sidecar"];
  if (!pub) out.push("no publish-sidecar job");
  else {
    for (const ref of Object.values(expectEnv)) {
      const n = ref.split(".")[1];
      if (!needsOf("publish-sidecar").includes(n)) out.push("publish-sidecar: does not list " + n + " in needs, so its outputs read as empty");
    }
    const steps = pub.steps ?? [];
    // #952 follow-up: exactly five downloads, one per leg, by exact name,
    // each into artifacts/<that name>, consecutive, and nothing else that
    // downloads. A glob (or a download with no name, which is every
    // artifact) would take in whatever any job in the run uploaded as
    // sidecar-*, and a planted one would fail the publish after brain had
    // been released by the same approval.
    const isDl = (st) => String(st.uses ?? "").toLowerCase().startsWith("actions/download-artifact@");
    const dls = steps.map((st, i) => [st, i]).filter(([st]) => isDl(st));
    const dl = dls.length ? dls[0][1] : -1;
    const last = dls.length ? dls[dls.length - 1][1] : -1;
    const LEGS = ["linux-x64", "linux-arm64", "darwin-arm64", "darwin-x64", "win32-x64"];
    if (dls.length !== 5 || last - dl !== 4)
      out.push("publish-sidecar: must download exactly five artifacts, in five consecutive steps (got " + dls.length + " downloads)");
    for (const [st] of dls) {
      const w = st.with ?? {};
      if (w.pattern !== undefined || typeof w.name !== "string" || !/^sidecar-/.test(w.name))
        out.push("publish-sidecar: a download takes " + JSON.stringify(w.pattern ?? w.name ?? "every artifact") + ", not one sidecar artifact by exact name");
      else if (w.path !== "artifacts/" + w.name)
        out.push("publish-sidecar: " + w.name + " is downloaded into " + JSON.stringify(w.path) + ", not artifacts/" + w.name);
      if (Object.keys(w).sort().join() !== "name,path")
        out.push("publish-sidecar: a download sets " + JSON.stringify(Object.keys(w)) + ", not exactly name and path");
      if (st.if !== undefined || st["continue-on-error"] !== undefined)
        out.push("publish-sidecar: the " + JSON.stringify(w.name) + " download has its own if: or continue-on-error");
    }
    const names = dls.map(([st]) => String(st.with?.name)).sort();
    if (JSON.stringify(names) !== JSON.stringify(LEGS.map((l) => "sidecar-" + l).sort()))
      out.push("publish-sidecar: downloads " + JSON.stringify(names) + ", not each of the five legs once");
    const v = steps[last + 1];
    if (dl < 0) out.push("publish-sidecar: no artifact download");
    else if (!v || typeof v.run !== "string" || !/\bsha256sum\s+--strict\s+-c\b/.test(v.run))
      out.push("publish-sidecar: the step right after the downloads is not a sha256sum --strict -c of the artifacts");
    else {
      if (v.if !== undefined) out.push("publish-sidecar: the artifact check has an if:, so it can be switched off on its own");
      if (v["continue-on-error"] !== undefined) out.push("publish-sidecar: continue-on-error on " + (v.name ?? v.uses) + ", so a failed check would not stop the publish");
      // By name, so two legs cannot be crossed over: the script binds each
      // SHA_<LEG> to that leg file, which the fixtures below exercise.
      for (const [leg, ref] of Object.entries(expectEnv)) {
        const k = "SHA_" + leg.toUpperCase().replace(/-/g, "_");
        if (v.env?.[k] !== "${{ " + ref + " }}")
          out.push("publish-sidecar: the artifact check must take " + k + " from ${{ " + ref + " }} (got " + JSON.stringify(v.env?.[k]) + ")");
      }
      // #952: on a publish_only call the same five arrive as the digests
      // input, and the script decides which source it reads from the input
      // itself. The fixtures below run both ways.
      for (const [k, want] of [["PUBLISH_ONLY", "${{ inputs.publish_only }}"], ["DIGESTS", "${{ inputs.digests }}"]])
        if (v.env?.[k] !== want)
          out.push("publish-sidecar: the artifact check must take " + k + " from " + want + " (got " + JSON.stringify(v.env?.[k]) + ")");
      if (Object.keys(v.env ?? {}).length !== 7)
        out.push("publish-sidecar: the artifact check env must be exactly the five SHA_ digests, PUBLISH_ONLY and DIGESTS (got " + JSON.stringify(Object.keys(v.env ?? {})) + ")");
    }
  }
  // #952: the digests output, which a publish_only call checks against, is
  // composed from the same five job outputs, each under the label of the leg
  // that job built, so the parse back by label cannot cross two legs over.
  // It is empty exactly when this call built nothing, which is how the
  // publish_only call learns there is nothing to publish.
  const DIGESTS_OUT = "${{ jobs.resolve.outputs.build == \x27true\x27 && format(\x27linux-x64={0} linux-arm64={1} darwin-arm64={2} darwin-x64={3} win32-x64={4}\x27, jobs.build-sidecar-linux-x64.outputs.sha256, jobs.build-sidecar-linux-arm64.outputs.sha256, jobs.sign-sidecar-darwin.outputs.sha256_darwin_arm64, jobs.sign-sidecar-darwin.outputs.sha256_darwin_x64, jobs.sign-sidecar-windows.outputs.sha256) || \x27\x27 }}";
  const wc = (doc.on ?? doc[true] ?? {}).workflow_call ?? {};
  if (wc.outputs?.digests?.value !== DIGESTS_OUT)
    out.push("the digests output must be exactly " + DIGESTS_OUT + " (got " + JSON.stringify(wc.outputs?.digests?.value) + ")");
  // The build half is skipped on a publish_only call by resolve, and only
  // there: each of the five jobs that build gates on its build output, which
  // resolve takes from the step that release-exec.test.sh runs verbatim.
  for (const j of ["build-sidecar-linux-x64", "build-sidecar-linux-arm64", "build-sidecar-darwin-arm64", "build-sidecar-darwin-x64", "build-sidecar-windows"])
    if (jobs[j] && (jobs[j].if !== "needs.resolve.outputs.build == \x27true\x27" || JSON.stringify(needsOf(j)) !== JSON.stringify(["resolve"])))
      out.push(j + ": must need resolve alone and run under exactly needs.resolve.outputs.build == \x27true\x27 (got if " + JSON.stringify(jobs[j].if) + ")");
  for (const k of ["build", "publish"])
    if (jobs.resolve?.outputs?.[k] !== "${{ steps.v.outputs." + k + " }}")
      out.push("resolve: output " + k + " must be ${{ steps.v.outputs." + k + " }} (got " + JSON.stringify(jobs.resolve?.outputs?.[k]) + ")");
  const rv = (jobs.resolve?.steps ?? []).find((st) => st.id === "v");
  if (JSON.stringify(Object.entries(rv?.env ?? {}).sort()) !== JSON.stringify([["PUBLISH", "${{ inputs.publish }}"], ["PUBLISH_ONLY", "${{ inputs.publish_only }}"]]))
    out.push("resolve: the v step env must be exactly PUBLISH and PUBLISH_ONLY from their inputs (got " + JSON.stringify(rv?.env) + ")");
  // #952 follow-up: on a publish_only call nothing runs ahead of the job
  // holding the release environment, so its approval comes due at the same
  // moment as publish-brain. resolve is skipped there (its if is pinned and
  // evaluated below), and every other job but publish-sidecar needs resolve,
  // directly or not, with no status function in its if, so it skips with it
  // without a runner. publish-sidecar is the one job with an environment.
  const RESOLVE_IF = "inputs.publish_only != true || inputs.publish == false";
  if (jobs.resolve?.if !== RESOLVE_IF)
    out.push("resolve: runs under " + JSON.stringify(jobs.resolve?.if) + ", not exactly " + RESOLVE_IF + ", so a publish_only call may run it ahead of the gated publish");
  const reachesResolve = (j, seen = new Set()) => needsOf(j).some((n) => n === "resolve" || (!seen.has(n) && (seen.add(n), reachesResolve(n, seen))));
  for (const [name, job] of Object.entries(jobs)) {
    if (name === "resolve" || name === "publish-sidecar") continue;
    if (!reachesResolve(name))
      out.push(name + ": does not need resolve, so on a publish_only call it runs ahead of the gated publish");
    if (/\b(?:always|failure|cancelled|success)\s*\(/.test(String(job.if ?? "")))
      out.push(name + ": has a status function in its if, so on a publish_only call it can run past the skipped resolve, ahead of the gated publish");
  }
  // The two signers name the signing environment (#1165), which has a
  // deployment rule and no reviewers, so no approval comes due there; they
  // need resolve, so on a publish_only call they skip with it and name
  // nothing. Exactly that name, on exactly those two.
  for (const [name, job] of Object.entries(jobs))
    if (job.environment !== undefined && name !== "publish-sidecar" &&
        !((name === "sign-sidecar-darwin" || name === "sign-sidecar-windows") && job.environment === "signing"))
      out.push(name + ": names an environment; publish-sidecar must be the one gated job, and the two signers name only signing");
  // publish-sidecar learns its version in its first step, from resolve or,
  // on a publish_only call, from the version input; nothing else in it reads
  // resolve outputs but its if.
  if (pub) {
    const st0 = (pub.steps ?? [])[0];
    const VENV = { PUBLISH_ONLY: "${{ inputs.publish_only }}", BUILT_VERSION: "${{ needs.resolve.outputs.version }}", GIVEN_VERSION: "${{ inputs.version }}" };
    if (!st0 || st0.id !== "version" || typeof st0.run !== "string" || st0.if !== undefined || st0["continue-on-error"] !== undefined ||
        JSON.stringify(Object.entries(st0.env ?? {}).sort()) !== JSON.stringify(Object.entries(VENV).sort()))
      out.push("publish-sidecar: the first step must be the version step (id version, no if, env exactly " + JSON.stringify(VENV) + ")");
    for (const [i, st] of (pub.steps ?? []).entries()) {
      if (i === 0) continue;
      if (/needs\s*(?:\.\s*resolve\b|\[\s*\\?[\x27\x22]resolve\\?[\x27\x22]\s*\])/.test(JSON.stringify(st)))
        out.push("publish-sidecar: step " + (st.name ?? st.id ?? i) + " reads resolve outputs, which a publish_only call does not have");
      if ("VERSION" in (st.env ?? {}) && st.env.VERSION !== "${{ steps.version.outputs.version }}")
        out.push("publish-sidecar: step " + (st.name ?? st.id ?? i) + " takes VERSION from " + JSON.stringify(st.env.VERSION) + ", not the version step");
    }
    if (pub.outputs?.released !== "true" || pub.outputs?.version !== "${{ steps.version.outputs.version }}")
      out.push("publish-sidecar: outputs released and version must be \"true\" and ${{ steps.version.outputs.version }} (got " + JSON.stringify(pub.outputs) + ")");
  }
  for (const [k, want] of [["released", "${{ jobs.publish-sidecar.outputs.released || jobs.resolve.outputs.should_release }}"], ["version", "${{ jobs.publish-sidecar.outputs.version || jobs.resolve.outputs.version }}"]])
    if (wc.outputs?.[k]?.value !== want)
      out.push("the " + k + " output must be exactly " + want + " (got " + JSON.stringify(wc.outputs?.[k]?.value) + ")");
  if (out.length) console.log(out.join("\n"));
  process.exit(0);
}
if (mode === "retention") {
  // #1165: the unsigned-* artifacts are what a re-run of a failed signer or
  // verifier downloads, and a failed job can be re-run up to 30 days after
  // the run started, so on a real run they are kept as long as the archive
  // publish-docker reads after the approvals (35 days, release-exec.yml).
  // A dry run keeps them a day: it is cheap to run again. Kept for 1 day
  // on every run, as before, a re-run after 24 hours found nothing to sign
  // and needed a full re-run, which rebuilds different bytes (#958).
  const out = [];
  const WANT = "${{ env.DRY_RUN == \x27true\x27 && 1 || 35 }}";
  let n = 0;
  for (const [name, job] of Object.entries(jobs))
    for (const st of job.steps ?? []) {
      if (!String(st.uses ?? "").toLowerCase().startsWith("actions/upload-artifact@")) continue;
      if (!String(st.with?.name ?? "").startsWith("unsigned-")) continue;
      n++;
      if (st.with?.["retention-days"] !== WANT)
        out.push(name + ": uploads " + st.with.name + " with retention-days " + JSON.stringify(st.with?.["retention-days"] ?? null) + ", not " + WANT);
    }
  if (doc.env?.DRY_RUN !== "${{ inputs.dry_run == true }}") out.push("the workflow env DRY_RUN, which the retention reads, is not ${{ inputs.dry_run == true }}");
  if (n === 0) out.push("no unsigned-* upload found");
  if (out.length) console.log(out.join("\n"));
  process.exit(0);
}
if (mode === "installer-digests") {
  // #779: the installer crosses build-windows -> sign-windows -> publish, and
  // (#870) build-macos -> sign-macos -> publish, each by a digest that is a
  // job output of the job that produced the bytes, checked in the step right
  // after the download.
  const out = [];
  const isUpload = (st) => String(st.uses ?? "").toLowerCase().startsWith("actions/upload-artifact@");
  const isDownload = (st) => String(st.uses ?? "").toLowerCase().startsWith("actions/download-artifact@");
  for (const name of ["build-windows", "sign-windows", "build-macos", "sign-macos"]) {
    const job = jobs[name];
    if (!job) { out.push("no " + name + " job"); continue; }
    // None of the three needs a matrix; with one, its legs would share one
    // outputs block and any leg could set the digest (#779 re-review).
    if (job.strategy?.matrix !== undefined)
      out.push(name + ": has a matrix, whose legs would share one outputs block");
    const dg = (job.steps ?? []).find((st) => st.id === "digest");
    if (dg && dg["continue-on-error"] !== undefined) out.push(name + ": the digest step has continue-on-error");
    if (job.outputs?.sha256 !== "${{ steps.digest.outputs.sha256 }}")
      out.push(name + ": output sha256 must be ${{ steps.digest.outputs.sha256 }} (got " + JSON.stringify(job.outputs?.sha256) + ")");
    const steps = job.steps ?? [];
    const at = steps.findIndex((st) => st.id === "digest");
    if (at < 0) out.push(name + ": no step with id digest");
    else if (!steps.slice(at + 1).length || !steps.slice(at + 1).every(isUpload))
      out.push(name + ": steps other than uploads run after the digest is taken");
  }
  // check <job> <env var> <expected needs reference>: the step after the
  // job download reads that digest, under no condition of its own.
  const check = (job, want) => {
    const steps = jobs[job]?.steps ?? [];
    const dl = steps.findIndex(isDownload);
    const v = steps[dl + 1];
    // shasum -a 256 on macOS, which has it and not always sha256sum (#870).
    if (dl < 0 || !v || typeof v.run !== "string" || !/\b(?:sha256sum|shasum\s+-a\s+256)\b[^\n]*\s-c\b/.test(v.run)) {
      out.push(job + ": the step right after its download is not a sha256sum -c");
      return;
    }
    if (v.if !== undefined || v["continue-on-error"] !== undefined || steps[dl]["continue-on-error"] !== undefined)
      out.push(job + ": its digest check can be skipped or allowed to fail");
    for (const [k, ref] of Object.entries(want)) {
      if (v.env?.[k] !== "${{ " + ref + " }}") out.push(job + ": the check must take " + k + " from ${{ " + ref + " }} (got " + JSON.stringify(v.env?.[k]) + ")");
      const n = ref.split(".")[1];
      if (!needsOf(job).includes(n)) out.push(job + ": does not list " + n + " in needs, so its outputs read as empty");
    }
  };
  check("sign-windows", { SHA256: "needs.build-windows.outputs.sha256" });
  check("sign-macos", { SHA256: "needs.build-macos.outputs.sha256" });
  // The SIGNED installers: their digests come from the signers, not the builds.
  check("publish", { SHA_WIN32_X64: "needs.sign-windows.outputs.sha256", SHA_DARWIN: "needs.sign-macos.outputs.sha256" });
  // #870: build-macos uploads only the unsigned app, under a name publish
  // never downloads; the DMG that ships is the one sign-macos uploads.
  for (const st of jobs["build-macos"]?.steps ?? [])
    if (isUpload(st) && String(st.with?.name ?? "") !== "unsigned-installer-darwin")
      out.push("build-macos: uploads " + JSON.stringify(st.with?.name) + ", not only unsigned-installer-darwin");
  const smUps = (jobs["sign-macos"]?.steps ?? []).filter(isUpload).map((st) => st.with?.name);
  if (JSON.stringify(smUps) !== JSON.stringify(["installer-darwin"]))
    out.push("sign-macos: uploads " + JSON.stringify(smUps) + ", not installer-darwin alone");
  // The Windows rename (15 Dec 2026): both releases ship Pillow-Setup.exe and
  // Jarvis-Setup.exe, the name the website and the dashboard link to, and the
  // copy is checked against the digest of what sign-windows signed.
  for (const name of ["Publish versioned release", "Update installer-latest"]) {
    const st = findStep("publish", (s) => s.name === name);
    const files = String(st?.with?.files ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
    for (const f of ["release/Pillow-Setup.exe", "release/Jarvis-Setup.exe"])
      if (!files.includes(f)) out.push("publish: " + name + " does not ship " + f);
  }
  const stage = findStep("publish", (s) => s.name === "Stage release assets");
  if (stage?.env?.SHA_WIN32_X64 !== "${{ needs.sign-windows.outputs.sha256 }}")
    out.push("publish: Stage release assets does not check the Jarvis-Setup.exe copy against ${{ needs.sign-windows.outputs.sha256 }}");
  if (out.length) console.log(out.join("\n"));
  process.exit(0);
}
if (mode === "image") {
  // #680, #868: the image is built once into an OCI archive by a job that
  // cannot write to a registry, smoke-tested from that archive, its push
  // rehearsed against a loopback registry by the very script publish-docker
  // runs, and pushed to GHCR by digest only by publish-docker, after the
  // approval chain. No comment in this JS may contain an apostrophe: the
  // whole program sits inside a single-quoted shell string.
  const out = [];
  const lc = (st) => String(st.uses ?? "").toLowerCase();
  const isBuild = (st) => /^docker\/(build-push-action|bake-action)@/.test(lc(st));
  const isLogin = (st) => lc(st).startsWith("docker/login-action@");
  const code = (st) => typeof st.run === "string" ? st.run.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n") : "";
  const stepsOf = (j) => jobs[j]?.steps ?? [];
  const permOf = (j) => jobs[j]?.permissions ?? doc.permissions;
  const same = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());
  const upstream = (j, target, seen = new Set()) => {
    if (j === target) return true;
    if (seen.has(j)) return false;
    seen.add(j);
    return needsOf(j).some((n) => upstream(n, target, seen));
  };
  const OCI_OUT = "type=oci,dest=${{ runner.temp }}/release-image.oci.tar";
  const ARCHIVE = "${{ runner.temp }}/release-image.oci.tar";
  const DIG = "${{ needs.build-image.outputs.digest }}";
  const ASUM = "${{ needs.build-image.outputs.archive_sha256 }}";
  const PUSH_ENV = (registry) => ({
    REGISTRY: registry,
    DIGEST: DIG,
    ARCHIVE_SHA256: ASUM,
    TAGS: "${{ needs.build-image.outputs.tags }}",
    VERSION: "${{ needs.validate-tag.outputs.version }}",
    PRERELEASE: "${{ needs.validate-tag.outputs.prerelease }}",
  });
  const REAL = "env.DRY_RUN != \x27true\x27";
  const PUSH_NAME = "Push the smoked archive by digest and tag it";
  const REHEARSE_NAME = "Rehearse the push by digest and the tagging";
  const pd = stepsOf("publish-docker");
  const si = stepsOf("smoke-image");
  const bi = stepsOf("build-image");
  const push = pd.find((st) => st.name === PUSH_NAME);
  const rehearse = si.find((st) => st.name === REHEARSE_NAME);
  // Who builds, who writes to a registry, who holds a registry scope.
  const buildCmd = /\bdocker\s+(?:image\s+)?build\b|\bbuildx\s+(?:build|bake)\b|\bdocker\s+(?:image\s+)?(?:commit|import)\b/;
  // Global flags may sit between a binary and its subcommand (docker
  // --config x push, skopeo --debug copy), so they are skipped (#868 review).
  const flags = "(?:\\s+-{1,2}[^\\s=]+(?:=\\S*|\\s+(?!-)\\S+)?)*";
  const registryWrite = new RegExp(
    "\\b(?:docker|podman|buildah)" + flags + "\\s+(?:(?:image|manifest)\\s+)?push\\b" +
    "|\\bimagetools" + flags + "\\s+create\\b" +
    "|\\b(?:skopeo|crane|regctl|oras)" + flags + "\\s+(?:copy|cp|push|tag|sync|delete|mutate|append|attach|image\\s+copy|index\\s+create|image\\s+mod|manifest\\s+(?:put|push|delete))\\b" +
    "|--push\\b|\\btype\\s*=\\s*registry\\b" +
    "|\\b(?:curl|wget)\\b[^\\n]*(?:-X\\s*|--method[=\\s])(?:PUT|POST|PATCH|DELETE)\\b[^\\n]*\\/v2\\/");
  for (const [name, job] of Object.entries(jobs)) {
    const steps = job.steps ?? [];
    if (name !== "build-image" && (steps.some(isBuild) || steps.some((st) => buildCmd.test(code(st)))))
      out.push(name + ": builds an image; only build-image may, so the image that ships is built once");
    // The only two run: steps that may write to a registry are the push
    // script and its rehearsal, which are pinned to each other below.
    for (const st of steps)
      if (registryWrite.test(code(st)) && st !== push && st !== rehearse)
        out.push(name + ": writes to a registry from a run: step other than the push script; only publish-docker pushes, and smoke-image rehearses that push on loopback");
    if (name !== "publish-docker" && steps.some(isLogin))
      out.push(name + ": logs in to a registry; since #868 only publish-docker, after the approval chain, holds a registry credential");
    const p = permOf(name);
    if ((p === "write-all" || p?.packages === "write") && name !== "publish-docker")
      out.push(name + ": holds packages: write; only publish-docker may, after the approval chain (#868)");
    if (steps.some((st) => isBuild(st) && (String(st.with?.push ?? "false") !== "false" || /(?:^|[,\s])(?:push\s*=\s*(?:true|1|t)\b|type\s*=\s*(?:image|registry)\b)/i.test(String(st.with?.outputs ?? "")))))
      out.push(name + ": a build step pushes or exports to a registry; the release image leaves its build only as the archive");
  }
  // Every action the three image jobs use, allowlisted (#868 review): a
  // push action has no run: text for the rule above to see.
  const USES = {
    "build-image": ["actions/checkout@", "docker/setup-qemu-action@", "docker/setup-buildx-action@", "docker/metadata-action@", "docker/build-push-action@", "actions/upload-artifact@"],
    "smoke-image": ["actions/checkout@", "actions/download-artifact@"],
    "publish-docker": ["actions/download-artifact@", "docker/login-action@"],
  };
  for (const [j, ok] of Object.entries(USES))
    for (const st of stepsOf(j))
      if (st.uses !== undefined && !ok.some((a) => lc(st).startsWith(a)))
        out.push(j + ": uses " + st.uses + ", which is not one of the actions this job may use");
  // build-image: one cold, attested build into the archive, and nothing else.
  const b = bi.find((st) => st.id === "build");
  if (!jobs["build-image"]) out.push("no build-image job");
  else {
    if (!same(permOf("build-image"), { contents: "read" })) out.push("build-image: permissions must be exactly contents: read, no registry scope (#868) (got " + JSON.stringify(permOf("build-image")) + ")");
    if (bi.filter(isBuild).length !== 1) out.push("build-image: has " + bi.filter(isBuild).length + " build steps, not exactly one (#868 retired the dry-run twin)");
    if (!b || !isBuild(b)) out.push("build-image: needs a build step with id build");
    else {
      if (b.if !== undefined) out.push("build-image: the build runs under " + JSON.stringify(b.if) + "; it must run on every run, dry or real, so a rehearsal builds what ships");
      if (b["continue-on-error"] !== undefined) out.push("build-image: a build step has continue-on-error");
      if (b.with?.outputs !== OCI_OUT) out.push("build-image: the build must output exactly " + OCI_OUT + " (got " + JSON.stringify(b.with?.outputs) + ")");
      for (const k of ["push", "load", "tags", "cache-from", "cache-to"])
        if (b.with?.[k] !== undefined) out.push("build-image: the build sets " + k + ", which a cold build into the archive must not");
      if (b.with?.provenance !== "mode=max") out.push("build-image: provenance must be mode=max (got " + JSON.stringify(b.with?.provenance) + ")");
      if (b.with?.sbom !== "generator=${{ env.SBOM_GENERATOR }}") out.push("build-image: sbom must be generator=${{ env.SBOM_GENERATOR }} (got " + JSON.stringify(b.with?.sbom) + ")");
      // Nothing that hands the build a credential or more authority (#680
      // review). Without context: ., build-push-action builds the git
      // context and passes its github-token as a build secret any RUN step
      // can mount.
      if (b.with?.context !== ".") out.push("build-image: build builds context " + JSON.stringify(b.with?.context) + ", not the checkout (.)");
      for (const k of ["secrets", "secret-files", "secret-envs", "ssh", "github-token", "build-contexts", "allow", "network"])
        if (b.with?.[k] !== undefined) out.push("build-image: build sets " + k + ", which hands the build a credential or more authority");
    }
    const o = jobs["build-image"].outputs ?? {};
    if (o.digest !== "${{ steps.build.outputs.digest }}") out.push("build-image: output digest must be ${{ steps.build.outputs.digest }} (got " + JSON.stringify(o.digest) + ")");
    if (o.archive_sha256 !== "${{ steps.archive.outputs.sha256 }}") out.push("build-image: output archive_sha256 must be ${{ steps.archive.outputs.sha256 }} (got " + JSON.stringify(o.archive_sha256) + ")");
    // The archive digest is taken after the build, and only the upload follows.
    const at = bi.findIndex((st) => st.id === "archive");
    const up = bi[at + 1];
    if (at < 0 || at < bi.indexOf(b) || bi.length !== at + 2 || !up || !lc(up).startsWith("actions/upload-artifact@"))
      out.push("build-image: the archive digest is not taken after the build with only the upload after it");
    else {
      if (bi[at].if !== undefined || up.if !== undefined) out.push("build-image: the archive digest or upload runs under a condition; both run on every run");
      // Kept until publish-docker can read it after the approvals: GitHub
      // cancels a run after 35 days, waiting included.
      if (up.with?.name !== "release-image-oci" || up.with?.path !== ARCHIVE || up.with?.["if-no-files-found"] !== "error" ||
          up.with?.["retention-days"] !== "${{ env.DRY_RUN == \x27true\x27 && 1 || 35 }}")
        out.push("build-image: the archive upload must be release-image-oci from " + ARCHIVE + ", if-no-files-found: error, retention-days ${{ env.DRY_RUN == \x27true\x27 && 1 || 35 }} (got " + JSON.stringify(up.with) + ")");
    }
    // Never runs what it built.
    const runsImage = /\bdocker\s+(?:container\s+)?(?:run|create|start|exec|load)\b|docker-smoke\.sh/;
    if (bi.some((st) => runsImage.test(code(st))) || bi.some((st) => isBuild(st) && String(st.with?.load ?? "false") !== "false"))
      out.push("build-image: runs or loads an image");
  }
  // smoke-image: no registry scope, the archive checked by content and run,
  // and the push rehearsed on loopback by the publish script itself.
  if (!jobs["smoke-image"]) out.push("no smoke-image job");
  else {
    if (!same(permOf("smoke-image"), { contents: "read" })) out.push("smoke-image: permissions must be exactly contents: read, in the job that runs the image (got " + JSON.stringify(permOf("smoke-image")) + ")");
    for (const n of ["build-image", "validate-tag"])
      if (!needsOf("smoke-image").includes(n)) out.push("smoke-image: does not list " + n + " in needs, so its outputs read as empty");
    if (si.some((st) => /\bdocker\s+(?:image\s+)?pull\b/.test(code(st)))) out.push("smoke-image: pulls an image by name; it runs the archive build-image made");
    const load = si.findIndex((st) => /\bdocker\s+load\b/.test(code(st)));
    const ls = si[load];
    if (load < 0) out.push("smoke-image: never loads the archive");
    else {
      if (ls.if !== undefined || ls["continue-on-error"] !== undefined) out.push("smoke-image: the archive load runs under " + JSON.stringify(ls.if) + " or may fail; it must run on every run");
      if (ls.env?.DIGEST !== DIG || ls.env?.ARCHIVE_SHA256 !== ASUM)
        out.push("smoke-image: the archive load does not take DIGEST and ARCHIVE_SHA256 from build-image outputs");
      const dl = si[load - 1];
      if (!dl || !lc(dl).startsWith("actions/download-artifact@") || dl.with?.name !== "release-image-oci" || dl.if !== undefined || dl["continue-on-error"] !== undefined)
        out.push("smoke-image: the archive load is not right after an unconditional release-image-oci download");
      if (!/sha256sum -c -[\s\S]*tar -xf[\s\S]*sha256sum -c -[\s\S]*sha256sum -c -[\s\S]*docker load/.test(code(ls)))
        out.push("smoke-image: the archive load does not check the archive, then the index, then the amd64 manifest, before docker load");
    }
    const sm = si.findIndex((st) => /docker-smoke\.sh\s+"\$GATE_IMAGE_TAG"/.test(code(st)));
    if (sm < 0) out.push("smoke-image: never runs docker-smoke.sh on $GATE_IMAGE_TAG");
    else {
      if (si[sm].if !== undefined || si[sm]["continue-on-error"] !== undefined) out.push("smoke-image: the smoke test can be skipped or allowed to fail");
      if (sm < load) out.push("smoke-image: smokes before the image is loaded");
    }
    if (!rehearse || typeof rehearse.run !== "string") out.push("smoke-image: no step named " + JSON.stringify(REHEARSE_NAME) + " rehearsing the push");
    else {
      if (rehearse.if !== undefined || rehearse["continue-on-error"] !== undefined) out.push("smoke-image: the push rehearsal can be skipped or allowed to fail; it runs on every run, dry or real");
      if (!same(rehearse.env, PUSH_ENV("127.0.0.1:5000")))
        out.push("smoke-image: the push rehearsal env must be exactly, pushing to a loopback registry, " + JSON.stringify(PUSH_ENV("127.0.0.1:5000")) + " (got " + JSON.stringify(rehearse.env) + ")");
      if (si.indexOf(rehearse) < load) out.push("smoke-image: rehearses the push before the archive is checked and loaded");
    }
    // The throwaway registry: pinned by digest, on loopback only.
    const reg = si.find((st) => /\bdocker\s+run\b[^\n]*\$REHEARSAL_REGISTRY_IMAGE/.test(code(st)));
    if (!reg) out.push("smoke-image: the throwaway registry is not started from $REHEARSAL_REGISTRY_IMAGE");
    else if (!/\bdocker\s+run\s+-d\s+--name\s+"\$REHEARSAL_CONTAINER"\s+-p\s+127\.0\.0\.1:5000:5000\s+"\$REHEARSAL_REGISTRY_IMAGE"\s*$/m.test(code(reg)))
      out.push("smoke-image: the throwaway registry is not bound to 127.0.0.1:5000 alone");
    if (!/^registry:[0-9][0-9.]*@sha256:[0-9a-f]{64}$/.test(String(doc.env?.REHEARSAL_REGISTRY_IMAGE ?? "")))
      out.push("REHEARSAL_REGISTRY_IMAGE is not pinned by tag and digest (got " + JSON.stringify(doc.env?.REHEARSAL_REGISTRY_IMAGE) + ")");
  }
  // publish-docker: after the approval chain, the archive checked, pushed by
  // digest and tagged, by the script smoke-image rehearsed.
  if (!jobs["publish-docker"]) out.push("no publish-docker job");
  else {
    const p = permOf("publish-docker");
    if (JSON.stringify(p) !== JSON.stringify({ packages: "write" })) out.push("publish-docker: permissions must be exactly packages: write (got " + JSON.stringify(p) + ")");
    for (const n of ["build-image", "smoke-image", "publish-brain", "validate-tag"])
      if (!needsOf("publish-docker").includes(n)) out.push("publish-docker: does not list " + n + " in needs");
    if (!push || typeof push.run !== "string") out.push("publish-docker: no step named " + JSON.stringify(PUSH_NAME));
    else {
      if (push.if !== REAL || push["continue-on-error"] !== undefined)
        out.push("publish-docker: the push step must run under exactly " + REAL + " and may not fail (got if " + JSON.stringify(push.if) + ")");
      if (!same(push.env, PUSH_ENV("ghcr.io"))) out.push("publish-docker: the push step env must be exactly " + JSON.stringify(PUSH_ENV("ghcr.io")) + " (got " + JSON.stringify(push.env) + ")");
      // Exactly these steps, in this order (#868 review): the archive is
      // downloaded and checked before the credential exists, and nothing but
      // the push script runs while it does.
      const SHAPE = [
        ["download", (st) => lc(st).startsWith("actions/download-artifact@") && st.with?.name === "release-image-oci" && st.if === REAL],
        ["Verify the archive", (st) => st.name === "Verify the archive" && st.if === REAL && st.env?.ARCHIVE_SHA256 === ASUM && /sha256sum -c -/.test(code(st))],
        ["login", (st) => lc(st).startsWith("docker/login-action@") && st.if === REAL],
        [PUSH_NAME, (st) => st === push],
        ["Dry-run summary", (st) => st.name === "Dry-run summary" && st.if === "env.DRY_RUN == \x27true\x27" && !registryWrite.test(code(st))],
      ];
      if (pd.length !== SHAPE.length || SHAPE.some(([, test], i) => !pd[i] || !test(pd[i])))
        out.push("publish-docker: steps must be exactly " + SHAPE.map(([n]) => n).join(", ") + ", in that order, the first four under " + REAL + " (got " + JSON.stringify(pd.map((st) => st.name ?? st.uses)) + ")");
      if (rehearse && typeof rehearse.run === "string" && rehearse.run !== push.run)
        out.push("publish-docker: the rehearsal and the publish run different scripts, so the rehearsal no longer proves the push");
      // The script itself: the archive checked, then pushed by its index
      // digest with digests preserved, then that digest read back and tagged.
      const c = code(push);
      const at = (re) => { const m = re.exec(c); return m ? m.index : -1; };
      const chk = at(/echo "\$\{ARCHIVE_SHA256\}  \$\{archive\}" \| sha256sum -c -/);
      const cp = at(/\bskopeo copy --all --preserve-digests --retry-times 3 "oci-archive:\$\{archive\}" "docker:\/\/\$\{image\}@\$\{DIGEST\}"/);
      const plan = at(/\bimagetools create --dry-run "\$\{args\[@\]\}" "\$\{image\}@\$\{DIGEST\}"/);
      const cr = at(/\bimagetools create "\$\{args\[@\]\}" "\$\{image\}@\$\{DIGEST\}"/);
      if (!/^\s*archive="\$\{RUNNER_TEMP\}\/release-image\/release-image\.oci\.tar"$/m.test(c)) out.push("publish-docker: the push script does not read the archive from ${RUNNER_TEMP}/release-image");
      if (!/^\s*image="\$\{REGISTRY\}\/\$\{GITHUB_REPOSITORY,,\}"$/m.test(c) || !/^\s*owned="ghcr\.io\/\$\{GITHUB_REPOSITORY,,\}"$/m.test(c))
        out.push("publish-docker: the push script does not derive image from REGISTRY and check tags against ghcr.io/<repo>");
      if (chk < 0) out.push("publish-docker: the push script does not check the archive before skopeo");
      if (cp < 0) out.push("publish-docker: skopeo copy must be exactly skopeo copy --all --preserve-digests --retry-times 3 oci-archive:${archive} docker://${image}@${DIGEST}");
      if (cr < 0) out.push("publish-docker: imagetools create does not take its source as ${image}@${DIGEST}");
      if (plan < 0) out.push("publish-docker: no imagetools create --dry-run of ${image}@${DIGEST} before the tags move");
      if (chk >= 0 && cp >= 0 && plan >= 0 && cr >= 0 && !(chk < cp && cp < plan && plan < cr))
        out.push("publish-docker: the push script does not run archive check, push, read-back, tag in that order");
      // Exactly those three registry calls, and no other write of any kind.
      const rest = c.replace(/\bskopeo copy --all --preserve-digests --retry-times 3 "oci-archive:\$\{archive\}" "docker:\/\/\$\{image\}@\$\{DIGEST\}"/, "")
        .replace(/\bimagetools create --dry-run "\$\{args\[@\]\}" "\$\{image\}@\$\{DIGEST\}"/, "")
        .replace(/\bimagetools create "\$\{args\[@\]\}" "\$\{image\}@\$\{DIGEST\}"/, "");
      if (registryWrite.test(rest) || /\bskopeo\s+(?!--version\b)\S/.test(rest))
        out.push("publish-docker: the push script writes to the registry other than by its one skopeo copy and one imagetools create");
    }
    if (pd.some((st) => lc(st).startsWith("actions/checkout@") || lc(st).startsWith("docker/setup-")))
      out.push("publish-docker: checks out or sets up a builder, and it builds nothing");
  }
  // The gates in front of every publisher. Each job is required to exist,
  // so a rename cannot quietly drop it from the list.
  for (const j of ["sidecar-build", "publish-sidecar", "pack-brain", "publish-brain", "publish-docker", "github-release"])
    if (!jobs[j]) out.push("no " + j + " job");
    else if (!upstream(j, "smoke-image")) out.push(j + ": does not run after smoke-image, so it can publish an image nobody ran");
  if (jobs["publish-docker"] && !upstream("publish-docker", "publish-brain")) out.push("publish-docker: does not run after publish-brain, the approval gate");
  if (jobs["publish-docker"] && !upstream("publish-docker", "publish-sidecar")) out.push("publish-docker: does not run after publish-sidecar, so an image can ship with its sidecar not on npm");
  if (jobs["github-release"] && !upstream("github-release", "publish-docker")) out.push("github-release: does not run after publish-docker");
  // #952: one approval for both npm publishes. Approving the release
  // environment releases every job waiting on it at that moment, so the two
  // publishers must come due at the same moment: they wait for exactly the
  // same jobs, all the way up. Neither brain job may wait for publish-sidecar,
  // which is how the two approvals used to be serialised (pack-brain and
  // publish-brain needed the whole sidecar call). And publish-brain waits for
  // sidecar-build, so a failed sidecar build cannot leave brain published
  // alone, with publish-docker and github-release skipped behind it.
  const closure = (j) => {
    const seen = new Set();
    const walk = (k) => { for (const n of needsOf(k)) if (!seen.has(n)) { seen.add(n); walk(n); } };
    walk(j);
    return seen;
  };
  if (jobs["publish-sidecar"] && jobs["publish-brain"]) {
    for (const j of ["pack-brain", "publish-brain"])
      if (jobs[j] && upstream(j, "publish-sidecar"))
        out.push(j + ": runs after publish-sidecar, so the brain approval cannot be requested until the sidecar one is given (#952)");
    if (!upstream("publish-brain", "sidecar-build"))
      out.push("publish-brain: does not run after sidecar-build, so brain can reach npm while the sidecar build failed (#952)");
    const a = closure("publish-sidecar"), b = closure("publish-brain");
    const onlyA = [...a].filter((n) => !b.has(n)).sort(), onlyB = [...b].filter((n) => !a.has(n)).sort();
    if (onlyA.length || onlyB.length)
      out.push("publish-sidecar and publish-brain wait for different jobs (only publish-sidecar: " + JSON.stringify(onlyA) + ", only publish-brain: " + JSON.stringify(onlyB) + "), so their approvals do not come due together (#952)");
  }
  // The two calls: the first builds and must not publish, the second must
  // build nothing and take its digests from the first, by that call output
  // and nothing else (a job output no step can write).
  const SIDECAR_CALL = "./.github/workflows/sidecar-release.yml";
  const sb = jobs["sidecar-build"], ps = jobs["publish-sidecar"];
  if (sb && (sb.uses !== SIDECAR_CALL || sb.with?.publish !== false || "publish_only" in (sb.with ?? {}) || "digests" in (sb.with ?? {}) || "version" in (sb.with ?? {})))
    out.push("sidecar-build: must call " + SIDECAR_CALL + " with publish: false and none of publish_only, digests and version (got uses " + JSON.stringify(sb.uses) + ", with " + JSON.stringify(sb.with) + ")");
  if (ps && (ps.uses !== SIDECAR_CALL || ps.with?.publish_only !== true || ps.with?.digests !== "${{ needs.sidecar-build.outputs.digests }}" ||
      ps.with?.version !== "${{ needs.sidecar-build.outputs.version }}" || "publish" in (ps.with ?? {})))
    out.push("publish-sidecar: must call " + SIDECAR_CALL + " with publish_only: true, digests: ${{ needs.sidecar-build.outputs.digests }} and version: ${{ needs.sidecar-build.outputs.version }} (got uses " + JSON.stringify(ps.uses) + ", with " + JSON.stringify(ps.with) + ")");
  // The build call inherits secrets, and the publish call passes none (v0.18.0).
  // A called job gets the secrets of its environment only when the caller
  // inherits, so without it sign-sidecar-darwin read all five Apple secrets
  // empty in run 51317397301 and the release failed. The publish call runs
  // publish-sidecar with id-token and signs nothing: inherit there would make
  // NPM_TOKEN referenceable beside the npm token (#682), and so would any list.
  if (sb && sb.secrets !== "inherit")
    out.push("sidecar-build: must pass secrets: inherit, or sign-sidecar-darwin reads the signing environment secrets empty (got " + JSON.stringify(sb.secrets ?? null) + ")");
  if (ps && "secrets" in ps)
    out.push("publish-sidecar: must pass no secrets (got " + JSON.stringify(ps.secrets) + ")");
  // The needs context holds direct dependencies only: a job reading the
  // outputs of either call must list it, or it reads empty strings.
  for (const [name, job] of Object.entries(jobs))
    for (const c of ["sidecar-build", "publish-sidecar"])
      if (new RegExp("needs\\s*(?:\\.\\s*" + c + "|\\[\\s*\\\\?[\\x27\\x22]" + c + "\\\\?[\\x27\\x22]\\s*\\])\\s*\\.\\s*outputs\\b").test(JSON.stringify(job)) && !needsOf(name).includes(c))
        out.push(name + ": reads needs." + c + ".outputs but does not list " + c + " in needs");
  for (const j of ["build-image", "smoke-image", "publish-docker"])
    if (/\b(always|failure|cancelled)\s*\(|\bsuccess\s*\(\s*\)\s*\|\|/.test(String(jobs[j]?.if ?? "")) && jobs[j]?.if !== GATES[j]) out.push(j + ": can run after a failed gate (if: " + jobs[j].if + ")");
  if (out.length) console.log(out.join("\n"));
  process.exit(0);
}
if (mode === "postsign") {
  // #817: the Authenticode check runs in a job that cannot mint a token, on
  // exactly the bytes that ship, and publishing waits for it. The signer
  // defers to it, so nothing in the signer needs osslsigncode.
  const out = [];
  const file = require("node:path").basename(process.env.WORKFLOW);
  const T = file === "sidecar-release.yml"
    ? { sign: "sign-sidecar-windows", verify: "verify-sidecar-windows", publish: "publish-sidecar", artifact: "sidecar-win32-x64" }
    : file === "installer-release.yml"
      ? { sign: "sign-windows", verify: "verify-windows", publish: "publish", artifact: "installer-win32-x64" }
      : null;
  if (!T) { console.log("no post-sign verification is known for " + file); process.exit(0); }
  const stepsOf = (j) => jobs[j]?.steps ?? [];
  const calls = (j) => stepsOf(j).filter((st) => typeof st.run === "string" && /\bsign-windows\.sh\b/.test(st.run));
  const SIGNED = "needs." + T.sign + ".outputs.signed == \x27true\x27";
  // The signer: every call defers, under the readiness condition, and the
  // signer reports whether it signed.
  if (!jobs[T.sign]) out.push("no " + T.sign + " job");
  else {
    const c = calls(T.sign);
    if (!c.length) out.push(T.sign + ": never calls sign-windows.sh");
    for (const st of c) {
      if (!/\bsign-windows\.sh\s+--defer-verify\s/.test(st.run))
        out.push(T.sign + ": calls sign-windows.sh without --defer-verify, so it would verify, and need osslsigncode, in the job holding id-token");
      if (st.if !== "steps.winsign.outputs.ready == \x27true\x27")
        out.push(T.sign + ": signs under " + JSON.stringify(st.if) + ", not the readiness its signed output reports");
    }
    if (jobs[T.sign].outputs?.signed !== "${{ steps.winsign.outputs.ready }}")
      out.push(T.sign + ": output signed must be ${{ steps.winsign.outputs.ready }} (got " + JSON.stringify(jobs[T.sign].outputs?.signed) + "), or the check can be told there is nothing to verify");
    // #869: readiness fails a real run unless the escape hatch is set. Its
    // script is executed verbatim below; this pins what it is given and that
    // nothing can switch it off: no condition, no continue-on-error, the two
    // repository variables and nothing else, before any signing step.
    const steps = stepsOf(T.sign);
    const ri = steps.findIndex((st) => st.id === "winsign");
    const r = steps[ri];
    const READY_ENV = { GCP_KMS_KEYRING: "${{ vars.GCP_KMS_KEYRING }}", ALLOW_UNSIGNED_WINDOWS: "${{ vars.ALLOW_UNSIGNED_WINDOWS }}" };
    if (!r || typeof r.run !== "string") out.push(T.sign + ": no readiness run step with id winsign");
    else {
      if (r.if !== undefined) out.push(T.sign + ": the readiness step runs under " + JSON.stringify(r.if) + ", so it can be skipped and signing with it");
      if (r["continue-on-error"] !== undefined) out.push(T.sign + ": the readiness step has continue-on-error, so a real run missing its signing config would continue unsigned");
      if (r.shell !== undefined && r.shell !== "bash") out.push(T.sign + ": the readiness step runs under shell " + JSON.stringify(r.shell) + ", not bash");
      if (JSON.stringify(Object.entries(r.env ?? {}).sort()) !== JSON.stringify(Object.entries(READY_ENV).sort()))
        out.push(T.sign + ": the readiness step env must be exactly " + JSON.stringify(READY_ENV) + " (got " + JSON.stringify(r.env) + ")");
      const firstGated = steps.findIndex((st) => /steps\.winsign\.outputs\.ready/.test(String(st.if ?? "")));
      if (firstGated >= 0 && firstGated < ri) out.push(T.sign + ": a step gated on readiness runs before the readiness step");
      // What the step reads besides its own env: DRY_RUN, from the workflow.
      // A job env or an earlier GITHUB_ENV write could tell it a real run is
      // a rehearsal while the publish still reads the workflow value (#869
      // review).
      for (const k of ["DRY_RUN", "ALLOW_UNSIGNED_WINDOWS", "GCP_KMS_KEYRING"])
        if (jobs[T.sign].env && k in jobs[T.sign].env) out.push(T.sign + ": the job env sets " + k + ", which the readiness step reads");
      for (const st of steps.slice(0, ri))
        if (/GITHUB_ENV/.test(String(st.run ?? "") + JSON.stringify(st.with ?? {})))
          out.push(T.sign + ": a step before readiness writes GITHUB_ENV, which can change what the readiness step reads");
    }
  }
  const v = jobs[T.verify];
  if (!v) out.push("no " + T.verify + " job");
  else {
    const perm = v.permissions ?? doc.permissions;
    if (perm === "write-all" || (perm && typeof perm === "object" && Object.values(perm).some((x) => x === "write")))
      out.push(T.verify + ": holds a write scope or id-token (" + JSON.stringify(perm) + "); it installs a package and needs neither");
    if (!needsOf(T.verify).includes(T.sign)) out.push(T.verify + ": does not list " + T.sign + " in needs, so its outputs read as empty");
    const steps = stepsOf(T.verify);
    const dl = steps.findIndex((st) => String(st.uses ?? "").toLowerCase().startsWith("actions/download-artifact@"));
    const chk = steps[dl + 1];
    if (dl < 0 || steps[dl].with?.name !== T.artifact) out.push(T.verify + ": does not download " + T.artifact + ", the artifact that ships");
    else if (!chk || typeof chk.run !== "string" || !/\bsha256sum\b[^\n]*\s-c\b/.test(chk.run) || chk.env?.SHA256 !== "${{ needs." + T.sign + ".outputs.sha256 }}")
      out.push(T.verify + ": the step after the download is not a sha256sum -c against ${{ needs." + T.sign + ".outputs.sha256 }}, the digest of what ships");
    else if (steps[dl].if !== undefined || chk.if !== undefined || steps[dl]["continue-on-error"] !== undefined || chk["continue-on-error"] !== undefined)
      out.push(T.verify + ": its download or digest check can be skipped or allowed to fail");
    const at = steps.findIndex((st) => typeof st.run === "string" && /\bsign-windows\.sh\s+--verify-only\s/.test(st.run));
    const ver = steps[at];
    if (at < 0) out.push(T.verify + ": never runs sign-windows.sh --verify-only");
    else {
      if (at < dl + 2) out.push(T.verify + ": verifies before the digest check");
      if (ver.if !== SIGNED) out.push(T.verify + ": verifies under " + JSON.stringify(ver.if) + ", not exactly " + SIGNED);
      if (ver["continue-on-error"] !== undefined) out.push(T.verify + ": the signature check is allowed to fail");
      if (String(ver.env?.SIGN_REQUIRE_TRUSTED_CHAIN) !== "1") out.push(T.verify + ": SIGN_REQUIRE_TRUSTED_CHAIN is " + JSON.stringify(ver.env?.SIGN_REQUIRE_TRUSTED_CHAIN) + ", not \"1\"");
      if (ver.env?.SIGNING_PUBLISHER_CN !== "${{ vars.SIGNING_PUBLISHER_CN }}") out.push(T.verify + ": the publisher is not taken from vars.SIGNING_PUBLISHER_CN");
      // #871: the signer is pinned to the leaf of the committed chain, which
      // the script reads from the checkout by default. Pointed at any other
      // file, the pin is whatever that file says, so nothing may point it.
      for (const [lvl, e] of [["workflow", doc.env], ["job", v.env], ["step", ver.env]])
        if (e && typeof e === "object" && "CODESIGN_CERT_FILE" in e) out.push(T.verify + ": the " + lvl + " env sets CODESIGN_CERT_FILE, so the signer is pinned to a certificate other than the committed leaf");
      if (/CODESIGN_CERT_FILE/.test(ver.run)) out.push(T.verify + ": the signature check sets CODESIGN_CERT_FILE in its script, so the signer is pinned to a certificate other than the committed leaf");
      // Nor change the PATH that finds openssl and osslsigncode, which the
      // pin trusts (#871 review): no GITHUB_ENV or GITHUB_PATH write, no
      // container, and before the check only checkout and download-artifact
      // among actions, since an action can export either without saying so.
      for (const st of steps.slice(0, at)) {
        if (/GITHUB_(?:ENV|PATH)/.test(String(st.run ?? "") + JSON.stringify(st.with ?? {}))) out.push(T.verify + ": a step before the signature check writes GITHUB_ENV or GITHUB_PATH, which can change the certificate it pins or the tools it trusts");
        const u = String(st.uses ?? "").toLowerCase();
        if (u && !u.startsWith("actions/checkout@") && !u.startsWith("actions/download-artifact@")) out.push(T.verify + ": runs " + st.uses + " before the signature check (only checkout and download-artifact), which can change its env or PATH");
      }
      if (v.container !== undefined) out.push(T.verify + ": runs in a container, whose env and tools the signature check would trust");
      const inst = steps.findIndex((st) => typeof st.run === "string" && /\bapt-get\s+install\b[^\n]*\bosslsigncode\b/.test(st.run));
      if (inst < 0 || inst > at || steps[inst].if !== SIGNED) out.push(T.verify + ": does not install osslsigncode, under the same condition, before the check");
    }
  }
  // #869 review: the token-less verify job refuses an unsigned answer from
  // the signer on a real run without the escape hatch, unconditionally.
  if (v) {
    const ref = (v.steps ?? []).find((st) => st.name === "Refuse an unsigned binary on a real run");
    const REF_ENV = { SIGNED: "${{ needs." + T.sign + ".outputs.signed }}", ALLOW_UNSIGNED_WINDOWS: "${{ vars.ALLOW_UNSIGNED_WINDOWS }}" };
    if (!ref || typeof ref.run !== "string") out.push(T.verify + ": no step refusing an unsigned binary on a real run");
    else {
      if (ref.if !== undefined || ref["continue-on-error"] !== undefined) out.push(T.verify + ": the unsigned-binary refusal can be skipped or allowed to fail");
      if (JSON.stringify(Object.entries(ref.env ?? {}).sort()) !== JSON.stringify(Object.entries(REF_ENV).sort()))
        out.push(T.verify + ": the unsigned-binary refusal env must be exactly " + JSON.stringify(REF_ENV) + " (got " + JSON.stringify(ref.env) + ")");
    }
    if (v.env && "DRY_RUN" in v.env) out.push(T.verify + ": the job env sets DRY_RUN, which the unsigned-binary refusal reads");
  }
  if (!needsOf(T.publish).includes(T.verify)) out.push(T.publish + ": does not wait for " + T.verify + ", so it can publish a signature nobody checked");
  // Job-level bypasses (#817 review): a failed check must fail the job, and
  // the publisher must not run past a failed or skipped dependency.
  for (const j of [T.sign, T.verify, T.publish])
    if (jobs[j]?.["continue-on-error"] !== undefined) out.push(j + ": continue-on-error on the job, so a failure there does not stop the publish");
  // The sidecar verify job gates on build (#952): false on a publish_only
  // call, equal to should_release on every other.
  const SHOULD = T.verify === "verify-sidecar-windows" ? "needs.resolve.outputs.build == \x27true\x27" : "needs.resolve.outputs.should_release == \x27true\x27";
  if (jobs[T.sign] && T.sign === "sign-sidecar-windows" && jobs[T.sign].if !== SHOULD) out.push(T.sign + ": runs under " + JSON.stringify(jobs[T.sign].if) + ", not exactly " + SHOULD);
  if (v && v.if !== SHOULD) out.push(T.verify + ": runs under " + JSON.stringify(v.if) + ", not exactly " + SHOULD);
  // publish-sidecar is the one publisher allowed a status function, and only
  // this one expression (#952). On a publish_only call its build jobs are
  // skipped by design, so success() is false there and it has to run past
  // skipped dependencies; the inputs.publish_only term confines that to such
  // a call, and !cancelled() && !failure() still stop it after a failed or
  // cancelled one. Every other call keeps plain success(). Pinned byte for
  // byte: any edit to it, including the ones a regex would miss, is reported.
  const PUBLISH_IF = "(needs.resolve.outputs.publish == \x27true\x27 && success()) || (inputs.publish_only == true && inputs.publish == true && inputs.digests != \x27\x27 && !cancelled() && !failure())";
  if (T.publish === "publish-sidecar") {
    if (jobs[T.publish]?.if !== PUBLISH_IF)
      out.push(T.publish + ": runs under " + JSON.stringify(jobs[T.publish]?.if) + ", not exactly " + PUBLISH_IF);
  } else if (/\b(?:always|failure|cancelled)\s*\(/.test(String(jobs[T.publish]?.if ?? "")))
    out.push(T.publish + ": can run after a failed dependency (if: " + jobs[T.publish].if + ")");
  if (out.length) console.log(out.join("\n"));
  process.exit(0);
}
if (mode === "macsign") {
  // #921: macOS signing fails closed on a real run, as #869 made Windows.
  // The signer decides once, in its readiness step (executed verbatim
  // below), and reports it as its signed output; a job that holds no secret
  // and no id-token refuses an unsigned answer on a real run without
  // ALLOW_UNSIGNED_MACOS, then checks the signature that ships, team and
  // all; and the publisher waits for it.
  const out = [];
  const file = require("node:path").basename(process.env.WORKFLOW);
  const T = file === "sidecar-release.yml"
    ? { sign: "sign-sidecar-darwin", verify: "verify-sidecar-darwin", publish: "publish-sidecar", should: "needs.resolve.outputs.build == \x27true\x27",
        artifacts: ["sidecar-darwin-arm64", "sidecar-darwin-x64"],
        sums: { SHA_DARWIN_ARM64: "${{ needs.sign-sidecar-darwin.outputs.sha256_darwin_arm64 }}", SHA_DARWIN_X64: "${{ needs.sign-sidecar-darwin.outputs.sha256_darwin_x64 }}" } }
    : file === "installer-release.yml"
      ? { sign: "sign-macos", verify: "verify-macos", publish: "publish", should: "needs.resolve.outputs.should_release == \x27true\x27",
          artifacts: ["installer-darwin"], sums: { SHA256: "${{ needs.sign-macos.outputs.sha256 }}" } }
      : null;
  if (!T) { console.log("no macOS signing is known for " + file); process.exit(0); }
  const SECRETS = ["APPLE_CERT_P12", "APPLE_CERT_PASSWORD", "ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_API_KEY_P8"];
  const READY = "steps.applesign.outputs.ready == \x27true\x27";
  const SIGNED = "needs." + T.sign + ".outputs.signed == \x27true\x27";
  const readsSecret = (x) => /\bsecrets\b/i.test(JSON.stringify(x ?? null));
  const s = jobs[T.sign];
  if (!s) out.push("no " + T.sign + " job");
  else {
    const steps = s.steps ?? [];
    const ri = steps.findIndex((st) => st.id === "applesign");
    const r = steps[ri];
    const READY_ENV = { ALLOW_UNSIGNED_MACOS: "${{ vars.ALLOW_UNSIGNED_MACOS }}" };
    for (const k of SECRETS) READY_ENV["HAVE_" + k] = "${{ secrets." + k + " != \x27\x27 }}";
    if (!r || typeof r.run !== "string") out.push(T.sign + ": no readiness run step with id applesign");
    else {
      if (r.if !== undefined) out.push(T.sign + ": the readiness step runs under " + JSON.stringify(r.if) + ", so it can be skipped");
      if (r["continue-on-error"] !== undefined) out.push(T.sign + ": the readiness step has continue-on-error, so a real run missing its signing config would continue unsigned");
      if (r.shell !== undefined && r.shell !== "bash") out.push(T.sign + ": the readiness step runs under shell " + JSON.stringify(r.shell) + ", not bash");
      if (JSON.stringify(Object.entries(r.env ?? {}).sort()) !== JSON.stringify(Object.entries(READY_ENV).sort()))
        out.push(T.sign + ": the readiness step env must be exactly " + JSON.stringify(READY_ENV) + " (got " + JSON.stringify(r.env) + ")");
      for (const st of steps.slice(0, ri))
        if (/GITHUB_ENV/.test(String(st.run ?? "") + JSON.stringify(st.with ?? {})))
          out.push(T.sign + ": a step before readiness writes GITHUB_ENV, which can change what the readiness step reads");
    }
    // What the readiness step reads besides its own env: DRY_RUN, from the
    // workflow; nothing at the job level may tell it otherwise (#869 review).
    for (const k of ["DRY_RUN", "ALLOW_UNSIGNED_MACOS", ...SECRETS.map((k) => "HAVE_" + k), "HAVE_APPLE_SIGNING"])
      if (s.env && typeof s.env === "object" && k in s.env) out.push(T.sign + ": the job env sets " + k + ", which decides whether it signs");
    if (s.outputs?.signed !== "${{ steps.applesign.outputs.ready }}")
      out.push(T.sign + ": output signed must be ${{ steps.applesign.outputs.ready }} (got " + JSON.stringify(s.outputs?.signed) + "), or the check can be told there is nothing to verify");
    // Every step that holds a secret value signs, and does so exactly when
    // readiness said so, after it.
    const signing = steps.map((st, i) => [st, i]).filter(([st, i]) => i !== ri && readsSecret(st));
    if (!signing.length) out.push(T.sign + ": no step reads the signing secrets");
    for (const [st, i] of signing) {
      if (st.if !== READY) out.push(T.sign + ": step " + JSON.stringify(st.name ?? i) + " holds the signing secrets under " + JSON.stringify(st.if) + ", not exactly " + READY);
      if (i < ri) out.push(T.sign + ": step " + JSON.stringify(st.name ?? i) + " signs before the readiness step decides");
      if (st["continue-on-error"] !== undefined) out.push(T.sign + ": step " + JSON.stringify(st.name ?? i) + " may fail without failing the job");
    }
    if (s.if !== T.should) out.push(T.sign + ": runs under " + JSON.stringify(s.if) + ", not exactly " + T.should);
  }
  const v = jobs[T.verify];
  if (!v) out.push("no " + T.verify + " job");
  else {
    const perm = v.permissions ?? doc.permissions;
    if (perm === "write-all" || (perm && typeof perm === "object" && Object.values(perm).some((x) => x === "write")))
      out.push(T.verify + ": holds a write scope or id-token (" + JSON.stringify(perm) + "); it needs neither");
    if (readsSecret({ env: doc.env, job: v })) out.push(T.verify + ": reads a secret; the check that the signer did its job holds none of its credentials");
    if (v.if !== T.should) out.push(T.verify + ": runs under " + JSON.stringify(v.if) + ", not exactly " + T.should);
    if (!needsOf(T.verify).includes(T.sign)) out.push(T.verify + ": does not list " + T.sign + " in needs, so its outputs read as empty");
    if (v.container !== undefined) out.push(T.verify + ": runs in a container, whose env and tools the check would trust");
    if (v.env && typeof v.env === "object") for (const k of ["DRY_RUN", "ALLOW_UNSIGNED_MACOS", "APPLE_TEAM_ID", "ALLOW_UNPINNED_MACOS", "PATH"]) if (k in v.env) out.push(T.verify + ": the job env sets " + k + ", which its checks read");
    const steps = v.steps ?? [];
    const isDl = (st) => String(st.uses ?? "").toLowerCase().startsWith("actions/download-artifact@");
    const dls = steps.map((st, i) => [st, i]).filter(([st]) => isDl(st));
    if (JSON.stringify(dls.map(([st]) => st.with?.name)) !== JSON.stringify(T.artifacts) || dls.some(([st]) => !/^\$\{\{ runner\.temp \}\}\/signed(?:\/|$)/.test(String(st.with?.path ?? ""))))
      out.push(T.verify + ": must download exactly " + JSON.stringify(T.artifacts) + ", what ships, into runner.temp/signed");
    const last = dls.length ? dls[dls.length - 1][1] : -1;
    const chk = steps[last + 1];
    if (last < 0 || !chk || typeof chk.run !== "string" || !/\bshasum\s+-a\s+256\b[^\n]*\s-c\b/.test(chk.run) ||
        JSON.stringify(Object.entries(chk.env ?? {}).sort()) !== JSON.stringify(Object.entries(T.sums).sort()))
      out.push(T.verify + ": the step right after its downloads is not a shasum -a 256 -c against exactly " + JSON.stringify(T.sums) + ", the digest of what ships");
    else if (chk.if !== undefined || chk["continue-on-error"] !== undefined || dls.some(([st]) => st.if !== undefined || st["continue-on-error"] !== undefined))
      out.push(T.verify + ": its downloads or digest check can be skipped or allowed to fail");
    const ref = steps.find((st) => st.name === "Refuse an unsigned bundle on a real run");
    const REF_ENV = { SIGNED: "${{ needs." + T.sign + ".outputs.signed }}", ALLOW_UNSIGNED_MACOS: "${{ vars.ALLOW_UNSIGNED_MACOS }}" };
    if (!ref || typeof ref.run !== "string") out.push(T.verify + ": no step refusing an unsigned bundle on a real run");
    else {
      if (ref.if !== undefined || ref["continue-on-error"] !== undefined) out.push(T.verify + ": the unsigned-bundle refusal can be skipped or allowed to fail");
      if (JSON.stringify(Object.entries(ref.env ?? {}).sort()) !== JSON.stringify(Object.entries(REF_ENV).sort()))
        out.push(T.verify + ": the unsigned-bundle refusal env must be exactly " + JSON.stringify(REF_ENV) + " (got " + JSON.stringify(ref.env) + ")");
    }
    const at = steps.findIndex((st) => typeof st.run === "string" && /verify-macos-signature\.sh/.test(st.run));
    const ver = steps[at];
    const VER_ENV = { APPLE_TEAM_ID: "${{ vars.APPLE_TEAM_ID }}", ALLOW_UNPINNED_MACOS: "${{ vars.ALLOW_UNPINNED_MACOS }}" };
    if (at < 0) out.push(T.verify + ": never runs verify-macos-signature.sh, so nothing checks the team that signed");
    else {
      if (at <= last + 1) out.push(T.verify + ": checks the signature before the digest check");
      if (ver.if !== SIGNED) out.push(T.verify + ": checks the signature under " + JSON.stringify(ver.if) + ", not exactly " + SIGNED);
      if (ver["continue-on-error"] !== undefined) out.push(T.verify + ": the signature check is allowed to fail");
      if (JSON.stringify(Object.entries(ver.env ?? {}).sort()) !== JSON.stringify(Object.entries(VER_ENV).sort()))
        out.push(T.verify + ": the signature check env must be exactly " + JSON.stringify(VER_ENV) + " (got " + JSON.stringify(ver.env) + ")");
      // Nor change the PATH that finds codesign, spctl, xcrun and hdiutil,
      // which the check trusts (#871 review): no GITHUB_ENV or GITHUB_PATH
      // write, and before it only checkout and download-artifact.
      for (const st of steps.slice(0, at)) {
        if (/GITHUB_(?:ENV|PATH)/.test(String(st.run ?? "") + JSON.stringify(st.with ?? {}))) out.push(T.verify + ": a step before the signature check writes GITHUB_ENV or GITHUB_PATH, which can change the team it checks or the tools it trusts");
        const u = String(st.uses ?? "").toLowerCase();
        if (u && !u.startsWith("actions/checkout@") && !u.startsWith("actions/download-artifact@")) out.push(T.verify + ": runs " + st.uses + " before the signature check (only checkout and download-artifact), which can change its env or PATH");
      }
    }
  }
  if (!needsOf(T.publish).includes(T.verify)) out.push(T.publish + ": does not wait for " + T.verify + ", so it can publish a macOS signature nobody checked");
  for (const j of [T.sign, T.verify])
    if (jobs[j]?.["continue-on-error"] !== undefined) out.push(j + ": continue-on-error on the job, so a failure there does not stop the publish");
  if (out.length) console.log(out.join("\n"));
  process.exit(0);
}
if (mode === "pins") {
  // #922: every step that links a signer pin into a client, and every
  // post-sign check that asserts one, runs require-signing-pin.sh, which
  // fails a real run with an empty pin unless its escape hatch is exactly
  // true. The script is executed against every case below; this pins that
  // each site runs it, before the work it guards, with the pin and the
  // hatch read from their repository variables and DRY_RUN from the one
  // workflow-level decision (#685), and that nothing can switch it off.
  const out = [];
  const file = require("node:path").basename(process.env.WORKFLOW);
  const W = ["SIGNING_PUBLISHER_CN", "ALLOW_UNPINNED_WINDOWS"];
  const M = ["APPLE_TEAM_ID", "ALLOW_UNPINNED_MACOS"];
  const LEG = "Build sidecar (${{ matrix.goos }}/${{ matrix.goarch }})";
  // [job, step name, pin and hatch, how: gate (the step runs the gate, then work) or script (the step is build-sidecar.sh, which runs it), work]
  const sites = file === "installer-release.yml" ? [
    ["build-windows", "Build installer", W, "gate", /\bgo\s+build\b/],
    ["verify-windows", "Verify the Authenticode signature", W, "gate", /\bsign-windows\.sh\s+--verify-only\b/],
    ["build-macos", "Build universal installer app", M, "gate", /\bgo\s+build\b/],
    // #921: the post-sign team check asserts the macOS pin.
    ["verify-macos", "Verify the Developer ID signature and team", M, "gate", /\bverify-macos-signature\.sh\b/],
  ] : file === "sidecar-release.yml" ? [
    ["build-sidecar-windows", "Build sidecar (windows/amd64)", W, "script"],
    ["build-sidecar-darwin-arm64", LEG, M, "script"],
    ["build-sidecar-darwin-x64", LEG, M, "script"],
    ["verify-sidecar-windows", "Verify the Authenticode signature", W, "gate", /\bsign-windows\.sh\s+--verify-only\b/],
    ["verify-sidecar-darwin", "Verify the Developer ID signature and team", M, "gate", /\bverify-macos-signature\.sh\b/],
  ] : null;
  // Every step that links a pin, runs build-sidecar.sh or verifies a
  // Windows signature must be a listed site, in these two workflows and in
  // every other one (#922 review): a new job, such as the macOS split
  // #870 plans, cannot link a pin past the gate unnoticed.
  const PINNED = /expectedPublisherCN=|expectedPublisherSPKI=|expectedTeamID=|build-sidecar\.sh|sign-windows\.sh\s+--verify-only|verify-macos-signature\.sh|subject\.OU/;
  const listed = new Set((sites ?? []).map(([j, n]) => j + "\u0000" + n));
  // The linux legs share the build step and link no pin; build-sidecar.sh
  // gates by SETUP, so they are known only while their setup is linux.
  if (file === "sidecar-release.yml")
    for (const j of ["build-sidecar-linux-x64", "build-sidecar-linux-arm64"]) {
      const setups = (jobs[j]?.strategy?.matrix?.include ?? []).map((m) => m.setup);
      if (setups.length === 1 && setups[0] === "linux") listed.add(j + "\u0000" + LEG);
    }
  for (const [j, job] of Object.entries(jobs))
    for (const st of job.steps ?? [])
      if (typeof st.run === "string" && PINNED.test(st.run) && !listed.has(j + "\u0000" + st.name))
        out.push(file + ": " + j + ": step " + JSON.stringify(st.name ?? st.id ?? "") + " links a signer pin or checks a signature but is not a pin gate site this rule knows");
  if (!sites) { if (out.length) console.log(out.join("\n")); process.exit(0); }
  if (doc.env?.DRY_RUN !== "${{ inputs.dry_run == true }}") out.push("the workflow env DRY_RUN is " + JSON.stringify(doc.env?.DRY_RUN) + ", not the one dry-run decision the pin gate reads");
  // #1165: a build that links the publisher CN links the signer key pin
  // too, read from the committed chain by codesign-spki-pins.sh, whenever
  // the CN is set, and checks that the pin reached the binary. build-sidecar.sh
  // for the sidecar, the Build installer step for Pillow-Setup.
  const keyPin = (label, text, cnVar) => {
    const L = text.split("\n").map((l) => l.trim());
    const take = L.findIndex((l) => /^SPKI="\$\(.*codesign-spki-pins\.sh"? packaging\/windows\)"$/.test(l));
    const link = L.findIndex((l) => l === "LDFLAGS=\"$LDFLAGS -X \x27github.com/jarvis/sidecar/internal/update.expectedPublisherSPKI=${SPKI}\x27\"");
    const guard = L.lastIndexOf("if [ -n \"" + cnVar + "\" ]; then", take);
    const check = L.findIndex((l) => l.startsWith("if [ -n \"${SPKI}\" ] && ! grep -qF \"${SPKI}\""));
    if (take < 0 || link < 0 || link < take) out.push(label + " does not read the signer key pin from codesign-spki-pins.sh packaging/windows and link it as expectedPublisherSPKI (#1165)");
    else if (guard < 0 || L.slice(guard + 1, take).length !== 0 || L[link + 1] !== "fi") out.push(label + " does not link the signer key pin exactly when " + cnVar + " is set (#1165)");
    if (check < 0) out.push(label + " does not check that the signer key pin reached the binary (#1165)");
  };
  if (file === "installer-release.yml") {
    const st = (jobs["build-windows"]?.steps ?? []).find((x) => x.name === "Build installer");
    keyPin("build-windows: step \"Build installer\"", String(st?.run ?? ""), "${SIGNING_PUBLISHER_CN}");
  } else {
    let text = "";
    try { text = require("node:fs").readFileSync(process.env.SCRIPTS_DIR + "/build-sidecar.sh", "utf8"); } catch {}
    keyPin("build-sidecar.sh", text, "$PIN");
  }
  for (const [j, name, pair, how, work] of sites) {
    const job = jobs[j];
    if (!job) { out.push("no " + j + " job"); continue; }
    const steps = job.steps ?? [];
    const at = steps.findIndex((st) => st.name === name);
    const st = steps[at];
    if (!st || typeof st.run !== "string") { out.push(j + ": no run step " + JSON.stringify(name)); continue; }
    const label = j + ": step " + JSON.stringify(name);
    for (const k of pair)
      if (st.env?.[k] !== "${{ vars." + k + " }}") out.push(label + " does not take " + k + " from vars." + k + " (got " + JSON.stringify(st.env?.[k]) + ")");
    for (const k of [...pair, "DRY_RUN"]) {
      if (k === "DRY_RUN" && st.env && k in st.env) out.push(label + " sets DRY_RUN in its env, which the pin gate reads");
      if (job.env && typeof job.env === "object" && k in job.env) out.push(j + ": the job env sets " + k + ", which the pin gate reads");
    }
    if (st["continue-on-error"] !== undefined || job["continue-on-error"] !== undefined) out.push(label + " or its job has continue-on-error, so an empty pin would not stop the run");
    if (st.shell !== undefined && st.shell !== "bash") out.push(label + " runs under shell " + JSON.stringify(st.shell) + ", not bash");
    for (const prev of steps.slice(0, at))
      if (/GITHUB_ENV/.test(String(prev.run ?? "") + JSON.stringify(prev.with ?? {}))) out.push(j + ": a step before " + JSON.stringify(name) + " writes GITHUB_ENV, which can change what the pin gate reads");
    if (how === "script") {
      if (st.run.trim() !== "../.github/scripts/build-sidecar.sh") out.push(label + " is not exactly ../.github/scripts/build-sidecar.sh, which runs the pin gate");
      // build-sidecar.sh gates and pins by SETUP, so the leg must say which
      // target it is: a darwin leg told linux would skip both (#922 review).
      const wantSetup = pair === W ? "windows-cross" : "darwin";
      const setups = j.startsWith("build-sidecar-darwin") ? (job.strategy?.matrix?.include ?? []).map((m) => m.setup) : [st.env?.SETUP];
      if (setups.length !== 1 || setups[0] !== wantSetup) out.push(j + ": builds with SETUP " + JSON.stringify(setups) + ", not exactly " + wantSetup + ", so build-sidecar.sh would not gate or link its pin");
      if (st.if !== undefined) out.push(label + " runs under " + JSON.stringify(st.if) + ", so the build and its pin gate can be skipped");
      continue;
    }
    // A build step runs whenever its job does; the verify step keeps the
    // condition the post-sign rule pins.
    if (j.startsWith("build-") && st.if !== undefined) out.push(label + " runs under " + JSON.stringify(st.if) + ", so the build and its pin gate can be skipped");
    const lines = st.run.split("\n").map((l) => l.trim());
    const want = "../.github/scripts/require-signing-pin.sh " + pair[0] + " " + pair[1] + " ";
    const gi = lines.findIndex((l) => l.startsWith(want) && !/[|&;\\]/.test(l.slice(want.length).replace(/"\$\{SIDECAR_BIN\}\.exe"/, "")));
    const wi = lines.findIndex((l) => work.test(l));
    if (gi < 0) out.push(label + " does not run require-signing-pin.sh " + pair.join(" ") + " as a command of its own");
    else {
      if (lines[0] !== "set -euo pipefail") out.push(label + " does not start with set -euo pipefail, so a failed pin gate need not stop it");
      // Right after it, so nothing can run in between (#922 review).
      if (gi !== 1) out.push(label + " runs the pin gate at line " + (gi + 1) + ", not straight after set -euo pipefail");
      if (wi >= 0 && wi < gi) out.push(label + " does its work before the pin gate");
    }
    // Nor anything later that undoes errexit or rewrites what the gate reads.
    for (const l of lines) {
      if (/^set\s+\+[a-z]*[eo]/.test(l) || /\bset\s+\+o\b/.test(l)) out.push(label + " turns errexit off: " + l);
      if (/(?:^|[\s;&|(])(?:export\s+|declare\s+(?:-\w+\s+)*)?(?:DRY_RUN|ALLOW_UNPINNED_\w+|SIGNING_PUBLISHER_CN|APPLE_TEAM_ID)\+?=/.test(l)) out.push(label + " assigns what the pin gate reads: " + l);
    }
    if (wi < 0) out.push(label + " no longer does the work the pin gate guards");
  }
  if (out.length) console.log(out.join("\n"));
  process.exit(0);
}
// mode === "structure": one violation per line, nothing when clean.
const out = [];
const EXPECT_OUTPUTS = {
  tag: "${{ steps.validate.outputs.tag }}",
  version: "${{ steps.validate.outputs.version }}",
  prerelease: "${{ steps.validate.outputs.prerelease }}",
};
const EXPECT_ENV = {
  RAW_TAG: "${{ inputs.tag || github.ref_name }}",
  REF_NAME: "${{ github.ref_name }}",
  REF_TYPE: "${{ github.ref_type }}",
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const gate = jobs["validate-tag"];
if (!gate) out.push("no validate-tag job");
else {
  const perms = gate.permissions;
  if (!(perms && typeof perms === "object" && Object.keys(perms).length === 0))
    out.push("validate-tag must declare permissions: {} (got " + JSON.stringify(perms) + ")");
  const steps = gate.steps ?? [];
  if (steps.length !== 1 || steps[0].id !== "validate" || steps[0].uses)
    out.push("validate-tag must run exactly one step, its own `validate` run block");
  const v = steps.find((s) => s.id === "validate");
  if (v && !same(v.env, EXPECT_ENV))
    out.push("validate-tag step env must be exactly " + JSON.stringify(EXPECT_ENV) + " (got " + JSON.stringify(v.env) + ")");
  if (v && v.shell !== undefined && v.shell !== "bash")
    out.push("validate-tag step must run under bash (got shell: " + v.shell + ")");
  if (!same(gate.outputs, EXPECT_OUTPUTS))
    out.push("validate-tag outputs must forward exactly what the validator wrote: " + JSON.stringify(EXPECT_OUTPUTS) + " (got " + JSON.stringify(gate.outputs) + ")");
}
// The raw tag, in every spelling: expression syntax with dots or brackets,
// the push event payload, and the runner default env vars a `run:` can read.
const raw = /\binputs\s*(\.|\[)\s*["\x27]?tag\b|\bgithub\s*(\.|\[)\s*["\x27]?(ref|ref_name|event|event_path|workflow_ref)\b|\bGITHUB_(REF|REF_NAME|EVENT_PATH|WORKFLOW_REF)\b|\btoJSON\s*\(\s*(github|inputs)\s*\)/i;
if (raw.test(JSON.stringify(doc.env ?? {}))) out.push("workflow-level env reads the raw tag");
// The release must be created at the commit this run built, or a tag that
// vanished mid-run is re-created at the default branch tip.
const rel = (jobs["github-release"]?.steps ?? []).find((s) => String(s.uses ?? "").startsWith("softprops/action-gh-release@"));
if (!rel) out.push("github-release has no action-gh-release step");
else if (rel.with?.target_commitish !== "${{ github.sha }}")
  out.push("action-gh-release must set target_commitish: ${{ github.sha }} (got " + JSON.stringify(rel.with?.target_commitish) + ")");
// v0.17.2: the release gates, byte for byte (GATES above), and the needs
// they read. Their behaviour case by case is the gates mode.
for (const [name, want] of Object.entries(GATES)) {
  if (!jobs[name]) { out.push("no " + name + " job"); continue; }
  if (jobs[name].if !== want) out.push(name + ": if is " + JSON.stringify(jobs[name].if) + ", not exactly the release gate " + JSON.stringify(want));
  for (const m of want.matchAll(/needs\.([A-Za-z_][\w-]*)\./g))
    if (!needsOf(name).includes(m[1])) out.push(name + ": its if reads needs." + m[1] + " but does not list " + m[1] + " in needs");
}
const reads = /needs\s*(\.\s*validate-tag|\[\s*["\x27]validate-tag["\x27]\s*\])/;
const readKeys = /needs\s*(?:\.\s*validate-tag|\[\s*["\x27]validate-tag["\x27]\s*\])\s*\.\s*outputs\s*\.\s*([A-Za-z0-9_-]+)/g;
for (const [name, job] of Object.entries(jobs)) {
  const text = JSON.stringify(job);
  if (name !== "validate-tag" && raw.test(text))
    out.push(name + ": reads the raw tag instead of needs.validate-tag.outputs");
  for (const [i, s] of (job.steps ?? []).entries()) {
    const label = s.name ?? s.id ?? s.uses ?? String(i);
    if (typeof s.run === "string" && s.run.includes("${{"))
      out.push(name + ": step " + label + " has a ${{ }} expression inside run:");
    if (typeof s.with?.script === "string" && s.with.script.includes("${{"))
      out.push(name + ": step " + label + " has a ${{ }} expression inside a script: input");
  }
  if (name === "validate-tag" || !reads.test(text)) continue;
  if (!needsOf(name).includes("validate-tag"))
    out.push(name + ": reads needs.validate-tag.* but does not list validate-tag in needs");
  for (const m of text.matchAll(readKeys))
    if (!gate?.outputs || !(m[1] in gate.outputs))
      out.push(name + ": reads needs.validate-tag.outputs." + m[1] + ", which validate-tag does not output");
  if (/\b(always|failure|cancelled)\s*\(/.test(String(job.if ?? "")) && job.if !== GATES[name])
    out.push(name + ": reads validate-tag outputs but can run after a failed gate (if: " + job.if + ")");
}
// #645: one publish at a time, queued rather than cancelled. The group must be
// global for real publishes -- per-ref or per-run context would put two
// releases in different groups and let them race for :latest again.
const cc = doc.concurrency;
if (!cc || typeof cc !== "object") out.push("no workflow-level concurrency block (#645)");
else {
  if (cc["cancel-in-progress"] !== false)
    out.push("concurrency must set cancel-in-progress: false; cancelling a half-finished publish is worse than queueing (got " + JSON.stringify(cc["cancel-in-progress"]) + ")");
  // An allowlist, not a denylist of contexts: any expression in the group
  // can split two releases into different groups.
  if (cc.group !== "release-exec")
    out.push("concurrency group must be exactly the global release-exec (got " + JSON.stringify(cc.group) + ")");
  // The default queue holds one pending run and cancels it for the next one.
  if (cc.queue !== "max")
    out.push("concurrency must set queue: max, or a third queued release evicts the waiting one (got " + JSON.stringify(cc.queue) + ")");
}
const reaches = (j, seen = new Set()) => {
  if (j === "validate-tag") return true;
  if (seen.has(j)) return false;
  seen.add(j);
  return needsOf(j).some((n) => reaches(n, seen));
};
for (const name of Object.keys(jobs))
  if (name !== "validate-tag" && !reaches(name)) out.push(name + ": does not run downstream of validate-tag");
// #682: every job that installs dependencies runs either before the sidecar
// publish call starts (upstream of it) or after it has published
// (downstream), never alongside it. Until #952 the line was drawn around the
// whole sidecar workflow, builds included. #952 split it into sidecar-build
// and publish-sidecar so that the two approvals come due together, and
// pack-brain now runs beside sidecar-build: a lifecycle script there could
// replace a sidecar artifact between its upload and the download in
// publish-sidecar, and that is caught by the digest checks (#781) rather than
// prevented. A missing publish-sidecar is reported, not skipped, so renaming
// it cannot switch this rule off.
//
// publish-brain now runs beside publish-sidecar too, by design: the two are
// released by one approval. The only command of its that this rule counts is
// the pinned npm install, `npm install -g --offline --ignore-scripts
// "$npm_tgz"` (#1000), which publish-sidecar runs itself: the tarball at
// that path was fetched for NPM_VERSION and checked against NPM_INTEGRITY on
// the lines before it, which workflow-hardening.test.sh holds both
// workflows to. That one line, spelled exactly so on a line of its own and
// in publish-brain alone, is not counted; anything else still is. The pins
// are the workflow-level env, so no job or step may set NPM_VERSION or
// NPM_INTEGRITY over them, or the exempt line would install whatever they
// name.
const upstreamOf = (j, target, seen = new Set()) => {
  if (j === target) return true;
  if (seen.has(j)) return false;
  seen.add(j);
  return needsOf(j).some((n) => upstreamOf(n, target, seen));
};
if (!jobs["publish-sidecar"]) out.push("no publish-sidecar job, so nothing can be ordered around the sidecar publish");
for (const [name, job] of Object.entries(jobs)) {
  const runs = (job.steps ?? []).map((st) => typeof st.run === "string" ? st.run : "").join("\n")
    .split("\n").filter((l) => name !== "publish-brain" || !/^\s*npm install -g --offline --ignore-scripts "\$npm_tgz"\s*$/.test(l)).join("\n");
  for (const pin of ["NPM_VERSION", "NPM_INTEGRITY"]) {
    if (job.env && pin in job.env) out.push(name + ": sets " + pin + " over the workflow pin");
    for (const st of job.steps ?? []) if (st.env && pin in st.env) out.push(name + ": a step sets " + pin + " over the workflow pin");
  }
  // npm takes options before its verb too (npm -g install x).
  const depCode = /\b(?:bun\s+(?:install|i|add|run|test|x)|bunx|npx|npm(?:\s+-\S+)*\s+(?:ci|install|i|run|run-script|test|pack|exec|x))\b/;
  if (!depCode.test(runs) || !jobs["publish-sidecar"]) continue;
  if (!upstreamOf("publish-sidecar", name) && !upstreamOf(name, "publish-sidecar"))
    out.push(name + ": installs dependencies while the sidecar publish may still be running (neither before nor after publish-sidecar)");
  // The trade #952 made covers pack-brain alone. Any other job that runs
  // dependency code stays out of the build window too: before sidecar-build
  // starts or after it has finished, which also keeps it away from the
  // signer and its KMS token.
  if (name !== "pack-brain" && jobs["sidecar-build"] && !upstreamOf("sidecar-build", name) && !upstreamOf(name, "sidecar-build"))
    out.push(name + ": installs dependencies while the sidecar build may still be running (neither before nor after sidecar-build; only pack-brain may)");
}
if (!jobs["sidecar-build"]) out.push("no sidecar-build job, so nothing can be ordered around the sidecar build");
// ...and ordering covers only publish-sidecar. A job that consumes the
// sidecar-* artifacts later (github-release attaches them) checks them
// against the digests publish-sidecar recorded, which arrive as a job output.
for (const [name, job] of Object.entries(jobs)) {
  const steps = job.steps ?? [];
  // A download reaches the sidecar artifacts when it names none (that is
  // all of them) or its name or glob matches a sidecar artifact name.
  const glob = (g) => new RegExp("^" + String(g).replace(/[.+^$(){}|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
  const reaches = (st) => {
    const w = st.with ?? {};
    if (w.name === undefined && w.pattern === undefined) return true;
    return ["sidecar-linux-x64", "sidecar-win32-x64", "sidecar-darwin-arm64"].some((n) => glob(w.pattern ?? w.name).test(n));
  };
  const dl = steps.findIndex((st) => String(st.uses ?? "").startsWith("actions/download-artifact@") && reaches(st));
  if (dl < 0) continue;
  // Same condition as the download (or none), so it cannot be switched off
  // on its own.
  const cond = steps[dl].if;
  const v = steps.findIndex((st, i) => i > dl && typeof st.run === "string" && /\bsha256sum\b[^\n]*-c\b/.test(st.run) &&
    /needs\.publish-sidecar\.outputs\.sums/.test(JSON.stringify(st.env ?? {})) && (st.if === undefined || st.if === cond));
  if (v < 0) out.push(name + ": uses the sidecar artifacts without checking them against needs.publish-sidecar.outputs.sums");
  else if (steps.slice(dl + 1, v).some((st) => st.run !== undefined || st.uses))
    out.push(name + ": does something with the sidecar artifacts before checking their digests");
}
// A write call to the releases API needs `contents: write`, and each job
// declares its own permissions (#646), so a step pasted into the wrong job
// gets a 403 at the END of a release -- after the tag exists and npm has
// published. #786 did exactly that: the dry-run notes step landed in
// github-release (contents: write, correct) AND in publish-docker
// (contents: read); the copy that got a 403 failed the run, which skipped the
// copy that worked. A GET is fine on read, so this keys on the method.
for (const [name, job] of Object.entries(jobs))
  for (const [i, s] of (job.steps ?? []).entries()) {
    if (typeof s.run !== "string" || !/\bgh\s+api\b/.test(s.run)) continue;
    if (!/--method\s+(POST|PUT|PATCH|DELETE)\b/.test(s.run)) continue;
    if (!/\/releases\b/.test(s.run)) continue;
    if (job.permissions?.contents !== "write")
      out.push(name + ": step " + (s.name ?? s.id ?? String(i)) +
        " writes to the releases API but its job has contents: " +
        JSON.stringify(job.permissions?.contents ?? null) + " (needs \"write\", or it 403s)");
  }
if (out.length) console.log(out.join("\n"));
' "$@"
}

VALIDATOR="$(yq validator)" || {
	echo "could not extract the validate-tag step from $WORKFLOW" >&2
	exit 1
}

echo "release tag validator (executed verbatim from the workflow)"

# The script must be runnable as extracted. If it carried a ${{ }}, executing it
# here would test text the runner never runs.
# shellcheck disable=SC2016 # a literal GitHub expression opener is the pattern.
case "$VALIDATOR" in
*'${{'*) no "the validator contains a \${{ }} expression, so this test cannot execute it as the runner would" ;;
*) ok "the validator has no \${{ }} expression, so what runs here is what runs in CI" ;;
esac

# run_validator <tag> [ref_name] [ref_type] [dry_run] [locale]: sets RC and
# OUT (the $GITHUB_OUTPUT content). Defaults model a tag push of <tag>.
run_validator() {
	local out="${WORK}/output"
	: >"$out"
	local -a envs=(PATH="$PATH" GITHUB_OUTPUT="$out"
		RAW_TAG="$1" REF_NAME="${2-$1}" REF_TYPE="${3:-tag}" DRY_RUN="${4:-false}")
	[ -n "${5:-}" ] && envs+=(LC_ALL="$5" LANG="$5")
	env -i "${envs[@]}" bash -c "$VALIDATOR" >"${WORK}/stdout" 2>&1
	RC=$?
	OUT="$(cat "$out")"
}

# accept <tag> <version> <prerelease> [ref_name] [ref_type] [dry_run]
accept() {
	local label
	label="$(printf '%q' "$1")${4+ on ${5:-tag} $(printf '%q' "$4")}${6:+ (dry_run=$6)}"
	run_validator "$1" "${4-$1}" "${5:-tag}" "${6:-false}"
	local want
	want="$(printf 'tag=v%s\nversion=%s\nprerelease=%s' "$2" "$2" "$3")"
	if [ "$RC" -eq 0 ] && [ "$OUT" = "$want" ]; then
		ok "accepts ${label} -> version=$2 prerelease=$3"
	else
		no "accepts ${label}" "exit ${RC}; GITHUB_OUTPUT was:
${OUT}
expected:
${want}
stdout/stderr:
$(cat "${WORK}/stdout")"
	fi
}

# expect_rejected <label> <error prefix>: the run just made must have exited
# non-zero, written NOTHING to $GITHUB_OUTPUT, printed exactly one workflow
# command (the ::error:: naming the problem), and created no sentinel.
expect_rejected() {
	local label="$1" prefix="$2"
	if [ "$RC" -eq 0 ]; then
		no "rejects ${label}" "exited 0; GITHUB_OUTPUT was:
${OUT}"
	elif [ -n "$OUT" ]; then
		no "rejects ${label} without writing outputs" "GITHUB_OUTPUT was:
${OUT}"
	elif ! grep -qF "::error::${prefix}" "${WORK}/stdout"; then
		no "rejects ${label} with the ::error:: '${prefix}...'" "$(cat "${WORK}/stdout")"
	elif [ "$(grep -c '^::' "${WORK}/stdout")" -ne 1 ]; then
		no "rejects ${label} with exactly one workflow command (a newline must not start another)" "$(cat "${WORK}/stdout")"
	elif [ -e "${WORK}/pwned" ]; then
		no "rejects ${label} without evaluating it" "the sentinel ${WORK}/pwned was created"
	else
		ok "rejects ${label}"
	fi
}

NOT_SEMVER='Release tag is not v<semver>'
WRONG_REF='A real release must build the tag it publishes'

# reject <tag>: rejected as malformed (on a tag push of itself).
reject() {
	rm -f "${WORK}/pwned"
	run_validator "$1"
	expect_rejected "$(printf '%q' "$1")" "$NOT_SEMVER"
}

accept 'v1.2.3' '1.2.3' false
accept 'v1.2.3-rc.1' '1.2.3-rc.1' true
# workflow_dispatch's default input: a dry run must still get past the gate.
accept 'v0.0.0-dry-run' '0.0.0-dry-run' true main branch true
accept 'v10.20.30' '10.20.30' false
# What `npm version prerelease` produces, i.e. what release.yml can dispatch.
accept 'v1.2.4-0' '1.2.4-0' true
accept 'v1.2.3-alpha-1.beta.11' '1.2.3-alpha-1.beta.11' true
accept 'v1.2.3-0a.x-y' '1.2.3-0a.x-y' true

# Sizes every publisher accepts: 16-digit components, a 128-character version
# (Docker's tag limit; npm's is 256).
accept 'v1234567890123456.0.0' '1234567890123456.0.0' false
reject 'v12345678901234567.0.0'
reject 'v1.12345678901234567.0'
LONG_OK="1.2.3-$(printf 'a%.0s' $(seq 1 122))"
accept "v${LONG_OK}" "$LONG_OK" true
reject "v${LONG_OK}a"

# No leading v: github-release uses the tag verbatim as tag_name.
reject '1.2.3'
reject ''
reject 'v'
reject 'v1.2'
reject 'v01.2.3'
reject 'vv1.2.3'
reject 'refs/tags/v1.2.3'
reject ' v1.2.3'
reject 'v1.2.3 '
# Build metadata: npm drops it, so v1.2.3+x would collide with 1.2.3.
reject 'v1.2.3-rc.1+build.5'
reject 'v1.2.3+build.5'
reject 'v1.2.3+build-5'
# Looser than SemVer 2.0 pre-release identifiers, all refused by `npm version`.
reject 'v1.2.3-'
reject 'v1.2.3-01'
reject 'v1.2.3-rc.01'
reject 'v1.2.3-.'
reject 'v1.2.3-rc..1'
reject 'v1.2.3-rc.'
# The two shapes the issue verified git accepts as ref names.
reject 'v1.0.0";id;"'
# shellcheck disable=SC2016 # the literal, unexpanded text IS the fixture.
reject 'v1.0.0$(id)'
# The same shapes with a payload that would leave evidence if evaluated.
reject "v1.0.0\$(touch ${WORK}/pwned)"
reject "v1.0.0\";touch ${WORK}/pwned;\""
reject "v1.0.0\`touch ${WORK}/pwned\`"
reject "v1.0.0-\$(touch ${WORK}/pwned)"
# Newlines: the old echo would have written a second KEY=value line, and a
# per-line regex would accept the first line.
reject $'v1.2.3\nversion=9.9.9'
reject $'v1.2.3\n'
reject $'v1.2.3\n::warning::injected'
reject $'v1.2.3\rversion=9.9.9'

# The tag must be the ref being built on a real run; a dry run is free.
rm -f "${WORK}/pwned"
run_validator 'v1.2.3' 'main' 'branch' false
expect_rejected "v1.2.3 dispatched from branch main (real run)" "$WRONG_REF"
run_validator 'v1.2.4' 'v1.2.3' 'tag' false
expect_rejected "tag input v1.2.4 on a run of tag v1.2.3 (real run)" "$WRONG_REF"
run_validator 'v1.2.3' 'v1.2.3' 'branch' false
expect_rejected "v1.2.3 on a BRANCH named v1.2.3 (real run)" "$WRONG_REF"
accept 'v1.2.3' '1.2.3' false 'main' 'branch' true

# A UTF-8 locale must not widen [A-Za-z]/[0-9] past ASCII. Under glibc's
# en_US.UTF-8 both of these matched the unguarded regex; the runner itself uses
# C.UTF-8, where they do not, which is why this pins en_US explicitly.
UTF8_LOCALE="$(locale -a 2>/dev/null | grep -im1 -E '^en_US\.utf-?8$' || true)"
if [ -z "$UTF8_LOCALE" ]; then
	echo "  skip - no en_US.UTF-8 locale on this machine, so the locale fixtures cannot run"
else
	for tag in $'v1.2.3-é' $'v١.2.3' $'v1.2.3-ａ'; do
		run_validator "$tag" "$tag" tag false "$UTF8_LOCALE"
		expect_rejected "$(printf '%q' "$tag") under ${UTF8_LOCALE}" "$NOT_SEMVER"
	done
fi

echo
echo "workflow structure"
VIOLATIONS="$(yq structure)" || {
	no "structure check ran" "the bun helper failed"
	VIOLATIONS=""
}
if [ -z "$VIOLATIONS" ]; then
	ok "no run: contains \${{ }}, the raw tag is read only by the validator, outputs and needs line up, every job is gated"
else
	no "workflow structure" "$VIOLATIONS"
fi

echo
echo "the structure check reports each hole (mutated copies of the workflow)"
# mutant <label> <exact text> <replacement> [reason]: the text must occur exactly once.
# MUTANT_FROM (default the release workflow) and MUTANT_MODE (default
# structure) pick the file and the check. The copy keeps the basename of the
# file it mutates, because the dry-run check keys on it: a copy called
# anything else would be reported for its name, whatever its content.
mutant() {
	local label="$1" from="${MUTANT_FROM:-$WORKFLOW}"
	mkdir -p "${WORK}/m"
	local copy
	copy="${WORK}/m/$(basename "$from")"
	if ! FROM="$from" TO="$copy" OLD="$2" NEW="$3" bun -e '
const s = await Bun.file(process.env.FROM).text();
const n = s.split(process.env.OLD).length - 1;
if (n !== 1) { console.error("anchor occurs " + n + " times"); process.exit(2); }
await Bun.write(process.env.TO, s.replace(process.env.OLD, () => process.env.NEW));
'; then
		no "mutant '${label}' could be applied (the workflow no longer has the text it mutates)"
		return
	fi
	mutant_report "$label" "$copy" "${4:-}"
}
# mutant_all <label> <exact text> <replacement>: every occurrence, at least two
# (for a hole that needs the same change in two places, such as both builds).
mutant_all() {
	local label="$1" from="${MUTANT_FROM:-$WORKFLOW}"
	mkdir -p "${WORK}/m"
	local copy
	copy="${WORK}/m/$(basename "$from")"
	if ! FROM="$from" TO="$copy" OLD="$2" NEW="$3" bun -e '
const s = await Bun.file(process.env.FROM).text();
const n = s.split(process.env.OLD).length - 1;
if (n < 2) { console.error("anchor occurs " + n + " times"); process.exit(2); }
await Bun.write(process.env.TO, s.split(process.env.OLD).join(process.env.NEW));
'; then
		no "mutant '${label}' could be applied (the workflow no longer has the text it mutates)"
		return
	fi
	mutant_report "$label" "$copy" "${4:-}"
}
# mutant_report <label> <mutated copy> [reason]: with a reason, the report
# must contain it, so a mutant that some OTHER rule happens to report
# proves nothing about the rule it was written for (#680 review).
mutant_report() {
	local label="$1" copy="$2" reason="${3:-}"
	local found
	found="$(YQ_FILE="$copy" yq "${MUTANT_MODE:-structure}")"
	if [ -n "$found" ] && [ -n "$reason" ] && ! grep -qF -- "$reason" <<<"$found"; then
		no "reports: ${label}, for the reason it exists" "wanted '${reason}', got:
${found}"
	elif [ -n "$found" ]; then
		ok "reports: ${label}"
		# MUTANT_VERBOSE=1 shows WHAT was reported, to check it is the hole
		# the mutant made and not some other complaint.
		[ -n "${MUTANT_VERBOSE:-}" ] && printf '%s\n' "$found" | sed 's/^/           /'
	else
		no "reports: ${label}" "the structure check passed a workflow with this hole"
	fi
	return 0
}
# shellcheck disable=SC2016 # every mutant is literal workflow text.
{
	mutant 'the gate forwarding the raw tag as an output' \
		'version: ${{ steps.validate.outputs.version }}' 'version: ${{ inputs.tag || github.ref_name }}'
	mutant 'a ${{ }} expression back inside a run:' \
		'run: npm version "$VERSION"' 'run: npm version "${{ needs.validate-tag.outputs.version }}"'
	mutant 'a consumer that does not list validate-tag in needs' \
		$'  publish-brain:\n    needs: [validate-tag, sidecar-build, pack-brain]' $'  publish-brain:\n    needs: [sidecar-build, pack-brain]'
	mutant 'RELEASE_TAG back in the workflow env' \
		'  DRY_RUN: ${{ inputs.dry_run == true }}' '  DRY_RUN: ${{ inputs.dry_run == true }}
  RELEASE_TAG: ${{ inputs.tag || github.ref_name }}'
	mutant 'a step reading $GITHUB_REF_NAME' \
		'run: npm version "$VERSION"' 'run: npm version "${GITHUB_REF_NAME#v}"'
	mutant 'an env var bound to github.event.ref' \
		'VERSION: ${{ needs.validate-tag.outputs.version }}
        run: npm version' 'VERSION: ${{ github.event.ref }}
        run: npm version'
	mutant 'bracket syntax for the raw tag' \
		'tag_name: ${{ needs.validate-tag.outputs.tag }}' "tag_name: \${{ github['ref_name'] }}"
	mutant 'a step reading the event payload file' \
		'run: npm version "$VERSION"' 'run: npm version "$(jq -r .ref "$GITHUB_EVENT_PATH")"'
	mutant 'the whole github context serialised into an env var' \
		'VERSION: ${{ needs.validate-tag.outputs.version }}
        run: npm version' 'VERSION: ${{ toJSON(github) }}
        run: npm version'
	mutant 'the release no longer pinned to the built commit' \
		'          target_commitish: ${{ github.sha }}
' ''
	mutant 'a token scope on the gate' \
		'    permissions: {}
    timeout-minutes: 5' '    permissions:
      contents: read
    timeout-minutes: 5'
	mutant 'the validator fed something other than the tag' \
		'RAW_TAG: ${{ inputs.tag || github.ref_name }}' 'RAW_TAG: ${{ github.event.head_commit.message }}'
	mutant 'a second step in the gate' \
		'      - name: Validate the release tag' '      - uses: actions/checkout@v5
      - name: Validate the release tag'
	mutant 'a consumer that runs after a failed gate' \
		$'  discord-notify:\n    needs: [validate-tag, github-release]\n    if: ${{ !cancelled() && ' $'  discord-notify:\n    needs: [validate-tag, github-release]\n    if: ${{ always() && ' \
		'discord-notify: reads validate-tag outputs but can run after a failed gate'
	mutant 'a misspelt output name' \
		'enable=${{ needs.validate-tag.outputs.prerelease' 'enable=${{ needs.validate-tag.outputs.prerelaese'
	mutant 'a per-ref concurrency group (#645)' \
		"group: release-exec" 'group: release-exec-${{ github.ref }}'
	mutant 'a releases-API write in a job that only has contents: read (#786)' \
		'which needs no token scope.
    permissions:
      contents: write' 'which needs no token scope.
    permissions:
      contents: read'
	mutant 'a dry-run-split concurrency group (#645)' \
		'  group: release-exec
' "  group: release-exec\${{ inputs.dry_run && '-dry-run' || '' }}
"
	mutant 'the default single-pending queue (#645)' \
		'  queue: max
' ''
	mutant 'cancel-in-progress on the publish group (#645)' \
		'  cancel-in-progress: false' '  cancel-in-progress: true'
	mutant 'the brain build running alongside the sidecar publish (#682, #952)' \
		$'  publish-sidecar:\n    needs: [validate-tag, sidecar-build, pack-brain]' $'  publish-sidecar:\n    needs: [validate-tag, sidecar-build]' \
		'pack-brain: installs dependencies while the sidecar publish may still be running'
	mutant 'the brain publish running dependency code beside the sidecar publish (#952)' \
		'          npm install -g --offline --ignore-scripts "$npm_tgz"
          got="$(npm --version)"
          [ "$got" = "$NPM_VERSION" ] || { echo "::error::npm on PATH is $got, expected $NPM_VERSION"; exit 1; }

      - uses: actions/download-artifact' '          npm install -g --offline --ignore-scripts "$npm_tgz" left-pad
          got="$(npm --version)"
          [ "$got" = "$NPM_VERSION" ] || { echo "::error::npm on PATH is $got, expected $NPM_VERSION"; exit 1; }

      - uses: actions/download-artifact' \
		'publish-brain: installs dependencies while the sidecar publish may still be running'
	mutant 'the brain publish running dependency code with the npm flag first (#960 review)' \
		$'expected $NPM_VERSION"; exit 1; }\n\n      - uses: actions/download-artifact' $'expected $NPM_VERSION"; exit 1; }\n          npm -g install left-pad\n\n      - uses: actions/download-artifact' \
		'publish-brain: installs dependencies while the sidecar publish may still be running'
	mutant 'a second dependency-code job beside the sidecar build (#952 review)' \
		$'  pack-brain:\n    needs: [validate-tag, test, smoke-image]\n' $'  lint-extra:\n    needs: [validate-tag, smoke-image]\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n    steps:\n      - run: bun install --frozen-lockfile\n  pack-brain:\n    needs: [validate-tag, test, smoke-image]\n' \
		'lint-extra: installs dependencies while the sidecar build may still be running'
	mutant 'the exempt npm install pointed somewhere else by a job env (#952 review)' \
		$'  publish-brain:\n    needs: [validate-tag, sidecar-build, pack-brain]\n' $'  publish-brain:\n    needs: [validate-tag, sidecar-build, pack-brain]\n    env:\n      NPM_VERSION: "file:/tmp/x"\n' \
		'publish-brain: sets NPM_VERSION over the workflow pin'
	mutant 'the exempt npm install pointed somewhere else by a step env (#952 review)' \
		$'      - name: Ensure npm supports Trusted Publishing\n        run: |' $'      - name: Ensure npm supports Trusted Publishing\n        env:\n          NPM_VERSION: "file:/tmp/x"\n        run: |' \
		'publish-brain: a step sets NPM_VERSION over the workflow pin'
	mutant 'the sidecar publish call renamed, which used to switch the ordering rule off (#952)' \
		$'  publish-sidecar:\n    needs: [validate-tag, sidecar-build, pack-brain]' $'  sidecar-publish:\n    needs: [validate-tag, sidecar-build, pack-brain]' \
		'no publish-sidecar job, so nothing can be ordered around the sidecar publish'
	mutant 'the GitHub Release attaching sidecar binaries without checking their digests (#682)' \
		"printf '%s' \"\$SUMS\" | base64 -d | sha256sum --strict -c -" "true"
	mutant 'the sidecar digest check switched off on its own (#682)' \
		$'      - name: Verify sidecar binaries\n        if: needs.publish-sidecar.outputs.released == \'true\'' $'      - name: Verify sidecar binaries\n        if: false'
	mutant 'a download of every artifact attached without a digest check (#682)' \
		$'          path: artifacts\n          pattern: sidecar-*\n\n      # Exactly the bytes' $'          path: artifacts\n\n      - run: ls artifacts\n\n      # Exactly the bytes'
	mutant 'a job no longer downstream of the gate' \
		'  test:
    needs: validate-tag' '  test:'
}

echo
echo "the release image is built once into an archive, smoke-tested and rehearsed from it, and pushed by digest only after approval (#680, #868)"
found="$(yq image)" || {
	no "image structure check ran" "the bun helper failed"
	found=""
}
if [ -z "$found" ]; then
	ok "one build into an archive with no registry scope, smoke-image runs and rehearses it on loopback, only publish-docker pushes it, after the approval chain"
else
	no "release image built once" "$found"
fi
# Every mutant names the reason it must be reported for (#680 review), so
# none of them passes because some other rule happens to fire.
# shellcheck disable=SC2016 # every mutant is literal workflow text.
{
	MUTANT_MODE=image
	# Authority (#868): nothing before the approval chain can write to a registry.
	mutant 'the build job given packages: write again (#868)' \
		$'  build-image:\n    needs: [validate-tag, test]\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n' \
		$'  build-image:\n    needs: [validate-tag, test]\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      packages: write\n' \
		'build-image: holds packages: write'
	mutant 'the build job logging in to GHCR again (#868)' \
		'      - name: Generate Docker metadata' $'      - uses: docker/login-action@81c6f93d4bc991e510b342a00b419b3bb4efc5c6 # v4.7.0\n        with:\n          registry: ghcr.io\n      - name: Generate Docker metadata' \
		'build-image: logs in to a registry'
	mutant 'the build pushing by digest again, as #680 did (#868)' \
		'          outputs: type=oci,dest=${{ runner.temp }}/release-image.oci.tar' '          outputs: type=image,name=ghcr.io/${{ github.repository }},push-by-digest=true,name-canonical=true,push=true' \
		'build-image: a build step pushes or exports to a registry'
	mutant 'the build job given a packages scope of any kind (#868)' \
		$'  build-image:\n    needs: [validate-tag, test]\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n' \
		$'  build-image:\n    needs: [validate-tag, test]\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      packages: read\n' \
		'build-image: permissions must be exactly contents: read'
	mutant 'the smoke job given a packages scope (#868)' \
		$'  smoke-image:\n    needs: [validate-tag, build-image]\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n' \
		$'  smoke-image:\n    needs: [validate-tag, build-image]\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      packages: read\n' \
		'smoke-image: permissions must be exactly contents: read'
	# The download-artifact pin is READ OUT of the workflow, never spelled here.
	# Dependabot bumps it, and an anchor carrying the SHA turns every bump into
	# a guard failure that looks like a real one: #936 (v8.0.1 -> v8.0.2) failed
	# as "the workflow no longer has the text it mutates" on these two mutants
	# and nothing else. The two share one anchor because their `from` is the
	# same block.
	DL_PIN="$(grep -oE 'actions/download-artifact@[0-9a-f]{40} # v[0-9][0-9.]*' "$WORKFLOW" | head -1)"
	if [ -z "$DL_PIN" ]; then
		echo "could not read the actions/download-artifact pin out of $WORKFLOW" >&2
		exit 1
	fi
	DL_FROM="      - name: Download the archive
        uses: ${DL_PIN}
        with:
          name: release-image-oci
          path: \${{ runner.temp }}/release-image

      # The amd64"
	DL_TO_LOGIN="      - uses: docker/login-action@81c6f93d4bc991e510b342a00b419b3bb4efc5c6 # v4.7.0
        with:
          registry: ghcr.io
      - name: Download the archive
        uses: ${DL_PIN}
        with:
          name: release-image-oci
          path: \${{ runner.temp }}/release-image

      # The amd64"
	DL_TO_GATED="      - name: Download the archive
        if: env.DRY_RUN == 'true'
        uses: ${DL_PIN}
        with:
          name: release-image-oci
          path: \${{ runner.temp }}/release-image

      # The amd64"
	mutant 'the smoke job logging in to GHCR again (#868)' \
		"$DL_FROM" "$DL_TO_LOGIN" \
		'smoke-image: logs in to a registry'
	mutant 'a third job holding packages: write (#680)' \
		$'  github-release:\n    needs: [validate-tag, sidecar-build, publish-docker, publish-sidecar]\n    if: ${{ !cancelled() && needs.validate-tag.result == \'success\' && needs.sidecar-build.result == \'success\' && needs.publish-docker.result == \'success\' && (needs.publish-sidecar.result == \'success\' || (needs.publish-sidecar.result == \'skipped\' && needs.sidecar-build.outputs.released == \'false\' && needs.sidecar-build.outputs.digests == \'\')) }}\n    runs-on: ubuntu-24.04\n    # Creating the release (and its generated notes) is a contents write. The\n    # sidecar artifacts come from this same run, which needs no token scope.\n    permissions:\n      contents: write' \
		$'  github-release:\n    needs: [validate-tag, sidecar-build, publish-docker, publish-sidecar]\n    if: ${{ !cancelled() && needs.validate-tag.result == \'success\' && needs.sidecar-build.result == \'success\' && needs.publish-docker.result == \'success\' && (needs.publish-sidecar.result == \'success\' || (needs.publish-sidecar.result == \'skipped\' && needs.sidecar-build.outputs.released == \'false\' && needs.sidecar-build.outputs.digests == \'\')) }}\n    runs-on: ubuntu-24.04\n    # Creating the release (and its generated notes) is a contents write. The\n    # sidecar artifacts come from this same run, which needs no token scope.\n    permissions:\n      contents: write\n      packages: write' \
		'github-release: holds packages: write'
	mutant 'a docker push from a run: step in the build job (#680)' \
		'      - name: Upload the archive' $'      - run: docker push ghcr.io/vierisid/jarvis:latest\n      - name: Upload the archive' \
		'build-image: writes to a registry from a run: step'
	mutant 'a tag created in the smoke job outside the rehearsal (#680)' \
		'      - name: Remove the image tag and the registry this job started' $'      - run: docker buildx imagetools create -t ghcr.io/o/r:latest "ghcr.io/o/r@$DIGEST"\n      - name: Remove the image tag and the registry this job started' \
		'smoke-image: writes to a registry from a run: step'
	mutant 'a skopeo push from the smoke job outside the rehearsal (#868)' \
		'      - name: Remove the image tag and the registry this job started' $'      - run: skopeo copy oci-archive:x docker://ghcr.io/o/r:latest\n      - name: Remove the image tag and the registry this job started' \
		'smoke-image: writes to a registry from a run: step'
	# One build, cold, attested, into the archive.
	mutant 'a second build of the image, in the job that pushes it (#680)' \
		'      - name: Push the smoked archive by digest and tag it' $'      - uses: docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc # v7.4.0\n        with:\n          push: true\n      - name: Push the smoked archive by digest and tag it' \
		'publish-docker: builds an image'
	mutant 'a rebuild by command line in the smoke job (#680)' \
		'      - name: Smoke-test the image (run it like a user does)' $'      - run: docker buildx build --load -t "$GATE_IMAGE_TAG" .\n      - name: Smoke-test the image (run it like a user does)' \
		'smoke-image: builds an image'
	mutant 'a second build step in build-image, a dry-run twin again (#868)' \
		'      - name: Digest the archive' $'      - uses: docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc # v7.4.0\n        if: env.DRY_RUN == \'true\'\n      - name: Digest the archive' \
		'build-image: has 2 build steps'
	mutant 'the build skipped on a dry run, so the rehearsal builds nothing (#868)' \
		$'        id: build\n        uses: docker/build-push-action' $'        id: build\n        if: env.DRY_RUN != \'true\'\n        uses: docker/build-push-action' \
		'build-image: the build runs under'
	mutant 'the build that ships allowed to fail (#680)' \
		$'        id: build\n' $'        id: build\n        continue-on-error: true\n' \
		'build-image: a build step has continue-on-error'
	mutant 'provenance dropped from the build that ships (#680)' \
		'          provenance: mode=max' '          provenance: false' \
		'build-image: provenance must be mode=max'
	mutant 'the SBOM dropped from the build that ships (#680)' \
		$'          sbom: generator=${{ env.SBOM_GENERATOR }}\n' '' \
		'build-image: sbom must be generator='
	mutant 'the build tagging the image itself (#680 review)' \
		$'          provenance: mode=max\n' $'          provenance: mode=max\n          tags: ghcr.io/vierisid/jarvis:latest\n' \
		'build-image: the build sets tags'
	mutant 'the build exporting to the shared gha cache again (#782)' \
		$'          provenance: mode=max\n' $'          provenance: mode=max\n          cache-to: type=gha,mode=max\n' \
		'build-image: the build sets cache-to'
	mutant 'the github token handed to the build as a secret (#680 review)' \
		$'          provenance: mode=max\n' $'          provenance: mode=max\n          secrets: GIT_AUTH_TOKEN=${{ github.token }}\n' \
		'build-image: build sets secrets'
	mutant 'the build off the checkout, onto the git context and its token (#680 review)' \
		$'          context: .\n          file: ./Dockerfile\n' $'          file: ./Dockerfile\n' \
		'build-image: build builds context undefined'
	mutant 'the build granted an insecure entitlement (#680 review)' \
		$'          provenance: mode=max\n' $'          provenance: mode=max\n          allow: security.insecure\n' \
		'build-image: build sets allow'
	mutant 'the digest output read from the wrong step (#680)' \
		'      digest: ${{ steps.build.outputs.digest }}' '      digest: ${{ steps.meta.outputs.digest }}' \
		'build-image: output digest must be'
	mutant 'the archive digest output taken from the wrong step (#680)' \
		'      archive_sha256: ${{ steps.archive.outputs.sha256 }}' '      archive_sha256: ${{ steps.build.outputs.digest }}' \
		'build-image: output archive_sha256 must be'
	mutant 'a step between the archive digest and its upload (#680)' \
		'      - name: Upload the archive' $'      - run: ls "$RUNNER_TEMP"\n      - name: Upload the archive' \
		'build-image: the archive digest is not taken after the build'
	mutant 'the archive upload skipped on a real run (#868)' \
		$'      - name: Upload the archive\n' $'      - name: Upload the archive\n        if: env.DRY_RUN == \'true\'\n' \
		'build-image: the archive digest or upload runs under a condition'
	mutant 'the archive expiring before a slow approval (#868)' \
		"          retention-days: \${{ env.DRY_RUN == 'true' && 1 || 35 }}" '          retention-days: 1' \
		'build-image: the archive upload must be release-image-oci'
	mutant 'the image run in the build job (#680)' \
		'      - name: Upload the archive' $'      - run: docker run --rm alpine true\n      - name: Upload the archive' \
		'build-image: runs or loads an image'
	mutant 'the push allowed after a failed test gate (#680)' \
		$'  build-image:\n    needs: [validate-tag, test]\n' $'  build-image:\n    needs: [validate-tag, test]\n    if: always()\n' \
		'build-image: can run after a failed gate'
	# smoke-image: the archive, by content, run, and its push rehearsed.
	mutant 'the smoke job pulling the image by name again (#868)' \
		'      - name: Load the image from its archive' $'      - run: docker pull ghcr.io/vierisid/jarvis:latest\n      - name: Load the image from its archive' \
		'smoke-image: pulls an image by name'
	mutant 'the archive load skipped on a real run, as before #868' \
		$'      - name: Load the image from its archive\n' $'      - name: Load the image from its archive\n        if: env.DRY_RUN == \'true\'\n' \
		'smoke-image: the archive load runs under'
	mutant 'the archive download skipped on a real run, as before #868' \
		"$DL_FROM" "$DL_TO_GATED" \
		'smoke-image: the archive load is not right after an unconditional release-image-oci download'
	mutant 'the archive loaded without its content checks (#680)' \
		'          echo "${DIGEST#sha256:}  $(blob "$DIGEST")" | sha256sum -c -' '          true' \
		'smoke-image: the archive load does not check the archive, then the index'
	mutant 'the archive checked against a digest from somewhere else (#680)' \
		$'          ARCHIVE_SHA256: ${{ needs.build-image.outputs.archive_sha256 }}\n        run: |\n          set -euo pipefail\n          export LC_ALL=C\n          [[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "::error::build-image reported no image digest"; exit 1; }\n          [[ "$ARCHIVE_SHA256" =~ ^[0-9a-f]{64}$ ]] || { echo "::error::build-image reported no archive digest"; exit 1; }\n          dir=' \
		$'          ARCHIVE_SHA256: ${{ vars.ARCHIVE_SHA256 }}\n        run: |\n          set -euo pipefail\n          export LC_ALL=C\n          [[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "::error::build-image reported no image digest"; exit 1; }\n          [[ "$ARCHIVE_SHA256" =~ ^[0-9a-f]{64}$ ]] || { echo "::error::build-image reported no archive digest"; exit 1; }\n          dir=' \
		'smoke-image: the archive load does not take DIGEST and ARCHIVE_SHA256'
	mutant 'a step between the archive download and its checks (#680)' \
		'      - name: Load the image from its archive' $'      - run: ls "$RUNNER_TEMP"\n      - name: Load the image from its archive' \
		'smoke-image: the archive load is not right after'
	mutant 'the smoke test switched off on its own (#680)' \
		$'      - name: Smoke-test the image (run it like a user does)\n' $'      - name: Smoke-test the image (run it like a user does)\n        if: env.DRY_RUN == \'true\'\n' \
		'smoke-image: the smoke test can be skipped'
	mutant 'the smoke test run before the image is in place (#680)' \
		'      - name: Load the image from its archive' $'      - run: ./.github/scripts/docker-smoke.sh "$GATE_IMAGE_TAG"\n      - name: Load the image from its archive' \
		'smoke-image: smokes before the image is loaded'
	mutant 'the smoke job not waiting for build-image (#680)' \
		'    needs: [validate-tag, build-image]' '    needs: [validate-tag, test]' \
		'smoke-image: does not list build-image in needs'
	mutant 'the push rehearsal skipped on a real run (#868)' \
		$'      - name: Rehearse the push by digest and the tagging\n' $'      - name: Rehearse the push by digest and the tagging\n        if: env.DRY_RUN == \'true\'\n' \
		'smoke-image: the push rehearsal can be skipped'
	mutant 'the push rehearsal allowed to fail (#868)' \
		$'      - name: Rehearse the push by digest and the tagging\n' $'      - name: Rehearse the push by digest and the tagging\n        continue-on-error: true\n' \
		'smoke-image: the push rehearsal can be skipped or allowed to fail'
	mutant 'the push rehearsal pointed at GHCR (#868)' \
		'          REGISTRY: 127.0.0.1:5000' '          REGISTRY: ghcr.io' \
		'smoke-image: the push rehearsal env must be exactly'
	mutant 'the push rehearsal fed a digest of its own (#868)' \
		$'          REGISTRY: 127.0.0.1:5000\n          DIGEST: ${{ needs.build-image.outputs.digest }}' $'          REGISTRY: 127.0.0.1:5000\n          DIGEST: ${{ vars.REHEARSAL_DIGEST }}' \
		'smoke-image: the push rehearsal env must be exactly'
	mutant 'the push rehearsal running a script other than the publish one (#868)' \
		'        run: *push-release-image' $'        run: |\n          echo pushed' \
		'publish-docker: the rehearsal and the publish run different scripts'
	mutant 'the throwaway registry on every interface (#868)' \
		'-p 127.0.0.1:5000:5000 "$REHEARSAL_REGISTRY_IMAGE"' '-p 5000:5000 "$REHEARSAL_REGISTRY_IMAGE"' \
		'smoke-image: the throwaway registry is not bound to 127.0.0.1:5000 alone'
	mutant 'the throwaway registry by tag alone (#868)' \
		'  REHEARSAL_REGISTRY_IMAGE: registry:3.1.2@sha256:ddf754342cfc8acc51a56d5d0ab6af06826461864460636d8bd5c546dab2a7b8' '  REHEARSAL_REGISTRY_IMAGE: registry:3' \
		'REHEARSAL_REGISTRY_IMAGE is not pinned by tag and digest'
	# publish-docker: after the approval chain, by digest, the rehearsed script.
	mutant 'publish-docker pushing before the approval chain (#680)' \
		'    needs: [validate-tag, build-image, smoke-image, sidecar-build, publish-sidecar, publish-brain]' '    needs: [validate-tag, build-image, smoke-image, sidecar-build, publish-sidecar]' \
		'publish-docker: does not list publish-brain in needs'
	mutant 'publish-docker not waiting for the smoke test (#680)' \
		'    needs: [validate-tag, build-image, smoke-image, sidecar-build, publish-sidecar, publish-brain]' '    needs: [validate-tag, build-image, sidecar-build, publish-sidecar, publish-brain]' \
		'publish-docker: does not list smoke-image in needs'
	mutant 'the push job allowed to run after a failed smoke test (#680)' \
		$'  publish-docker:\n    needs: [validate-tag, build-image, smoke-image, sidecar-build, publish-sidecar, publish-brain]\n    if: ${{ !cancelled() && needs.validate-tag.result == \'success\' && needs.build-image.result == \'success\' && needs.smoke-image.result == \'success\' && ' $'  publish-docker:\n    needs: [validate-tag, build-image, smoke-image, sidecar-build, publish-sidecar, publish-brain]\n    if: ${{ !cancelled() && needs.validate-tag.result == \'success\' && needs.build-image.result == \'success\' && ' \
		'publish-docker: can run after a failed gate'
	mutant 'publish-docker given contents: write as well (#680)' \
		$'    permissions:\n      packages: write\n' $'    permissions:\n      contents: write\n      packages: write\n' \
		'publish-docker: permissions must be exactly packages: write'
	mutant 'a checkout in the push job, which builds nothing (#680)' \
		'      # Only when something will be pushed (#682). skopeo reads the' $'      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n        with:\n          persist-credentials: false\n      # Only when something will be pushed (#682). skopeo reads the' \
		'publish-docker: checks out or sets up a builder'
	mutant 'a builder set up in the push job (#680)' \
		'      # Outside the workspace, though nothing here is checked out. Before the' $'      - uses: docker/setup-buildx-action@f87e5991a6d7451dcb8d9637bfbc97413f497069 # v4.4.1\n      # Outside the workspace, though nothing here is checked out. Before the' \
		'publish-docker: checks out or sets up a builder'
	mutant 'the push step pushing on a dry run (#868)' \
		$'      - name: Push the smoked archive by digest and tag it\n        if: env.DRY_RUN != \'true\'\n' $'      - name: Push the smoked archive by digest and tag it\n' \
		'publish-docker: the push step must run under exactly'
	mutant 'the push step switched off on a real run (#868)' \
		$'      - name: Push the smoked archive by digest and tag it\n        if: env.DRY_RUN != \'true\'\n' $'      - name: Push the smoked archive by digest and tag it\n        if: env.DRY_RUN == \'true\'\n' \
		'publish-docker: the push step must run under exactly'
	mutant 'the push step allowed to fail (#868)' \
		$'      - name: Push the smoked archive by digest and tag it\n        if: env.DRY_RUN != \'true\'\n' $'      - name: Push the smoked archive by digest and tag it\n        if: env.DRY_RUN != \'true\'\n        continue-on-error: true\n' \
		'publish-docker: the push step must run under exactly'
	mutant 'the push sent to a registry other than GHCR (#868)' \
		'          REGISTRY: ghcr.io' '          REGISTRY: ghcr.io.example.com' \
		'publish-docker: the push step env must be exactly'
	mutant 'the push taking its digest from the smoke job (#680)' \
		$'          REGISTRY: ghcr.io\n          DIGEST: ${{ needs.build-image.outputs.digest }}' $'          REGISTRY: ghcr.io\n          DIGEST: ${{ needs.smoke-image.outputs.digest }}' \
		'publish-docker: the push step env must be exactly'
	mutant 'the push reading an archive it never downloaded (#868)' \
		$'      - name: Download the archive\n        if: env.DRY_RUN != \'true\'\n' $'      - name: Download the archive\n        if: env.DRY_RUN == \'true\'\n' \
		'publish-docker: steps must be exactly'
	mutant 'skopeo free to convert, changing the digest (#868)' \
		'skopeo copy --all --preserve-digests --retry-times 3' 'skopeo copy --all --retry-times 3' \
		'publish-docker: skopeo copy must be exactly'
	mutant 'skopeo pushing one platform only (#868)' \
		'skopeo copy --all --preserve-digests --retry-times 3' 'skopeo copy --preserve-digests --retry-times 3' \
		'publish-docker: skopeo copy must be exactly'
	mutant 'skopeo pushing to a tag instead of the digest (#868)' \
		'"docker://${image}@${DIGEST}"' '"docker://${image}:latest"' \
		'publish-docker: skopeo copy must be exactly'
	mutant 'the archive pushed without its check (#868)' \
		$'          echo "${ARCHIVE_SHA256}  ${archive}" | sha256sum -c -\n' $'          true\n' \
		'publish-docker: the push script does not check the archive before skopeo'
	mutant 'the tags created from a tag rather than the pushed digest (#680)' \
		'docker buildx imagetools create "${args[@]}" "${image}@${DIGEST}"' 'docker buildx imagetools create "${args[@]}" "${image}:edge"' \
		'publish-docker: imagetools create does not take its source as'
	mutant 'the tags moved with no read-back first (#680)' \
		'planned="$(docker buildx imagetools create --dry-run "${args[@]}" "${image}@${DIGEST}")"' 'planned="index"' \
		'publish-docker: no imagetools create --dry-run'
	mutant 'the tag check aimed at the push registry, so the rehearsal checks other names (#868)' \
		'          owned="ghcr.io/${GITHUB_REPOSITORY,,}"' '          owned="${REGISTRY}/${GITHUB_REPOSITORY,,}"' \
		'publish-docker: the push script does not derive image from REGISTRY and check tags against ghcr.io'
	mutant 'a second registry write in the push script (#868)' \
		'          args=()' $'          docker push "${image}:latest"\n          args=()' \
		'publish-docker: the push script writes to the registry other than by'
	mutant 'docker manifest push from the smoke job (#868 review)' \
		'      - name: Remove the image tag and the registry this job started' $'      - run: docker manifest push ghcr.io/o/r:latest\n      - name: Remove the image tag and the registry this job started' \
		'smoke-image: writes to a registry from a run: step'
	mutant 'skopeo with a global flag before copy, in the smoke job (#868 review)' \
		'      - name: Remove the image tag and the registry this job started' $'      - run: skopeo --debug copy oci-archive:x docker://ghcr.io/o/r:latest\n      - name: Remove the image tag and the registry this job started' \
		'smoke-image: writes to a registry from a run: step'
	mutant 'docker push behind --config, in the smoke job (#868 review)' \
		'      - name: Remove the image tag and the registry this job started' $'      - run: docker --config /tmp/c push ghcr.io/o/r:latest\n      - name: Remove the image tag and the registry this job started' \
		'smoke-image: writes to a registry from a run: step'
	mutant 'a raw registry API PUT from the build job (#868 review)' \
		'      - name: Upload the archive' $'      - run: curl -fsS -X PUT --data-binary @m.json https://ghcr.io/v2/o/r/manifests/latest\n      - name: Upload the archive' \
		'build-image: writes to a registry from a run: step'
	mutant 'a push action in the smoke job (#868 review)' \
		'      - name: Remove the image tag and the registry this job started' $'      - uses: redhat-actions/push-to-registry@5ed88d269cf581ea9ef6dd6806d01562096bee9c\n      - name: Remove the image tag and the registry this job started' \
		'smoke-image: uses redhat-actions/push-to-registry'
	mutant 'a second registry write after the push step in publish-docker (#868 review)' \
		$'      - name: Dry-run summary\n        if: env.DRY_RUN == \'true\'\n        env:\n          DIGEST:' $'      - run: skopeo --debug copy oci-archive:x docker://ghcr.io/o/r:latest\n      - name: Dry-run summary\n        if: env.DRY_RUN == \'true\'\n        env:\n          DIGEST:' \
		'publish-docker: steps must be exactly'
	mutant 'the credential written before the artifact is unpacked again (#868 review)' \
		$'      - name: Verify the archive\n        if: env.DRY_RUN != \'true\'\n' $'      - name: Log in again\n        uses: docker/login-action@81c6f93d4bc991e510b342a00b419b3bb4efc5c6 # v4.7.0\n      - name: Verify the archive\n        if: env.DRY_RUN != \'true\'\n' \
		'publish-docker: steps must be exactly'
	mutant 'the archive check before the login switched off (#868 review)' \
		$'      - name: Verify the archive\n        if: env.DRY_RUN != \'true\'\n' $'      - name: Verify the archive\n        if: false\n' \
		'publish-docker: steps must be exactly'
	mutant 'the GitHub Release no longer after the image push (#680)' \
		'    needs: [validate-tag, sidecar-build, publish-docker, publish-sidecar]' '    needs: [validate-tag, sidecar-build, publish-brain, publish-sidecar]' \
		'github-release: does not run after publish-docker'
	mutant 'the sidecar build no longer gated on the smoke test (#680)' \
		'    needs: [test, smoke-image]' '    needs: [test, build-image]' \
		'sidecar-build: does not run after smoke-image'
	mutant 'publish-docker no longer after the sidecar publish (#952)' \
		'    needs: [validate-tag, build-image, smoke-image, sidecar-build, publish-sidecar, publish-brain]' '    needs: [validate-tag, build-image, smoke-image, sidecar-build, publish-brain]' \
		'publish-docker: does not run after publish-sidecar'
	# #952: one approval for both publishes. Each mutant puts back one way
	# the two gates came apart, or one way the split could lose atomicity.
	mutant 'pack-brain waiting for the sidecar publish again, serialising the approvals (#952)' \
		$'  pack-brain:\n    needs: [validate-tag, test, smoke-image]' $'  pack-brain:\n    needs: [validate-tag, test, smoke-image, publish-sidecar]' \
		'pack-brain: runs after publish-sidecar, so the brain approval cannot be requested until the sidecar one is given'
	mutant 'publish-brain waiting for the sidecar publish again, serialising the approvals (#952)' \
		$'  publish-brain:\n    needs: [validate-tag, sidecar-build, pack-brain]' $'  publish-brain:\n    needs: [validate-tag, sidecar-build, pack-brain, publish-sidecar]' \
		'publish-brain: runs after publish-sidecar, so the brain approval cannot be requested until the sidecar one is given'
	mutant 'publish-brain no longer after the sidecar build, so brain can publish alone (#952)' \
		$'  publish-brain:\n    needs: [validate-tag, sidecar-build, pack-brain]' $'  publish-brain:\n    needs: [validate-tag, pack-brain]' \
		'publish-brain: does not run after sidecar-build, so brain can reach npm while the sidecar build failed'
	mutant 'the sidecar publish no longer waiting for pack-brain, so the gates come due apart (#952)' \
		$'  publish-sidecar:\n    needs: [validate-tag, sidecar-build, pack-brain]' $'  publish-sidecar:\n    needs: [validate-tag, sidecar-build]' \
		'publish-sidecar and publish-brain wait for different jobs (only publish-sidecar: [], only publish-brain: ["pack-brain"])'
	mutant 'the sidecar build call publishing on its own (#952)' \
		$'      dry_run: ${{ inputs.dry_run == true }}\n      publish: false\n' $'      dry_run: ${{ inputs.dry_run == true }}\n' \
		'sidecar-build: must call ./.github/workflows/sidecar-release.yml with publish: false'
	mutant 'the sidecar build call passing no secrets, as v0.18.0 did' \
		$'    secrets: inherit\n    with:\n      dry_run: ${{ inputs.dry_run == true }}\n      publish: false\n' $'    with:\n      dry_run: ${{ inputs.dry_run == true }}\n      publish: false\n' \
		'sidecar-build: must pass secrets: inherit'
	mutant 'the sidecar build call passing the Apple secrets by name, which a caller cannot read' \
		$'    secrets: inherit\n    with:\n      dry_run: ${{ inputs.dry_run == true }}\n      publish: false\n' $'    secrets:\n      APPLE_CERT_P12: ${{ secrets.APPLE_CERT_P12 }}\n    with:\n      dry_run: ${{ inputs.dry_run == true }}\n      publish: false\n' \
		'sidecar-build: must pass secrets: inherit'
	mutant 'the sidecar publish call inheriting secrets too (#682)' \
		$'    with:\n      dry_run: ${{ inputs.dry_run == true }}\n      publish_only: true\n' $'    secrets: inherit\n    with:\n      dry_run: ${{ inputs.dry_run == true }}\n      publish_only: true\n' \
		'publish-sidecar: must pass no secrets'
	mutant 'the sidecar publish call passing a secret by name (#682)' \
		$'    with:\n      dry_run: ${{ inputs.dry_run == true }}\n      publish_only: true\n' $'    secrets:\n      NPM_TOKEN: ${{ secrets.NPM_TOKEN }}\n    with:\n      dry_run: ${{ inputs.dry_run == true }}\n      publish_only: true\n' \
		'publish-sidecar: must pass no secrets'
	mutant 'the sidecar publish call building again (#952)' \
		$'      publish_only: true\n' '' \
		'publish-sidecar: must call ./.github/workflows/sidecar-release.yml with publish_only: true'
	mutant 'the sidecar publish call checking against digests from another job (#952)' \
		'      digests: ${{ needs.sidecar-build.outputs.digests }}' '      digests: ${{ needs.pack-brain.outputs.sha256 }}' \
		'publish-sidecar: must call ./.github/workflows/sidecar-release.yml with publish_only: true, digests: ${{ needs.sidecar-build.outputs.digests }}'
	mutant 'a job reading the sidecar publish outputs by bracket, without waiting for it (#952 review)' \
		'          SHA256: ${{ needs.pack-brain.outputs.sha256 }}' $'          SHA256: ${{ needs.pack-brain.outputs.sha256 }}\n          SIDECAR_SUMS: ${{ needs[\'publish-sidecar\'].outputs.sums }}' \
		'publish-brain: reads needs.publish-sidecar.outputs but does not list publish-sidecar in needs'
	mutant 'a job reading the sidecar publish outputs by double-quoted bracket (#952 review)' \
		'          SHA256: ${{ needs.pack-brain.outputs.sha256 }}' $'          SHA256: ${{ needs.pack-brain.outputs.sha256 }}\n          SIDECAR_SUMS: ${{ needs["publish-sidecar"].outputs.sums }}' \
		'publish-brain: reads needs.publish-sidecar.outputs but does not list publish-sidecar in needs'
	mutant 'the sidecar publish call given a version from another job (#952 follow-up)' \
		'      version: ${{ needs.sidecar-build.outputs.version }}' '      version: ${{ needs.validate-tag.outputs.version }}' \
		'publish-sidecar: must call ./.github/workflows/sidecar-release.yml with publish_only: true, digests'
	mutant 'the sidecar publish call given no version (#952 follow-up)' \
		$'      version: ${{ needs.sidecar-build.outputs.version }}\n' '' \
		'publish-sidecar: must call ./.github/workflows/sidecar-release.yml with publish_only: true, digests'
	mutant 'github-release reading the sidecar publish outputs without waiting for it (#952)' \
		'    needs: [validate-tag, sidecar-build, publish-docker, publish-sidecar]' '    needs: [validate-tag, sidecar-build, publish-docker]' \
		'github-release: reads needs.publish-sidecar.outputs but does not list publish-sidecar in needs'
	unset MUTANT_MODE
}

# The two scripts on this path, executed verbatim with docker and skopeo
# stubs that record their argv and answer what a registry would. (The same
# scripts ran against Docker 28.0.4, buildx 0.37.1, skopeo 1.13.3 and a real
# registry for #868; these keep their behaviour pinned.)
PUSH="$(yq step publish-docker 'Push the smoked archive by digest and tag it')" || PUSH=""
REHEARSE="$(yq step smoke-image 'Rehearse the push by digest and the tagging')" || REHEARSE=""
LOAD="$(yq step smoke-image 'Load the image from its archive')" || LOAD=""
if [ -z "$PUSH" ] || [ -z "$REHEARSE" ] || [ -z "$LOAD" ]; then
	no "found the publish-docker push step and the smoke-image rehearsal and load steps"
else
	if [ "$PUSH" = "$REHEARSE" ]; then ok "the rehearsal runs the publish script byte for byte"; else no "the rehearsal runs the publish script byte for byte"; fi
	mkdir -p "${WORK}/dbin"
	# docker stub: records each call; `imagetools inspect` answers
	# $STUB_INSPECT; `create --dry-run` prints $STUB_PLANNED (default
	# "index", which hashes to D1); `info` describes the image store named by
	# $STUB_STORE (classic, the default, and containerd as the ubuntu-24.04
	# and ubuntu-26.04 runners reported them; anything else is printed as the
	# info JSON itself; STUB_INFO_FAIL makes it fail); `load -i x` computes the
	# image ID that store would report and `image inspect` returns it, or
	# $STUB_ID when set. Classic: the sha256 of the config named in
	# manifest.json. containerd: the sha256 of the Docker schema 2 manifest
	# containerd v2.2.3 writes (core/images/archive/importer.go) over the
	# config and layers as found in the tar, hashed and sized here, with the
	# layer media type gzip when the bytes start with the gzip magic (real
	# containerd also says gzip for zstd; the step refuses every layer that
	# is not an OCI gzip layer before loading, so that is not modelled). This model, run on the amd64
	# config and layers of run 42868738162, gives the ID that run reported.
	cat >"${WORK}/dbin/docker" <<'EOF'
#!/usr/bin/env bash
printf 'docker %s\n' "$*" >>"$DOCKER_LOG"
if [ "$1 $2 $3" = "buildx imagetools inspect" ]; then printf '%s\n' "$STUB_INSPECT"; exit 0; fi
if [ "$1 $2 $3 $4" = "buildx imagetools create --dry-run" ]; then printf '%s\n' "${STUB_PLANNED-index}"; exit 0; fi
if [ "$1" = info ]; then
	[ -z "${STUB_INFO_FAIL:-}" ] || exit 1
	case "${STUB_STORE:-classic}" in
	classic) printf '%s\n' '{"Driver":"overlay2","DriverStatus":[["Backing Filesystem","extfs"],["Supports d_type","true"],["Using metacopy","false"],["Native Overlay Diff","false"],["userxattr","false"]]}' ;;
	containerd) printf '%s\n' '{"Driver":"overlayfs","DriverStatus":[["driver-type","io.containerd.snapshotter.v1"]]}' ;;
	*) printf '%s\n' "$STUB_STORE" ;;
	esac
	exit 0
fi
if [ "$1" = load ]; then
	t="$(mktemp -d)"
	tar -xf "$3" -C "$t" || exit 1
	cfg="$(jq -r '.[0].Config' "$t/manifest.json")" || exit 1
	if [ "${STUB_STORE:-classic}" = containerd ]; then
		d() { printf '{"mediaType":"%s","digest":"sha256:%s","size":%s}' "$1" "$(sha256sum "$2" | cut -d' ' -f1)" "$(stat -c %s "$2")"; }
		m="{\"schemaVersion\":2,\"mediaType\":\"application/vnd.docker.distribution.manifest.v2+json\",\"config\":$(d application/vnd.docker.container.image.v1+json "$t/$cfg"),\"layers\":["
		sep=""
		while read -r l; do
			if [ "$(head -c2 "$t/$l" | od -An -tx1 | tr -d ' \n')" = 1f8b ]; then mt=application/vnd.docker.image.rootfs.diff.tar.gzip; else mt=application/vnd.docker.image.rootfs.diff.tar; fi
			m+="${sep}$(d "$mt" "$t/$l")"
			sep=,
		done < <(jq -r '.[0].Layers[]' "$t/manifest.json")
		printf 'sha256:%s\n' "$(printf '%s]}' "$m" | sha256sum | cut -d' ' -f1)" >"$DOCKER_STATE"
	else
		printf 'sha256:%s\n' "$(sha256sum "$t/$cfg" | cut -d' ' -f1)" >"$DOCKER_STATE"
	fi
	rm -rf "$t"
	exit 0
fi
if [ "$1 $2" = "image inspect" ]; then
	if [ -n "${STUB_ID:-}" ]; then printf '%s\n' "$STUB_ID"; else cat "$DOCKER_STATE"; fi
	exit 0
fi
exit 0
EOF
	# skopeo stub: records each call, and fails when STUB_SKOPEO_FAIL is set.
	cat >"${WORK}/dbin/skopeo" <<'EOF'
#!/usr/bin/env bash
printf 'skopeo %s\n' "$*" >>"$DOCKER_LOG"
[ -z "${STUB_SKOPEO_FAIL:-}" ]
EOF
	chmod +x "${WORK}/dbin/docker" "${WORK}/dbin/skopeo"
	D1="sha256:$(printf 'index' | sha256sum | cut -d' ' -f1)"
	rm -rf "${WORK}/prt" "${WORK}/ptar" && mkdir -p "${WORK}/prt/release-image" "${WORK}/ptar/blobs/sha256"
	printf 'layout' >"${WORK}/ptar/oci-layout" && printf 'index' >"${WORK}/ptar/index.json"
	tar -cf "${WORK}/prt/release-image/release-image.oci.tar" -C "${WORK}/ptar" oci-layout index.json blobs
	cp "${WORK}/prt/release-image/release-image.oci.tar" "${WORK}/ptar.tar"
	PARC="$(sha256sum "${WORK}/prt/release-image/release-image.oci.tar" | cut -d' ' -f1)"
	# pushrun <want 0|1> <label> <registry> <version> <prerelease> <tags> [digest] [inspect answer]
	pushrun() {
		local want="$1" label="$2"
		: >"${WORK}/docker.log"
		(cd "$WORK" && env -i PATH="${WORK}/dbin:$PATH" DOCKER_LOG="${WORK}/docker.log" GITHUB_REPOSITORY=Vierisid/Jarvis \
			RUNNER_TEMP="${WORK}/prt" ARCHIVE_SHA256="${PUSH_ARC-$PARC}" REGISTRY="$3" \
			VERSION="$4" PRERELEASE="$5" TAGS="$6" DIGEST="${7-$D1}" STUB_INSPECT="${8-\"${7-$D1}\"}" \
			${STUB_PLANNED+STUB_PLANNED="$STUB_PLANNED"} ${STUB_SKOPEO_FAIL+STUB_SKOPEO_FAIL=1} \
			bash -e -c "$PUSH") >"${WORK}/pub.out" 2>&1
		local rc=$?
		if { [ "$want" = 0 ] && [ "$rc" -eq 0 ]; } || { [ "$want" != 0 ] && [ "$rc" -ne 0 ]; }; then
			ok "push script: $label"
		else
			no "push script: $label" "exit ${rc}: $(cat "${WORK}/pub.out")
calls: $(cat "${WORK}/docker.log")"
		fi
	}
	# writes: the registry writes the last run made (skopeo copy and tag creation).
	writes() { grep -cE '^(skopeo copy|docker buildx imagetools create -t)' "${WORK}/docker.log"; }
	I=ghcr.io/vierisid/jarvis
	REL_TAGS="$(printf '%s\n' "$I:1.2.3" "$I:1.2" "$I:latest")"
	pushrun 0 "pushes and tags a release on GHCR" ghcr.io 1.2.3 false "$REL_TAGS"
	if [ "$(sed -n 2p "${WORK}/docker.log")" = "skopeo copy --all --preserve-digests --retry-times 3 oci-archive:${WORK}/prt/release-image/release-image.oci.tar docker://$I@$D1" ] &&
		[ "$(sed -n 3p "${WORK}/docker.log")" = "docker buildx imagetools create --dry-run -t $I:1.2.3 -t $I:1.2 -t $I:latest $I@$D1" ] &&
		[ "$(sed -n 4p "${WORK}/docker.log")" = "docker buildx imagetools create -t $I:1.2.3 -t $I:1.2 -t $I:latest $I@$D1" ] &&
		[ "$(grep -c '^docker buildx imagetools inspect' "${WORK}/docker.log")" = 3 ]; then
		ok "push script: pushes the archive to ${I}@<digest>, reads it back, creates exactly the three tags from it, then checks each one"
	else
		no "push script: pushes the archive by digest, reads it back, creates the three tags, then checks each one" "$(cat "${WORK}/docker.log")"
	fi
	# What metadata-action really emits for a release: latest TWICE, once
	# from the semver flavor and once from the raw latest rule (the v0.15.0
	# publish-docker log, run 36728949586, lists ghcr.io/vierisid/jarvis:latest
	# on two lines). The tag set is what counts, and each tag is created once.
	pushrun 0 "accepts the tags metadata-action emits for a release, latest listed twice" ghcr.io 1.2.3 false "$(printf '%s\n' "$I:1.2.3" "$I:1.2" "$I:latest" "$I:latest")"
	if [ "$(sed -n 4p "${WORK}/docker.log")" = "docker buildx imagetools create -t $I:1.2.3 -t $I:1.2 -t $I:latest $I@$D1" ]; then
		ok "push script: creates each of those tags once"
	else
		no "push script: creates each of those tags once" "$(cat "${WORK}/docker.log")"
	fi
	# The rehearsal: the same GHCR tag names checked, written to loopback.
	R=127.0.0.1:5000/vierisid/jarvis
	pushrun 0 "rehearses on loopback: checks the GHCR tag names, writes only to the loopback registry" 127.0.0.1:5000 1.2.3 false "$REL_TAGS"
	if [ "$(sed -n 2p "${WORK}/docker.log")" = "skopeo copy --all --preserve-digests --retry-times 3 oci-archive:${WORK}/prt/release-image/release-image.oci.tar docker://$R@$D1" ] &&
		[ "$(sed -n 4p "${WORK}/docker.log")" = "docker buildx imagetools create -t $R:1.2.3 -t $R:1.2 -t $R:latest $R@$D1" ] &&
		! grep -q 'ghcr\.io' "${WORK}/docker.log"; then
		ok "push script: the rehearsal names nothing on ghcr.io"
	else
		no "push script: the rehearsal names nothing on ghcr.io" "$(cat "${WORK}/docker.log")"
	fi
	pushrun 1 "refuses loopback tag names, so a rehearsal checks what a release would" 127.0.0.1:5000 1.2.3 false "$(printf '%s\n' "$R:1.2.3" "$R:1.2" "$R:latest")"
	pushrun 0 "tags a prerelease with its version only" ghcr.io 1.2.3-rc.1 true "$I:1.2.3-rc.1"
	pushrun 1 "refuses latest on a prerelease" ghcr.io 1.2.3-rc.1 true "$(printf '%s\n' "$I:1.2.3-rc.1" "$I:latest")"
	if [ "$(writes)" = 0 ]; then ok "push script: pushes nothing when the tags are wrong"; else no "push script: pushes nothing when the tags are wrong" "$(cat "${WORK}/docker.log")"; fi
	pushrun 1 "refuses a tag on another image" ghcr.io 1.2.3 false "$(printf '%s\n' "$I:1.2.3" "$I:1.2" "ghcr.io/evil/jarvis:latest")"
	pushrun 1 "refuses a missing tag" ghcr.io 1.2.3 false "$(printf '%s\n' "$I:1.2.3" "$I:1.2")"
	pushrun 1 "refuses an empty digest" ghcr.io 1.2.3 false "$REL_TAGS" ""
	if [ ! -s "${WORK}/docker.log" ]; then ok "push script: nothing reaches docker or skopeo once the digest is refused"; else no "push script: nothing reaches docker or skopeo once the digest is refused" "$(cat "${WORK}/docker.log")"; fi
	pushrun 1 "refuses a digest that is not sha256" ghcr.io 1.2.3 false "$REL_TAGS" "sha256:abc"
	PUSH_ARC="" pushrun 1 "refuses an empty archive digest" ghcr.io 1.2.3 false "$REL_TAGS"
	PUSH_ARC="$(printf 'other' | sha256sum | cut -d' ' -f1)" pushrun 1 "refuses an archive other than the one build-image hashed" ghcr.io 1.2.3 false "$REL_TAGS"
	if [ ! -s "${WORK}/docker.log" ]; then ok "push script: nothing is pushed from a refused archive"; else no "push script: nothing is pushed from a refused archive" "$(cat "${WORK}/docker.log")"; fi
	STUB_SKOPEO_FAIL=1 pushrun 1 "stops when skopeo cannot push by that digest" ghcr.io 1.2.3 false "$REL_TAGS"
	if ! grep -q '^docker buildx imagetools create' "${WORK}/docker.log"; then ok "push script: no tag is attempted after a failed push"; else no "push script: no tag is attempted after a failed push" "$(cat "${WORK}/docker.log")"; fi
	# The archive entry allowlist, against real tar files.
	mkdir -p "${WORK}/tarx/blobs/sha256" && printf x >"${WORK}/tarx/oci-layout" && printf x >"${WORK}/tarx/index.json"
	printf b >"${WORK}/tarx/blobs/sha256/$(printf b | sha256sum | cut -d' ' -f1)"
	tar -cf "${WORK}/prt/release-image/release-image.oci.tar" -C "${WORK}/tarx" oci-layout index.json blobs
	PUSH_ARC="$(sha256sum "${WORK}/prt/release-image/release-image.oci.tar" | cut -d' ' -f1)" pushrun 0 "accepts an archive of only OCI layout entries" ghcr.io 1.2.3 false "$REL_TAGS"
	ln -s /home "${WORK}/tarx/blobs/sha256/$(printf c | sha256sum | cut -d' ' -f1)"
	tar -cf "${WORK}/prt/release-image/release-image.oci.tar" -C "${WORK}/tarx" oci-layout index.json blobs
	PUSH_ARC="$(sha256sum "${WORK}/prt/release-image/release-image.oci.tar" | cut -d' ' -f1)" pushrun 1 "refuses an archive holding a symlink" ghcr.io 1.2.3 false "$REL_TAGS"
	if [ "$(writes)" = 0 ]; then ok "push script: nothing is pushed from an archive holding a symlink"; else no "push script: nothing is pushed from an archive holding a symlink" "$(cat "${WORK}/docker.log")"; fi
	rm "${WORK}/tarx/blobs/sha256/$(printf c | sha256sum | cut -d' ' -f1)" && printf e >"${WORK}/tarx/evil"
	tar -cf "${WORK}/prt/release-image/release-image.oci.tar" -C "${WORK}/tarx" oci-layout index.json blobs evil
	PUSH_ARC="$(sha256sum "${WORK}/prt/release-image/release-image.oci.tar" | cut -d' ' -f1)" pushrun 1 "refuses an archive holding a file outside the OCI layout" ghcr.io 1.2.3 false "$REL_TAGS"
	# The bad entry first, then more than 64 KiB of valid names behind it:
	# a check that pipes into grep -q under pipefail passes these (#868
	# re-review), so each must still be refused.
	rm -rf "${WORK}/tarbig" && mkdir -p "${WORK}/tarbig/blobs/sha256" && printf x >"${WORK}/tarbig/oci-layout" && printf x >"${WORK}/tarbig/index.json"
	for i in $(seq 1 1500); do : >"${WORK}/tarbig/blobs/sha256/$(printf '%064d' "$i")"; done
	ls "${WORK}/tarbig/blobs/sha256" | sed 's#^#blobs/sha256/#' >"${WORK}/tarbig.list"
	printf e >"${WORK}/tarbig/notallowed"
	tar -cf "${WORK}/prt/release-image/release-image.oci.tar" -C "${WORK}/tarbig" notallowed oci-layout index.json -T "${WORK}/tarbig.list"
	tar -tf "${WORK}/prt/release-image/release-image.oci.tar" | wc -c >"${WORK}/tarbig.size"
	PUSH_ARC="$(sha256sum "${WORK}/prt/release-image/release-image.oci.tar" | cut -d' ' -f1)" pushrun 1 "refuses a stray file listed first, ahead of $(cat "${WORK}/tarbig.size") bytes of valid names" ghcr.io 1.2.3 false "$REL_TAGS"
	rm "${WORK}/tarbig/notallowed" && ln -s /home "${WORK}/tarbig/blobs/sha256/$(printf '%064d' 0)"
	tar -cf "${WORK}/prt/release-image/release-image.oci.tar" -C "${WORK}/tarbig" "blobs/sha256/$(printf '%064d' 0)" oci-layout index.json -T "${WORK}/tarbig.list"
	PUSH_ARC="$(sha256sum "${WORK}/prt/release-image/release-image.oci.tar" | cut -d' ' -f1)" pushrun 1 "refuses a symlink listed first, ahead of thousands of valid entries" ghcr.io 1.2.3 false "$REL_TAGS"
	if [ "$(writes)" = 0 ]; then ok "push script: nothing is pushed from either"; else no "push script: nothing is pushed from either" "$(cat "${WORK}/docker.log")"; fi
	rm -rf "${WORK}/tarbig" "${WORK}/tarbig.list" "${WORK}/tarbig.size"
	cp "${WORK}/ptar.tar" "${WORK}/prt/release-image/release-image.oci.tar"
	rm -rf "${WORK}/tarx"
	pushrun 1 "refuses a tag that came out pointing elsewhere" ghcr.io 1.2.3 false "$REL_TAGS" "$D1" "\"sha256:$(printf 'other' | sha256sum | cut -d' ' -f1)\""
	STUB_PLANNED='{"re-serialised":true}' pushrun 1 "refuses before tagging when the index read back is not the archive one" ghcr.io 1.2.3 false "$REL_TAGS"
	if [ "$(grep -c '^docker buildx imagetools create -t' "${WORK}/docker.log")" = 0 ]; then
		ok "push script: moves no tag when the index read back is not the archive one"
	else
		no "push script: moves no tag when the index read back is not the archive one" "$(cat "${WORK}/docker.log")"
	fi

	# The archive load, against a hand-built two-platform OCI layout, its
	# config and layers named with media type and size as buildkit writes
	# them, and its two layers real gzip streams.
	# make_layout [amd64 count] [layer digest] [layer media type] [config
	# size suffix, e.g. ".0", written after the config size]: writes
	# ${WORK}/oci/release-image.oci.tar and sets IDX (the index digest), MAN
	# (the amd64 manifest digest), CFG (the amd64 config digest), ARC (the
	# archive sha256).
	make_layout() {
		local n="${1:-1}" L="${WORK}/oci/l" lmt="${3:-application/vnd.oci.image.layer.v1.tar+gzip}" sfx="${4:-}"
		rm -rf "${WORK}/oci" && mkdir -p "$L/blobs/sha256"
		putf() { local h; h="$(sha256sum "$1" | cut -d' ' -f1)"; mv "$1" "$L/blobs/sha256/$h"; printf 'sha256:%s' "$h"; }
		put() { printf '%s' "$1" >"${WORK}/oci/blob" && putf "${WORK}/oci/blob"; }
		size() { stat -c %s "$L/blobs/sha256/${1#sha256:}"; }
		local layer layer2 cfg man arm i entries=""
		printf 'layer bytes' | gzip -n >"${WORK}/oci/blob" && layer2="$(putf "${WORK}/oci/blob")"
		if [ -n "${2:-}" ]; then layer="$2"; else printf 'more layer bytes' | gzip -n >"${WORK}/oci/blob" && layer="$(putf "${WORK}/oci/blob")"; fi
		cfg="$(put '{"architecture":"amd64","os":"linux","rootfs":{"type":"layers","diff_ids":[]}}')"
		man="$(put "{\"schemaVersion\":2,\"mediaType\":\"application/vnd.oci.image.manifest.v1+json\",\"config\":{\"mediaType\":\"application/vnd.oci.image.config.v1+json\",\"digest\":\"$cfg\",\"size\":$(size "$cfg")${sfx}},\"layers\":[{\"mediaType\":\"application/vnd.oci.image.layer.v1.tar+gzip\",\"digest\":\"$layer2\",\"size\":$(size "$layer2")},{\"mediaType\":\"$lmt\",\"digest\":\"$layer\",\"size\":$(size "$layer" 2>/dev/null || echo 0)}]}")"
		arm="$(put "{\"schemaVersion\":2,\"config\":{\"digest\":\"$cfg\"},\"layers\":[]}")"
		for i in $(seq 1 "$n"); do entries+="{\"digest\":\"$man\",\"platform\":{\"os\":\"linux\",\"architecture\":\"amd64\"}},"; done
		IDX="$(put "{\"schemaVersion\":2,\"manifests\":[${entries}{\"digest\":\"$arm\",\"platform\":{\"os\":\"linux\",\"architecture\":\"arm64\"}}]}")"
		CFG="$cfg" MAN="$man"
		printf '{"manifests":[{"digest":"%s"}]}' "$IDX" >"$L/index.json"
		tar -cf "${WORK}/oci/release-image.oci.tar" -C "$L" index.json blobs
		ARC="$(sha256sum "${WORK}/oci/release-image.oci.tar" | cut -d' ' -f1)"
	}
	# run_load <want 0|1> <label> [STUB_ID]
	run_load() {
		local want="$1" label="$2"
		rm -rf "${WORK}/rt" && mkdir -p "${WORK}/rt/release-image"
		cp "${WORK}/oci/release-image.oci.tar" "${WORK}/rt/release-image/"
		: >"${WORK}/docker.log"
		: >"${WORK}/docker.state"
		(cd "$WORK" && env -i PATH="${WORK}/dbin:$PATH" DOCKER_LOG="${WORK}/docker.log" DOCKER_STATE="${WORK}/docker.state" \
			RUNNER_TEMP="${WORK}/rt" DIGEST="$IDX" ARCHIVE_SHA256="$ARC" GATE_IMAGE_TAG=jarvis:gate STUB_ID="${3:-}" \
			${STUB_STORE+STUB_STORE="$STUB_STORE"} ${STUB_INFO_FAIL+STUB_INFO_FAIL=1} \
			bash -e -c "${LOAD_UNDER_TEST-$LOAD}") >"${WORK}/load.out" 2>&1
		local rc=$?
		if { [ "$want" = 0 ] && [ "$rc" -eq 0 ]; } || { [ "$want" != 0 ] && [ "$rc" -ne 0 ]; }; then
			[ -n "${LOAD_QUIET:-}" ] || ok "smoke-image load: $label"
		else
			LOAD_MISSES=$((LOAD_MISSES + 1))
			[ -n "${LOAD_QUIET:-}" ] || no "smoke-image load: $label" "exit ${rc}: $(cat "${WORK}/load.out")"
		fi
	}
	LOAD_MISSES=0
	make_layout
	run_load 0 "loads the amd64 image of the reported index"
	if grep -q '^docker load -i ' "${WORK}/docker.log" && [ "$(cat "${WORK}/docker.state")" = "$CFG" ]; then
		ok "smoke-image load: what reaches docker load is exactly the amd64 config of that index"
	else
		no "smoke-image load: what reaches docker load is exactly the amd64 config of that index" "$(cat "${WORK}/docker.log")"
	fi
	# The rehearsal after it reads the archive, so the load must leave it.
	if cmp -s "${WORK}/oci/release-image.oci.tar" "${WORK}/rt/release-image/release-image.oci.tar"; then
		ok "smoke-image load: leaves the archive in place for the push rehearsal"
	else
		no "smoke-image load: leaves the archive in place for the push rehearsal"
	fi
	make_layout
	ARC="$(printf 'other' | sha256sum | cut -d' ' -f1)"
	run_load 1 "refuses an archive other than the one build-image hashed"
	if ! grep -q '^docker load' "${WORK}/docker.log"; then ok "smoke-image load: nothing is loaded from a refused archive"; else no "smoke-image load: nothing is loaded from a refused archive"; fi
	make_layout
	IDX="sha256:$(printf 'not the index' | sha256sum | cut -d' ' -f1)"
	run_load 1 "refuses an archive without the reported index"
	make_layout 2
	run_load 1 "refuses an index with two amd64 images"
	make_layout
	run_load 1 "refuses a loaded image that is not the amd64 config" "sha256:$(printf 'x' | sha256sum | cut -d' ' -f1)"
	make_layout
	ARC=""
	run_load 1 "refuses an empty archive digest"
	# A tampered blob inside an archive whose outer digest was recomputed to
	# match: the archive check passes, the content checks must not.
	make_layout
	m_blob="$(find "${WORK}/oci/l/blobs/sha256" -type f -exec grep -l '"layers":\[{' {} +)"
	printf '%s' '{"schemaVersion":2,"config":{"digest":"sha256:0000000000000000000000000000000000000000000000000000000000000000"},"layers":[]}' >"$m_blob"
	tar -cf "${WORK}/oci/release-image.oci.tar" -C "${WORK}/oci/l" index.json blobs
	ARC="$(sha256sum "${WORK}/oci/release-image.oci.tar" | cut -d' ' -f1)"
	run_load 1 "refuses a manifest blob swapped inside a re-hashed archive"
	# A layer named by a path rather than a digest, which resolves to a file
	# that exists in the layout: only the digest-format check stops it.
	make_layout 1 'sha256:../../index.json'
	run_load 1 "refuses a manifest whose layer is a path, not a digest"
	if grep -qF "names a config or layer that is not a sha256 digest" "${WORK}/load.out"; then
		ok "smoke-image load: says why it refused the path"
	else
		no "smoke-image load: says why it refused the path" "$(cat "${WORK}/load.out")"
	fi
	# A stray entry first, ahead of more than 64 KiB of valid names, refused
	# before this job unpacks anything (#868 review).
	make_layout
	for i in $(seq 1 1500); do : >"${WORK}/oci/l/blobs/sha256/$(printf '%064d' "$i")"; done
	printf e >"${WORK}/oci/l/zz-stray"
	(cd "${WORK}/oci/l" && tar -cf "${WORK}/oci/release-image.oci.tar" zz-stray index.json blobs)
	ARC="$(sha256sum "${WORK}/oci/release-image.oci.tar" | cut -d' ' -f1)"
	run_load 1 "refuses a stray entry listed first, ahead of thousands of valid ones"
	if [ ! -d "${WORK}/rt/release-image/layout" ]; then ok "smoke-image load: unpacks nothing from that archive"; else no "smoke-image load: unpacks nothing from that archive"; fi

	# The image store decides which ID docker load reports, so the step reads
	# it and expects exactly one ID per store (run 42868738162, where
	# ubuntu-latest became ubuntu-26.04 with the containerd image store; the
	# release jobs are pinned to ubuntu-24.04 since, and both stores stay
	# covered for when that pin moves).
	# store_cases: every case below, counting misses in LOAD_MISSES; the
	# mutants after it run the same cases against a broken step.
	loaded() { grep -q '^docker load' "${WORK}/docker.log"; }
	store_cases() {
		local cid
		# The ID the containerd store reports for make_layout, from the stub
		# model of containerd, independent of the step under test.
		make_layout
		rm -rf "${WORK}/cm" && mkdir -p "${WORK}/cm/x" && tar -xf "${WORK}/oci/release-image.oci.tar" -C "${WORK}/cm/x"
		jq -c '[{Config: ("blobs/sha256/" + (.config.digest | ltrimstr("sha256:"))), Layers: [.layers[].digest | "blobs/sha256/" + ltrimstr("sha256:")]}]' \
			"${WORK}/cm/x/blobs/sha256/${MAN#sha256:}" >"${WORK}/cm/x/manifest.json"
		tar -cf "${WORK}/cm/a.tar" -C "${WORK}/cm/x" manifest.json blobs
		: >"${WORK}/docker.state"
		env -i PATH="${WORK}/dbin:$PATH" DOCKER_LOG="${WORK}/cm/log" DOCKER_STATE="${WORK}/docker.state" STUB_STORE=containerd docker load -i "${WORK}/cm/a.tar"
		cid="$(cat "${WORK}/docker.state")"
		[[ "$cid" =~ ^sha256:[0-9a-f]{64}$ ]] && [ "$cid" != "$CFG" ] && [ "$cid" != "$MAN" ] || LOAD_MISSES=$((LOAD_MISSES + 1))
		# classic: the config digest and nothing else.
		run_load 0 "classic image store: loads when the ID is the amd64 config"
		[ "$(cat "${WORK}/docker.state")" = "$CFG" ] || LOAD_MISSES=$((LOAD_MISSES + 1))
		run_load 1 "classic image store: refuses the amd64 manifest digest as the ID" "$MAN"
		run_load 1 "classic image store: refuses the ID the containerd store would report" "$cid"
		run_load 1 "classic image store: refuses an arbitrary ID" "sha256:$(printf 'y' | sha256sum | cut -d' ' -f1)"
		# containerd: the digest of the manifest docker load writes, and
		# nothing else, not even the OCI manifest it came from.
		STUB_STORE=containerd run_load 0 "containerd image store: loads when the ID is the manifest docker load writes over the config and layers"
		[ "$(cat "${WORK}/docker.state")" = "$cid" ] || LOAD_MISSES=$((LOAD_MISSES + 1))
		STUB_STORE=containerd run_load 1 "containerd image store: refuses the amd64 config digest as the ID" "$CFG"
		STUB_STORE=containerd run_load 1 "containerd image store: refuses the amd64 OCI manifest digest as the ID" "$MAN"
		STUB_STORE=containerd run_load 1 "containerd image store: refuses an arbitrary ID" "sha256:$(printf 'y' | sha256sum | cut -d' ' -f1)"
		# A layer the rebuilt manifest cannot describe: refused before loading.
		make_layout 1 "" application/vnd.oci.image.layer.v1.tar
		STUB_STORE=containerd run_load 1 "containerd image store: refuses an amd64 layer that is not an OCI gzip layer"
		! loaded || LOAD_MISSES=$((LOAD_MISSES + 1))
		# Bytes under a checked name that do not hash to it: the ID must not
		# follow them. The config on both stores, a layer on containerd (the
		# classic stub hashes only the config).
		make_layout
		printf 'not the config' >"${WORK}/oci/l/blobs/sha256/${CFG#sha256:}"
		tar -cf "${WORK}/oci/release-image.oci.tar" -C "${WORK}/oci/l" index.json blobs
		ARC="$(sha256sum "${WORK}/oci/release-image.oci.tar" | cut -d' ' -f1)"
		run_load 1 "classic image store: refuses a config blob whose bytes are not its digest"
		STUB_STORE=containerd run_load 1 "containerd image store: refuses a config blob whose bytes are not its digest"
		make_layout
		jq -r '.layers[0].digest' "${WORK}/oci/l/blobs/sha256/${MAN#sha256:}" >"${WORK}/oci/ld"
		printf 'not the layer' | gzip -n >"${WORK}/oci/l/blobs/sha256/$(sed 's/^sha256://' "${WORK}/oci/ld")"
		tar -cf "${WORK}/oci/release-image.oci.tar" -C "${WORK}/oci/l" index.json blobs
		ARC="$(sha256sum "${WORK}/oci/release-image.oci.tar" | cut -d' ' -f1)"
		STUB_STORE=containerd run_load 1 "containerd image store: refuses a layer blob whose bytes are not its digest"
		# A size Go would print differently from the manifest (12419.0 for
		# 12419): refused before loading, saying why.
		make_layout 1 "" "" .0
		STUB_STORE=containerd run_load 1 "containerd image store: refuses a manifest size not written as a whole number"
		! loaded || LOAD_MISSES=$((LOAD_MISSES + 1))
		grep -qF 'cannot rebuild the manifest the containerd image store writes' "${WORK}/load.out" || LOAD_MISSES=$((LOAD_MISSES + 1))
		# Unknown stores: refused before anything is loaded.
		make_layout
		STUB_STORE='{"Driver":"vfs","DriverStatus":[]}' run_load 1 "refuses an image store it does not know (vfs)"
		! loaded || LOAD_MISSES=$((LOAD_MISSES + 1))
		grep -qF 'an image store this step does not know' "${WORK}/load.out" || LOAD_MISSES=$((LOAD_MISSES + 1))
		STUB_STORE='{"Driver":"overlay2","DriverStatus":[["driver-type","io.containerd.snapshotter.v2"]]}' run_load 1 "refuses a containerd snapshotter it does not know"
		! loaded || LOAD_MISSES=$((LOAD_MISSES + 1))
		STUB_STORE='{"Driver":"overlayfs","DriverStatus":[["driver-type","io.containerd.snapshotter.v1"],["driver-type","io.containerd.snapshotter.v1"]]}' run_load 1 "refuses a store that names its driver type twice"
		! loaded || LOAD_MISSES=$((LOAD_MISSES + 1))
		STUB_STORE='{"Driver":"overlay2"}' run_load 0 "classic image store: an overlay2 store with no driver status is classic"
		STUB_STORE='{}' run_load 1 "refuses a docker info that names no storage driver"
		! loaded || LOAD_MISSES=$((LOAD_MISSES + 1))
		STUB_INFO_FAIL=1 run_load 1 "refuses when docker info fails"
		! loaded || LOAD_MISSES=$((LOAD_MISSES + 1))
		# Known answer: the amd64 manifest of run 42868738162 (config, then
		# 25 gzip layers, by digest and size), whose image docker load on the
		# containerd store reported as sha256:afb8de5a... . The blobs are
		# empty stand-ins; only the manifest feeds the expected ID.
		local L="${WORK}/oci/l" h sz first=1 cfgj="" layj="" sep=""
		rm -rf "${WORK}/oci" && mkdir -p "$L/blobs/sha256"
		while read -r h sz; do
			: >"$L/blobs/sha256/$h"
			if [ -n "$first" ]; then cfgj="{\"mediaType\":\"application/vnd.oci.image.config.v1+json\",\"digest\":\"sha256:$h\",\"size\":$sz}"; first=""
			else layj+="${sep}{\"mediaType\":\"application/vnd.oci.image.layer.v1.tar+gzip\",\"digest\":\"sha256:$h\",\"size\":$sz}"; sep=,; fi
		done <<'PAIRS'
213d3556649158fe55ef527359ac0a514c75e56403539725f3781ef2acf5a3f6 12419
6310eb16bf4251731feab01e8f633bf5e2d75a657ccad97f420b1f83cce457be 29792658
68118f7307e010844e88d59ee86e6990ae73a396844d67da97ef3627f7495d71 4186156
16e7fb4da3c26d8c4d5f89c329dd3f390b6444c27f60be3885c26293bce7c5e2 296
15b06cb96287ed866730cfff572ae8a9a01c7e33389206e7752b08dc5883d099 37456727
05d1665ddfbafecceb6ba59648b7b82c8c85be12ba83da09240d05938b6a4039 184
47ce961b691020289f5cb2621ee6938c0b92b9b90c863131639c2c6178dc3374 3402
b47b60e8766aff7bd7624aa35f6931c6be5fb2094c0ad3a6691f3cef0e1267b7 138
3682124fb008b1bed3513eca4402f024a6cb717f9b6cd3abc471c91e0e643356 50055493
0b529c179722969831bee6a9502ea7f60a1d437a29dadb10ca4c0a135034648a 93
65ec3a4c632f5fea82fb29b04fdb83312c80216e808bec873c24ffd721346cb5 79019806
752f25404d0e74b7e2cee91a029b085a53de83a92bbf017faf0b3ea97cc999bd 8796260
16b7f48981dd848f5e7283ec00aa8abcbc5366d46566fdb1cb8e57a923ff0714 10634
011da9863088376cfddef918f6b6a700735b768a5a09b13ac5eadac1dacace60 18373
78ba78fbdeb63cadebbb32c8c7093bf9001f5362083399d1ea278eb1c8639365 1839372
228fd82a6798575085f463ddcf5b5bf47145efb02c21c20d04217e28c868aab3 13609251
c2e5acf14393ef1d936eae7b2080bf9ff8e36f808c3e9bd3471892a76c8ddd60 1656
55eae5f89e90591fe563610cd9a4cff857121f1b91598ec0942ff1946448c3df 522
54dc31a68967c3ce14d2466b40253098cc8a96feb7578d8d65a6df26c7057724 73886
f05ee2af82baf596ed862e4b233787528e9e4eb2ec06936c46be974cb76d72f9 1686434
6c86ce7b6bfe1da3a53c479c8a9646945759ba897a3989775f14d8f9c0acdafd 5664746
198fc3ebfce1f741010be5ac660a2398f24f9a22486bdf3d411cadfb4a0db0f3 569880
f9de306978f686c3f1f3d12440795499bb3fb720ad41a7325de65edacd173e80 177
d15caf5ee277eb69562f179c13cbc1f872629fe98b06003ca874c02456961d8e 1163
3b950ffa57b51e662398918b57c7949b31177ed7d1a40bcf6ccf7b6da7ec61f5 179
4f4fb700ef54461cfa02571ae0db9a0dc1e0cdb5577484a6d75e68dc38e8acc1 32
PAIRS
		printf '{"schemaVersion":2,"mediaType":"application/vnd.oci.image.manifest.v1+json","config":%s,"layers":[%s]}' "$cfgj" "$layj" >"${WORK}/oci/m"
		MAN="sha256:$(sha256sum "${WORK}/oci/m" | cut -d' ' -f1)" && mv "${WORK}/oci/m" "$L/blobs/sha256/${MAN#sha256:}"
		printf '{"schemaVersion":2,"manifests":[{"digest":"%s","platform":{"os":"linux","architecture":"amd64"}}]}' "$MAN" >"${WORK}/oci/i"
		IDX="sha256:$(sha256sum "${WORK}/oci/i" | cut -d' ' -f1)" && mv "${WORK}/oci/i" "$L/blobs/sha256/${IDX#sha256:}"
		printf '{"manifests":[{"digest":"%s"}]}' "$IDX" >"$L/index.json"
		tar -cf "${WORK}/oci/release-image.oci.tar" -C "$L" index.json blobs
		ARC="$(sha256sum "${WORK}/oci/release-image.oci.tar" | cut -d' ' -f1)"
		STUB_STORE=containerd run_load 0 "containerd image store: accepts the ID Docker 29.4.2 reported for the amd64 image of run 42868738162" \
			sha256:afb8de5a1f268b5a92852ee144885382931e337c0d75485dd2c468fe5e408fa3
		STUB_STORE=containerd run_load 1 "containerd image store: refuses that run config digest as the ID" \
			sha256:213d3556649158fe55ef527359ac0a514c75e56403539725f3781ef2acf5a3f6
		run_load 1 "classic image store: refuses that run containerd ID" \
			sha256:afb8de5a1f268b5a92852ee144885382931e337c0d75485dd2c468fe5e408fa3
	}
	LOAD_MISSES=0
	store_cases
	if [ "$LOAD_MISSES" = 0 ]; then ok "smoke-image load: the side checks of the image store cases hold"; else no "smoke-image load: the side checks of the image store cases hold" "${LOAD_MISSES} missed"; fi
	# Mutants of the step: each must make at least one case above miss, or
	# the cases do not pin the rule it breaks.
	# load_mutant <label> <from> <to> [<from> <to>]...
	load_mutant() {
		local label="$1" m="$LOAD"
		shift
		while [ "$#" -ge 2 ]; do
			if [[ "$m" != *"$1"* ]]; then no "smoke-image load mutant applies: ${label}" "anchor not found: ${1}"; return; fi
			m="${m/"$1"/"$2"}"
			shift 2
		done
		LOAD_MISSES=0
		LOAD_UNDER_TEST="$m" LOAD_QUIET=1 store_cases
		if [ "$LOAD_MISSES" -gt 0 ]; then ok "smoke-image load: a step that ${label} is caught"; else no "smoke-image load: a step that ${label} is caught"; fi
	}
	load_mutant 'compares the manifest, not the config, on the classic store' \
		'classic) want="$config" ;;' 'classic) want="$manifest" ;;'
	load_mutant 'compares the config on the containerd store' \
		$'want="sha256:$(sha256sum <"${dir}/docker-manifest.json" | cut -d\x27 \x27 -f1)"' 'want="$config"'
	load_mutant 'compares the OCI manifest digest on the containerd store' \
		$'want="sha256:$(sha256sum <"${dir}/docker-manifest.json" | cut -d\x27 \x27 -f1)"' 'want="$manifest"'
	load_mutant 'treats an unknown store as classic' \
		'elif $t == [] and .Driver == "overlay2" then "classic"' 'elif true then "classic"'
	load_mutant 'treats any driver type as containerd' \
		'if $t == ["io.containerd.snapshotter.v1"] then "containerd"' 'if ($t | length) > 0 then "containerd"'
	load_mutant 'accepts any loaded ID' \
		'[ "$got" = "$want" ]' '[ -n "$got" ]'
	load_mutant 'accepts the ID of either store' \
		'[ "$got" = "$want" ]' '[ "$got" = "$want" ] || [ "$got" = "$config" ]'
	load_mutant 'drops the media type of a layer from the rebuilt manifest' \
		'then {mediaType: "application/vnd.docker.image.rootfs.diff.tar.gzip", digest: .digest, size: .size}' 'then {digest: .digest, size: .size}'
	load_mutant 'expects the hash of the config bytes, not the checked digest, on the classic store' \
		'classic) want="$config" ;;' $'classic) want="sha256:$(sha256sum <"$(blob "$config")" | cut -d\x27 \x27 -f1)" ;;'
	load_mutant 'rebuilds the containerd manifest from the config bytes, not the checked digest' \
		"jq -cj '{schemaVersion" $'jq -cj --arg cd "sha256:$(sha256sum <"$(blob "$config")" | cut -d\x27 \x27 -f1)" \x27{schemaVersion' \
		'digest: .config.digest, size: .config.size' 'digest: $cd, size: .config.size'
	load_mutant 'rebuilds the containerd manifest from the layer bytes, not the checked digests' \
		"jq -cj '{schemaVersion" $'jq -cj --argjson ld "$(jq -r \x27.layers[].digest\x27 "$(blob "$manifest")" | while read -r d; do printf \x27"sha256:%s"\n\x27 "$(sha256sum <"$(blob "$d")" | cut -d\x27 \x27 -f1)"; done | jq -s .)" \x27{schemaVersion' \
		'layers: [.layers[] | if' 'layers: [.layers | to_entries[] | .key as $i | .value | .digest = $ld[$i] | if'
	load_mutant 'does not require whole-number sizes' \
		'all(tojson | test("^[0-9]+$"))' 'true'
	load_mutant 'accepts a layer that is not gzip' \
		'if .mediaType == "application/vnd.oci.image.layer.v1.tar+gzip"' 'if true'
	load_mutant 'loads before it knows the store' \
		$'info="$(docker info --format \x27{{json .}}\x27)"' $'docker load -i "${dir}/amd64.tar"\ninfo="$(docker info --format \x27{{json .}}\x27)"'
	unset LOAD_UNDER_TEST
fi
# The standalone archive check publish-docker runs before its login, verbatim.
PVERIFY="$(yq step publish-docker 'Verify the archive')" || PVERIFY=""
if [ -z "$PVERIFY" ]; then
	no "found publish-docker's Verify the archive step"
else
	pv_case() {
		local label="$1" want="$2"
		shift 2
		(cd "$WORK" && env -i PATH="$PATH" "$@" bash -e -c "$PVERIFY") >"${WORK}/pv.log" 2>&1
		local rc=$?
		if { [ "$want" = 0 ] && [ "$rc" -eq 0 ]; } || { [ "$want" != 0 ] && [ "$rc" -ne 0 ]; }; then ok "$label"; else no "$label" "exit ${rc}: $(cat "${WORK}/pv.log")"; fi
	}
	rm -rf "${WORK}/pv" && mkdir -p "${WORK}/pv/release-image" && printf 'archive\n' >"${WORK}/pv/release-image/release-image.oci.tar"
	pvsum="$(sha256sum "${WORK}/pv/release-image/release-image.oci.tar" | cut -d' ' -f1)"
	pv_case "publish-docker verify: accepts the archive build-image hashed" 0 RUNNER_TEMP="${WORK}/pv" ARCHIVE_SHA256="$pvsum"
	pv_case "publish-docker verify: refuses an empty digest" 1 RUNNER_TEMP="${WORK}/pv" ARCHIVE_SHA256=
	printf x >"${WORK}/pv/release-image/extra"
	pv_case "publish-docker verify: refuses an artifact carrying anything else" 1 RUNNER_TEMP="${WORK}/pv" ARCHIVE_SHA256="$pvsum"
	rm "${WORK}/pv/release-image/extra" && printf 'swapped\n' >"${WORK}/pv/release-image/release-image.oci.tar"
	pv_case "publish-docker verify: refuses an archive replaced after build-image hashed it" 1 RUNNER_TEMP="${WORK}/pv" ARCHIVE_SHA256="$pvsum"
fi

echo
echo "one dry-run decision, evaluated, in the three release workflows (#685, #869)"
SIDECAR_WORKFLOW="${SIDECAR_RELEASE_WORKFLOW:-${HERE}/../workflows/sidecar-release.yml}"
INSTALLER_WORKFLOW="${INSTALLER_RELEASE_WORKFLOW:-${HERE}/../workflows/installer-release.yml}"
for f in "$WORKFLOW" "$SIDECAR_WORKFLOW" "$INSTALLER_WORKFLOW"; do
	found="$(YQ_FILE="$f" yq dry-run)" || {
		no "$(basename "$f"): dry-run check ran" "the bun helper failed"
		continue
	}
	if [ -z "$found" ]; then
		ok "$(basename "$f"): every dry-run site reads inputs.dry_run == true and they agree on a push, a real dispatch and a dry dispatch"
	else
		no "$(basename "$f"): one dry-run decision" "$found"
	fi
done
# The evaluator against what GitHub gives (expression docs: mixed types
# compare as numbers, strings case-insensitively, && and || return an
# operand, ! binds tighter than ==). If it were wrong, the agreement check
# above could pass sites that disagree on GitHub.
# shellcheck disable=SC2016 # GitHub expressions, not shell.
for c in \
	'${{ inputs.dry_run == true }}@@null@@false' \
	'${{ inputs.dry_run == false }}@@null@@true' \
	'${{ inputs.dry_run == true }}@@true@@true' \
	"\${{ inputs.dry_run == 'true' }}@@true@@false" \
	"\${{ 'Release' == 'release' }}@@null@@true" \
	"\${{ inputs.dry_run && 'release-dry-run' || 'release' }}@@null@@\"release\"" \
	"\${{ inputs.dry_run && 'release-dry-run' || 'release' }}@@true@@\"release-dry-run\"" \
	'${{ !inputs.dry_run }}@@null@@true' \
	"\${{ !inputs.dry_run == 'release' }}@@false@@false" \
	'${{ !(inputs.dry_run == true) }}@@true@@false' \
	'${{ inputs.dry_run || false }}@@null@@false'; do
	expr="${c%%@@*}"
	rest="${c#*@@}"
	value="${rest%%@@*}"
	want="${rest#*@@}"
	got="$(EVAL_EXPR="$expr" EVAL_VALUE="$value" YQ_FILE="$WORKFLOW" yq dry-run)"
	if [ "$got" = "$want" ]; then
		ok "evaluator: ${expr} with dry_run=${value} is ${want}"
	else
		no "evaluator: ${expr} with dry_run=${value}" "got ${got}, GitHub gives ${want}"
	fi
done
# shellcheck disable=SC2016 # every mutant is literal workflow text.
{
	MUTANT_MODE=dry-run
	mutant 'discord-notify inverted, announcing only dry runs (#685)' \
		'    if: ${{ !cancelled() && inputs.dry_run != true && ' '    if: ${{ !cancelled() && inputs.dry_run && '
	mutant 'DRY_RUN compared with the string, so a dry dispatch publishes (#685)' \
		'  DRY_RUN: ${{ inputs.dry_run == true }}' "  DRY_RUN: \${{ inputs.dry_run == 'true' }}"
	mutant 'the sidecar build told a constant instead of the input (#685)' \
		$'      dry_run: ${{ inputs.dry_run == true }}\n      publish: false\n' $'      dry_run: ${{ false }}\n      publish: false\n' \
		'jobs.sidecar-build.with.dry_run is'
	mutant 'the sidecar publish told a constant instead of the input (#685, #952)' \
		$'      dry_run: ${{ inputs.dry_run == true }}\n      publish_only: true\n' $'      dry_run: ${{ false }}\n      publish_only: true\n' \
		'jobs.publish-sidecar.with.dry_run is'
	mutant 'the sidecar build dry-run input dropped, so it defaults to a real run (#685)' \
		$'    with:\n      dry_run: ${{ inputs.dry_run == true }}\n      publish: false\n' $'    with:\n      publish: false\n' \
		'jobs.sidecar-build.with.dry_run is missing'
	mutant 'the sidecar publish dry-run input dropped, so a dry dispatch publishes (#685, #952)' \
		$'    with:\n      dry_run: ${{ inputs.dry_run == true }}\n      publish_only: true\n' $'    with:\n      publish_only: true\n' \
		'jobs.publish-sidecar.with.dry_run is missing'
	mutant 'a real-run environment on a dry dispatch (#685)' \
		"      name: \${{ inputs.dry_run == true && 'release-dry-run' || 'release' }}" "      name: \${{ inputs.dry_run == false && 'release-dry-run' || 'release' }}"
	mutant 'an equivalent but second spelling of the decision (#685)' \
		'    if: ${{ !cancelled() && inputs.dry_run != true && ' '    if: ${{ !cancelled() && !inputs.dry_run && '
	mutant 'a step deciding dry run from the event payload (#685)' \
		$'      - name: Dry-run summary\n        if: env.DRY_RUN == \'true\'\n        env:\n          VERSION:' \
		$'      - name: Dry-run summary\n        if: github.event.inputs.dry_run == \'true\'\n        env:\n          VERSION:'
	mutant 'a step testing DRY_RUN for truthiness, which "false" passes (#685)' \
		$'      - name: Dry-run summary\n        if: env.DRY_RUN == \'true\'\n        env:\n          VERSION:' \
		$'      - name: Dry-run summary\n        if: env.DRY_RUN\n        env:\n          VERSION:'
	mutant 'a script testing DRY_RUN some other way (#685)' \
		'if [ "$DRY_RUN" = "true" ]; then flags+=(--dry-run); fi' 'if [ "$DRY_RUN" != false ]; then flags+=(--dry-run); fi'
	mutant 'a job redefining DRY_RUN (#685)' \
		'      GATE_IMAGE_TAG: jarvis:release-gate-' $'      DRY_RUN: "false"\n      GATE_IMAGE_TAG: jarvis:release-gate-'
	MUTANT_FROM="$SIDECAR_WORKFLOW"
	mutant 'sidecar-release.yml: the env decision loosened to truthiness (#685)' \
		'  DRY_RUN: ${{ inputs.dry_run == true }}' '  DRY_RUN: ${{ inputs.dry_run || false }}'
	mutant 'sidecar-release.yml: the environment name inverted (#685)' \
		"      name: \${{ inputs.dry_run == true && 'release-dry-run' || 'release' }}" "      name: \${{ inputs.dry_run != true && 'release-dry-run' || 'release' }}"
	MUTANT_FROM="$INSTALLER_WORKFLOW"
	mutant 'installer-release.yml: the signer told it is a dry run on its own (#869 review)' \
		$'  sign-windows:\n    needs: [resolve, build-windows]\n' $'  sign-windows:\n    needs: [resolve, build-windows]\n    env:\n      DRY_RUN: "true"\n' \
		'sign-windows: redefines DRY_RUN'
	mutant 'installer-release.yml: the env decision loosened to truthiness (#869 review)' \
		'  DRY_RUN: ${{ inputs.dry_run == true }}' '  DRY_RUN: ${{ inputs.dry_run || false }}' \
		'not the one spelling'
	mutant 'installer-release.yml: the publish environment name inverted (#920)' \
		"      name: \${{ inputs.dry_run == true && 'release-dry-run' || 'release' }}" "      name: \${{ inputs.dry_run != true && 'release-dry-run' || 'release' }}"
	mutant 'installer-release.yml: the publish gate dropped altogether (#920)' \
		$'    environment:\n      name: ${{ inputs.dry_run == true && \'release-dry-run\' || \'release\' }}\n' ''
	unset MUTANT_MODE MUTANT_FROM
}

echo
echo "a brain-only release still pushes the image, creates the GitHub Release and posts to Discord, and a run that published brain alone fails (v0.17.2)"
# Run 40357636306 (v0.17.2): sidecar/VERSION was already on npm, so the
# publish-sidecar call skipped every job and ended skipped, and the default
# success() of publish-docker counted that as a failure: brain published,
# then publish-docker, github-release and discord-notify skipped and the
# run reported success. Each case gives the jobs above the four gated ones
# a result and the outputs they read, and their ifs decide, verbatim.
found="$(yq gates)" || found="the bun helper failed"
if [ -z "$found" ]; then
	while IFS= read -r label; do ok "gates: ${label}"; done < <(GATES_LABELS=1 yq gates)
else
	no "gates: every case" "$found"
fi
# shellcheck disable=SC2016 # every mutant is literal workflow text.
{
	MUTANT_MODE=gates
	mutant 'publish-docker back on the default success(), the v0.17.2 bug' \
		"    if: \${{ !cancelled() && needs.validate-tag.result == 'success' && needs.build-image.result == 'success' && needs.smoke-image.result == 'success' && needs.sidecar-build.result == 'success' && needs.publish-brain.result == 'success' && (needs.publish-sidecar.result == 'success' || (needs.publish-sidecar.result == 'skipped' && needs.sidecar-build.outputs.released == 'false' && needs.sidecar-build.outputs.digests == '')) }}"$'\n' '' \
		'a brain-only release, sidecar/VERSION already on npm (v0.17.2)'
	mutant 'publish-docker taking any skipped sidecar publish as done' \
		"(needs.publish-sidecar.result == 'success' || (needs.publish-sidecar.result == 'skipped' && needs.sidecar-build.outputs.released == 'false' && needs.sidecar-build.outputs.digests == '')) }}"$'\n    runs-on: ubuntu-24.04\n    # No checkout' \
		"(needs.publish-sidecar.result == 'success' || needs.publish-sidecar.result == 'skipped') }}"$'\n    runs-on: ubuntu-24.04\n    # No checkout' \
		'publish-sidecar skipped while a sidecar release was due'
	mutant 'publish-docker no longer checking the brain publish' \
		"needs.sidecar-build.result == 'success' && needs.publish-brain.result == 'success' && " "needs.sidecar-build.result == 'success' && " \
		'the brain publish failed, sidecar unchanged'
	mutant 'publish-docker no longer checking the sidecar build outputs, only that it ran' \
		"needs.smoke-image.result == 'success' && needs.sidecar-build.result == 'success' && needs.publish-brain.result == 'success' && (needs.publish-sidecar.result == 'success' || (needs.publish-sidecar.result == 'skipped' && needs.sidecar-build.outputs.released == 'false' && needs.sidecar-build.outputs.digests == '')) }}" \
		"needs.smoke-image.result == 'success' && needs.sidecar-build.result == 'success' && needs.publish-brain.result == 'success' && (needs.publish-sidecar.result == 'success' || (needs.publish-sidecar.result == 'skipped' && needs.sidecar-build.outputs.released == 'false')) }}" \
		'publish-sidecar skipped with digests but released false'
	mutant 'github-release back on the default success()' \
		"    if: \${{ !cancelled() && needs.validate-tag.result == 'success' && needs.sidecar-build.result == 'success' && needs.publish-docker.result == 'success' && (needs.publish-sidecar.result == 'success' || (needs.publish-sidecar.result == 'skipped' && needs.sidecar-build.outputs.released == 'false' && needs.sidecar-build.outputs.digests == '')) }}"$'\n' '' \
		'a brain-only release, sidecar/VERSION already on npm (v0.17.2)'
	mutant 'discord-notify back on the dry-run test alone' \
		"    if: \${{ !cancelled() && inputs.dry_run != true && needs.validate-tag.result == 'success' && needs.github-release.result == 'success' }}"$'\n' '    if: ${{ inputs.dry_run != true }}'$'\n' \
		'a brain-only release, sidecar/VERSION already on npm (v0.17.2)'
	mutant 'release-complete on the default success(), failing every good run' \
		"    if: \${{ !cancelled() && needs.publish-brain.result == 'success' && (needs.publish-docker.result != 'success' || needs.github-release.result != 'success') }}"$'\n' '' \
		'a release with a new sidecar'
	mutant 'release-complete gone, so a run that published brain alone reports success' \
		"    if: \${{ !cancelled() && needs.publish-brain.result == 'success' && (needs.publish-docker.result != 'success' || needs.github-release.result != 'success') }}"$'\n' '    if: ${{ false }}'$'\n' \
		'publish-sidecar skipped while a sidecar release was due'
	mutant 'release-complete no longer checking github-release' \
		"(needs.publish-docker.result != 'success' || needs.github-release.result != 'success') }}" "needs.publish-docker.result != 'success' }}" \
		'github-release failed, sidecar unchanged'
	unset MUTANT_MODE
	# The pin: a gate that still passes every case above, but is not the one
	# reviewed, is reported too.
	mutant 'github-release taking any skipped sidecar publish as done' \
		"needs.publish-docker.result == 'success' && (needs.publish-sidecar.result == 'success' || (needs.publish-sidecar.result == 'skipped' && needs.sidecar-build.outputs.released == 'false' && needs.sidecar-build.outputs.digests == '')) }}" \
		"needs.publish-docker.result == 'success' && (needs.publish-sidecar.result == 'success' || needs.publish-sidecar.result == 'skipped') }}" \
		'github-release: if is'
	mutant 'publish-docker no longer listing sidecar-build, so its outputs read empty' \
		'    needs: [validate-tag, build-image, smoke-image, sidecar-build, publish-sidecar, publish-brain]' '    needs: [validate-tag, build-image, smoke-image, publish-sidecar, publish-brain]' \
		'publish-docker: its if reads needs.sidecar-build but does not list sidecar-build in needs'
	mutant 'release-complete renamed away' \
		$'  release-complete:\n    needs:' $'  release-check:\n    needs:' \
		'no release-complete job'
}

echo
echo "sidecar-release.yml, installer-release.yml and release.yml: no \${{ }} inside run: (#684, #818, #998)"
# The reusable sidecar workflow runs in the same release, and its publish job
# holds id-token too. Its versions come from sidecar/VERSION rather than the
# tag, so the gate above does not cover them; the structure rule does. The
# installer release reads sidecar/installer/VERSION the same way, and its
# publish job holds contents: write (#818). release.yml cuts the release
# holding contents, pull-requests and actions write, and was the last
# workflow with an expression inside run: (#998).
SIDECAR_WORKFLOW="${SIDECAR_RELEASE_WORKFLOW:-${HERE}/../workflows/sidecar-release.yml}"
INSTALLER_WORKFLOW="${INSTALLER_RELEASE_WORKFLOW:-${HERE}/../workflows/installer-release.yml}"
CUT_WORKFLOW="${CUT_RELEASE_WORKFLOW:-${HERE}/../workflows/release.yml}"
for f in "$SIDECAR_WORKFLOW" "$INSTALLER_WORKFLOW" "$CUT_WORKFLOW"; do
	found="$(YQ_FILE="$f" yq run-expressions)" || {
		no "$(basename "$f") run-expression check ran" "the bun helper failed"
		found=""
	}
	if [ -z "$found" ]; then
		ok "$(basename "$f"): every run: takes its values through env:"
	else
		no "$(basename "$f"): every run: takes its values through env:" "$found"
	fi
done
# run_expression_mutant <file> <exact text> <replacement> [label]
run_expression_mutant() {
	local copy="${WORK}/run-expression-mutant.yml"
	rm -f "$copy"
	# shellcheck disable=SC2016 # JavaScript source, not shell.
	FROM="$1" TO="$copy" OLD="$2" NEW="$3" bun -e '
const s = await Bun.file(process.env.FROM).text();
if (!s.includes(process.env.OLD)) process.exit(2);
await Bun.write(process.env.TO, s.replace(process.env.OLD, () => process.env.NEW));
' || no "the $(basename "$1") mutant could be applied (the workflow no longer has the text it mutates)"
	if [ -f "$copy" ] && [ -n "$(YQ_FILE="$copy" yq run-expressions)" ]; then
		ok "reports: a \${{ }} expression back inside a $(basename "$1") run:${4:+ (${4})}"
	else
		no "reports: a \${{ }} expression back inside a $(basename "$1") run:${4:+ (${4})}"
	fi
}
# shellcheck disable=SC2016 # literal workflow text, not shell.
{
	run_expression_mutant "$SIDECAR_WORKFLOW" \
		'npm version "${VERSION}" --no-git-tag-version --allow-same-version' \
		'npm version "${{ needs.resolve.outputs.version }}" --no-git-tag-version --allow-same-version'
	run_expression_mutant "$INSTALLER_WORKFLOW" \
		'echo "::notice::DRY RUN -- built and signed installer v${INSTALLER_VERSION} without publishing"' \
		'echo "::notice::DRY RUN -- built and signed installer v${{ needs.resolve.outputs.version }} without publishing"'
	run_expression_mutant "$CUT_WORKFLOW" \
		'gh api "repos/${GITHUB_REPOSITORY}/git/refs" \' \
		'gh api "repos/${{ github.repository }}/git/refs" \' 'Tag merge commit'
	run_expression_mutant "$CUT_WORKFLOW" \
		'refs="$(gh api "repos/${GITHUB_REPOSITORY}/git/matching-refs/tags/v${NEW}" 2>"$err")" || rc=$?' \
		'refs="$(gh api "repos/${{ github.repository }}/git/matching-refs/tags/v${NEW}" 2>"$err")" || rc=$?' 'the tag guard'
}

echo
echo "sidecar artifacts cross into publish-sidecar with their digests (#781)"
found="$(YQ_FILE="$SIDECAR_WORKFLOW" yq sidecar-digests)" || {
	no "sidecar digest structure check ran" "the bun helper failed"
	found=""
}
if [ -z "$found" ]; then
	ok "every build leg and the signer output a digest taken last, and publish-sidecar checks all five first"
else
	no "sidecar artifact digests" "$found"
fi
# shellcheck disable=SC2016 # every mutant is literal workflow text.
{
	MUTANT_MODE=sidecar-digests
	MUTANT_FROM="$SIDECAR_WORKFLOW"
	mutant 'publish-sidecar no longer checking the artifacts it publishes (#781)' \
		'      - name: Verify sidecar artifacts' $'      - run: ls artifacts\n      - name: Verify sidecar artifacts'
	mutant 'one leg left out of the check (#781)' \
		'          SHA_LINUX_ARM64: ${{ needs.build-sidecar-linux-arm64.outputs.sha256 }}' ''
	mutant 'two legs crossed over in the check (#781)' \
		'          SHA_LINUX_ARM64: ${{ needs.build-sidecar-linux-arm64.outputs.sha256 }}' '          SHA_LINUX_ARM64: ${{ needs.build-sidecar-linux-x64.outputs.sha256 }}'
	mutant 'the signed Windows binary unchecked (#781)' \
		'          SHA_WIN32_X64: ${{ needs.sign-sidecar-windows.outputs.sha256 }}' ''
	mutant 'two legs back in one matrix, sharing one outputs block (#781 review)' \
		$'            npm_pkg: linux-x64\n            runner: ubuntu-24.04\n            setup: linux\n' \
		$'            npm_pkg: linux-x64\n            runner: ubuntu-24.04\n            setup: linux\n          - goos: linux\n            goarch: arm64\n            npm_pkg: linux-arm64\n            runner: ubuntu-24.04-arm\n            setup: linux\n'
	mutant 'a second matrix axis beside the one include entry, two legs again (#781 re-review)' \
		$'            npm_pkg: linux-x64\n            runner: ubuntu-24.04\n            setup: linux\n' \
		$'            npm_pkg: linux-x64\n            runner: ubuntu-24.04\n            setup: linux\n        shard: [a, b]\n'
	mutant 'a leg job whose output is not its digest step (#781)' \
		$'  build-sidecar-linux-arm64:\n    needs: resolve\n    if: needs.resolve.outputs.build == \'true\'\n    runs-on: ${{ matrix.runner }}\n    permissions:\n      contents: read\n    outputs:\n      sha256: ${{ steps.digest.outputs.sha256 }}' \
		$'  build-sidecar-linux-arm64:\n    needs: resolve\n    if: needs.resolve.outputs.build == \'true\'\n    runs-on: ${{ matrix.runner }}\n    permissions:\n      contents: read\n    outputs:\n      sha256: ${{ steps.other.outputs.sha256 }}'
	mutant 'publish-sidecar not waiting for one leg, so its digest reads empty (#781)' \
		' sign-sidecar-darwin, sign-sidecar-windows]' ' sign-sidecar-windows]'
	mutant 'publish-sidecar checking a darwin bundle against the unsigned build digest (#870)' \
		$'          SHA_DARWIN_ARM64: ${{ needs.sign-sidecar-darwin.outputs.sha256_darwin_arm64 }}\n          SHA_DARWIN_X64: ${{ needs.sign-sidecar-darwin.outputs.sha256_darwin_x64 }}\n          SHA_WIN32_X64' $'          SHA_DARWIN_ARM64: ${{ needs.build-sidecar-darwin-arm64.outputs.sha256 }}\n          SHA_DARWIN_X64: ${{ needs.sign-sidecar-darwin.outputs.sha256_darwin_x64 }}\n          SHA_WIN32_X64'
	mutant 'the digests output carrying an unsigned darwin digest (#870)' \
		'jobs.sign-sidecar-darwin.outputs.sha256_darwin_x64, jobs.sign-sidecar-windows' 'jobs.build-sidecar-darwin-x64.outputs.sha256, jobs.sign-sidecar-windows'
	mutant 'a darwin build leg uploading under the name that ships (#870)' \
		'          name: unsigned-${{ matrix.npm_pkg }}' '          name: sidecar-${{ matrix.npm_pkg }}'
	mutant 'the darwin signer with its two legs crossed over (#870)' \
		'          SHA_DARWIN_ARM64: ${{ needs.build-sidecar-darwin-arm64.outputs.sha256 }}' '          SHA_DARWIN_ARM64: ${{ needs.build-sidecar-darwin-x64.outputs.sha256 }}'
	mutant 'the darwin signer checking a digest no build job reported (#870)' \
		'          SHA_DARWIN_X64: ${{ needs.build-sidecar-darwin-x64.outputs.sha256 }}' '          SHA_DARWIN_X64: ${{ env.SHA_X }}'
	mutant 'the darwin signer digest taken before it signs (#870)' \
		'      - name: Sign and notarize (Developer ID)' $'      - id: digest\n        run: "true"\n      - name: Sign and notarize (Developer ID)'
	mutant 'the darwin signer uploading a file its digest step never hashed (#870)' \
		'          path: ${{ runner.temp }}/out/darwin-x64/jarvis-app.tar.gz' '          path: ${{ runner.temp }}/work/darwin-x64/jarvis-app.tar.gz'
	mutant 'the darwin signer downloading a third artifact (#870)' \
		$'          name: unsigned-darwin-x64\n          path: ${{ runner.temp }}/unsigned/darwin-x64\n' $'          name: unsigned-darwin-x64\n          path: ${{ runner.temp }}/unsigned/darwin-x64\n\n      - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2\n        with:\n          name: extra\n          path: ${{ runner.temp }}/unsigned/extra\n'
	mutant 'the darwin signer digest check allowed to fail (#870)' \
		$'      - name: Verify the bundles\n' $'      - name: Verify the bundles\n        continue-on-error: true\n'
	mutant 'the darwin signer output not its digest step (#870)' \
		'      sha256_darwin_x64: ${{ steps.digest.outputs.sha256_darwin_x64 }}' '      sha256_darwin_x64: ${{ steps.other.outputs.sha256_darwin_x64 }}'
	mutant 'the digest taken before the bundle is packaged (#781)' \
		'      # tar the bundle before upload' $'      - id: digest\n        run: "true"\n      # tar the bundle before upload'
	mutant 'the signer digest dropped, so the signed binary has none (#781)' \
		$'    outputs:\n      sha256: ${{ steps.digest.outputs.sha256 }}\n      # Whether the signing step ran, so verify-sidecar-windows' $'    outputs:\n      # Whether the signing step ran, so verify-sidecar-windows'
	mutant 'the artifact check switched off on its own (#781)' \
		$'      - name: Verify sidecar artifacts\n        env:' $'      - name: Verify sidecar artifacts\n        if: false\n        env:'
	mutant 'the artifact check allowed to fail (#781 review)' \
		$'      - name: Verify sidecar artifacts\n        env:' $'      - name: Verify sidecar artifacts\n        continue-on-error: true\n        env:'
	# #952: the publish_only half.
	mutant 'the digests output with two legs crossed over (#952)' \
		'jobs.build-sidecar-linux-x64.outputs.sha256, jobs.build-sidecar-linux-arm64.outputs.sha256,' 'jobs.build-sidecar-linux-arm64.outputs.sha256, jobs.build-sidecar-linux-x64.outputs.sha256,' \
		'the digests output must be exactly'
	mutant 'the digests output carrying the unsigned Windows digest (#952)' \
		'jobs.sign-sidecar-windows.outputs.sha256) ||' 'jobs.build-sidecar-windows.outputs.sha256) ||' \
		'the digests output must be exactly'
	mutant 'the digests output never empty, so a release with no sidecar change fails at the artifact check (#952)' \
		"value: \${{ jobs.resolve.outputs.build == 'true' && format(" 'value: ${{ format(' \
		'the digests output must be exactly'
	mutant 'the artifact check reading the digests from somewhere other than the input (#952)' \
		$'          DIGESTS: ${{ inputs.digests }}\n        run: |\n          set -euo pipefail\n          export LC_ALL=C\n          if' $'          DIGESTS: ${{ needs.resolve.outputs.version }}\n        run: |\n          set -euo pipefail\n          export LC_ALL=C\n          if' \
		'publish-sidecar: the artifact check must take DIGESTS from ${{ inputs.digests }}'
	mutant 'the artifact check told it is always a publish_only call (#952)' \
		$'          PUBLISH_ONLY: ${{ inputs.publish_only }}\n          DIGESTS: ${{ inputs.digests }}\n        run: |\n          set -euo pipefail\n          export LC_ALL=C\n          if' $'          PUBLISH_ONLY: "true"\n          DIGESTS: ${{ inputs.digests }}\n        run: |\n          set -euo pipefail\n          export LC_ALL=C\n          if' \
		'publish-sidecar: the artifact check must take PUBLISH_ONLY from ${{ inputs.publish_only }}'
	mutant 'a sixth variable in the artifact check env (#952)' \
		$'          DIGESTS: ${{ inputs.digests }}\n        run: |\n          set -euo pipefail\n          export LC_ALL=C\n          if' $'          DIGESTS: ${{ inputs.digests }}\n          SIDECAR_BIN: evil\n        run: |\n          set -euo pipefail\n          export LC_ALL=C\n          if' \
		'publish-sidecar: the artifact check env must be exactly'
	mutant 'a build leg that still builds on a publish_only call (#952)' \
		$'  build-sidecar-darwin-x64:\n    needs: resolve\n    if: needs.resolve.outputs.build == \'true\'\n' $'  build-sidecar-darwin-x64:\n    needs: resolve\n    if: needs.resolve.outputs.should_release == \'true\'\n' \
		'build-sidecar-darwin-x64: must need resolve alone and run under exactly needs.resolve.outputs.build'
	mutant 'the Windows build still building on a publish_only call (#952)' \
		$'  build-sidecar-windows:\n    needs: resolve\n    if: needs.resolve.outputs.build == \'true\'\n' $'  build-sidecar-windows:\n    needs: resolve\n    if: needs.resolve.outputs.should_release == \'true\'\n' \
		'build-sidecar-windows: must need resolve alone and run under exactly needs.resolve.outputs.build'
	mutant 'resolve build output taken from somewhere other than its step (#952)' \
		'      build: ${{ steps.v.outputs.build }}' '      build: "true"' \
		'resolve: output build must be ${{ steps.v.outputs.build }}'
	mutant 'resolve told publish_only by something other than the input (#952)' \
		$'          PUBLISH_ONLY: ${{ inputs.publish_only }}\n        run: |\n          set -euo pipefail\n          export LC_ALL=C\n          VERSION=' $'          PUBLISH_ONLY: "false"\n        run: |\n          set -euo pipefail\n          export LC_ALL=C\n          VERSION=' \
		'resolve: the v step env must be exactly PUBLISH and PUBLISH_ONLY from their inputs'
	# #952 follow-up 2: the five artifacts by exact name.
	mutant 'the glob back in place of one by-name download (#952 follow-up)' \
		$'          name: sidecar-linux-x64\n          path: artifacts/sidecar-linux-x64\n' $'          pattern: sidecar-*\n          path: artifacts\n' \
		'publish-sidecar: a download takes "sidecar-*", not one sidecar artifact by exact name'
	mutant 'a download that lost its name, so it takes every artifact (#952 follow-up)' \
		$'          name: sidecar-darwin-x64\n          path: artifacts/sidecar-darwin-x64\n' $'          path: artifacts/sidecar-darwin-x64\n' \
		'publish-sidecar: a download takes "every artifact", not one sidecar artifact by exact name'
	mutant 'one leg downloaded twice and another not at all (#952 follow-up)' \
		$'          name: sidecar-linux-arm64\n          path: artifacts/sidecar-linux-arm64\n' $'          name: sidecar-linux-x64\n          path: artifacts/sidecar-linux-x64\n' \
		'publish-sidecar: downloads ["sidecar-darwin-arm64","sidecar-darwin-x64","sidecar-linux-x64","sidecar-linux-x64","sidecar-win32-x64"], not each of the five legs once'
	mutant 'a leg downloaded into another leg directory (#952 follow-up)' \
		$'          name: sidecar-win32-x64\n          path: artifacts/sidecar-win32-x64\n' $'          name: sidecar-win32-x64\n          path: artifacts/sidecar-linux-x64\n' \
		'publish-sidecar: sidecar-win32-x64 is downloaded into "artifacts/sidecar-linux-x64"'
	mutant 'a step slipped between the downloads and the check (#952 follow-up)' \
		$'          path: artifacts/sidecar-win32-x64\n' $'          path: artifacts/sidecar-win32-x64\n\n      - run: ls artifacts\n' \
		'publish-sidecar: the step right after the downloads is not a sha256sum --strict -c'
	mutant 'one download allowed to fail on its own (#952 follow-up)' \
		$'      - name: Download sidecar-darwin-arm64\n' $'      - name: Download sidecar-darwin-arm64\n        continue-on-error: true\n' \
		'publish-sidecar: the "sidecar-darwin-arm64" download has its own if: or continue-on-error'
	# #952 follow-up 1: nothing runs ahead of the gated publish on a
	# publish_only call, and publish-sidecar takes its version once.
	mutant 'resolve running on a publish_only call again, ahead of the gated publish (#952 follow-up)' \
		$'  resolve:\n    if: inputs.publish_only != true || inputs.publish == false\n' $'  resolve:\n' \
		'resolve: runs under undefined, not exactly inputs.publish_only != true || inputs.publish == false'
	mutant 'resolve gated on a spelling that is false on a dispatch, where the inputs are null (#952 follow-up)' \
		$'  resolve:\n    if: inputs.publish_only != true || inputs.publish == false\n' $'  resolve:\n    if: (inputs.publish_only == false && inputs.publish == true) || (inputs.publish_only == true && inputs.publish == false)\n' \
		'resolve: runs under'
	mutant 'a job that does not need resolve, running ahead of the gated publish (#952 follow-up)' \
		$'  build-sidecar-windows:\n    needs: resolve\n    if: needs.resolve.outputs.build == \'true\'\n' $'  build-sidecar-windows:\n    if: inputs.publish_only != true\n' \
		'build-sidecar-windows: does not need resolve, so on a publish_only call it runs ahead of the gated publish'
	mutant 'a job carried past the skipped resolve by a status function (#952 follow-up)' \
		$'  verify-sidecar-windows:\n    needs: [resolve, sign-sidecar-windows]\n    if: needs.resolve.outputs.build == \'true\'\n' $'  verify-sidecar-windows:\n    needs: [resolve, sign-sidecar-windows]\n    if: always() && needs.resolve.outputs.build == \'true\'\n' \
		'verify-sidecar-windows: has a status function in its if, so on a publish_only call it can run past the skipped resolve'
	mutant 'a second gated job in the workflow (#952 follow-up)' \
		$'  verify-sidecar-windows:\n    needs: [resolve, sign-sidecar-windows]\n' $'  verify-sidecar-windows:\n    environment: release\n    needs: [resolve, sign-sidecar-windows]\n' \
		'verify-sidecar-windows: names an environment; publish-sidecar must be the one gated job'
	mutant 'a signer gated on release, whose approval would come due on the build call (#1165)' \
		$'    environment: signing\n    permissions:\n' $'    environment: release\n    permissions:\n' \
		'sign-sidecar-darwin: names an environment; publish-sidecar must be the one gated job'
	mutant 'a publish step reading the version from resolve, empty on a publish_only call (#952 follow-up)' \
		$'          VERSION: ${{ steps.version.outputs.version }}\n        run: |\n          flags=()\n          if [ "$DRY_RUN" = "true" ]; then flags+=(--dry-run); fi\n          if [[ "$VERSION" == *-* ]]; then flags+=(--tag next); fi\n          pkg="@usejarvis/sidecar"' $'          VERSION: ${{ needs.resolve.outputs.version }}\n        run: |\n          flags=()\n          if [ "$DRY_RUN" = "true" ]; then flags+=(--dry-run); fi\n          if [[ "$VERSION" == *-* ]]; then flags+=(--tag next); fi\n          pkg="@usejarvis/sidecar"' \
		'publish-sidecar: step Publish wrapper package reads resolve outputs'
	mutant 'a publish step reading resolve by bracket (#952 follow-up review)' \
		$'          VERSION: ${{ steps.version.outputs.version }}\n        run: |\n          flags=()\n          if [ "$DRY_RUN" = "true" ]; then flags+=(--dry-run); fi\n          if [[ "$VERSION" == *-* ]]; then flags+=(--tag next); fi\n          pkg="@usejarvis/sidecar"' $'          VERSION: ${{ needs[\'resolve\'].outputs.version }}\n        run: |\n          flags=()\n          if [ "$DRY_RUN" = "true" ]; then flags+=(--dry-run); fi\n          if [[ "$VERSION" == *-* ]]; then flags+=(--tag next); fi\n          pkg="@usejarvis/sidecar"' \
		'publish-sidecar: step Publish wrapper package reads resolve outputs'
	mutant 'the version step taking the input on every call (#952 follow-up)' \
		'          BUILT_VERSION: ${{ needs.resolve.outputs.version }}' '          BUILT_VERSION: ${{ inputs.version }}' \
		'publish-sidecar: the first step must be the version step'
	mutant 'the version step moved after the checkout (#952 follow-up)' \
		$'      - name: Resolve the version this call publishes\n' $'      - run: "true"\n      - name: Resolve the version this call publishes\n' \
		'publish-sidecar: the first step must be the version step'
	mutant 'released claimed by resolve on a publish_only call (#952 follow-up)' \
		'value: ${{ jobs.publish-sidecar.outputs.released || jobs.resolve.outputs.should_release }}' 'value: ${{ jobs.resolve.outputs.should_release }}' \
		'the released output must be exactly'
	mutant 'the version output taken from resolve alone, empty on a publish_only call (#952 follow-up)' \
		'value: ${{ jobs.publish-sidecar.outputs.version || jobs.resolve.outputs.version }}' 'value: ${{ jobs.resolve.outputs.version }}' \
		'the version output must be exactly'
	unset MUTANT_MODE MUTANT_FROM
}

# The check itself, executed verbatim against artifact fixtures.
VERIFY="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step publish-sidecar 'Verify sidecar artifacts')" || VERIFY=""
if [ -z "$VERIFY" ]; then
	no "found publish-sidecar's 'Verify sidecar artifacts' step"
else
	# fixture: lay out the five artifacts as download-artifact does, and set
	# SUM_<LEG> to each digest.
	fixture() {
		rm -rf "${WORK}/pub" && mkdir -p "${WORK}/pub/artifacts"
		local leg file
		for leg in linux-x64:jarvis linux-arm64:jarvis darwin-arm64:jarvis-app.tar.gz darwin-x64:jarvis-app.tar.gz win32-x64:jarvis.exe; do
			file="${leg#*:}"
			leg="${leg%%:*}"
			mkdir -p "${WORK}/pub/artifacts/sidecar-${leg}"
			printf 'payload for %s\n' "$leg" >"${WORK}/pub/artifacts/sidecar-${leg}/${file}"
		done
		SUM_LINUX_X64="$(sha256sum "${WORK}/pub/artifacts/sidecar-linux-x64/jarvis" | cut -d' ' -f1)"
		SUM_LINUX_ARM64="$(sha256sum "${WORK}/pub/artifacts/sidecar-linux-arm64/jarvis" | cut -d' ' -f1)"
		SUM_DARWIN_ARM64="$(sha256sum "${WORK}/pub/artifacts/sidecar-darwin-arm64/jarvis-app.tar.gz" | cut -d' ' -f1)"
		SUM_DARWIN_X64="$(sha256sum "${WORK}/pub/artifacts/sidecar-darwin-x64/jarvis-app.tar.gz" | cut -d' ' -f1)"
		SUM_WIN32_X64="$(sha256sum "${WORK}/pub/artifacts/sidecar-win32-x64/jarvis.exe" | cut -d' ' -f1)"
	}
	# run_verify: run the step as the runner would; sets RC. On a call that
	# builds, the digests are the five job outputs, PUBLISH_ONLY is the
	# input (false from release-exec.yml, empty on a dispatch, which does not
	# declare it) and DIGESTS is empty. PO_MODE=1 runs it as a publish_only
	# call (#952): the build jobs did not run, so the five job outputs are
	# empty, and the digests come as the input, which is $PO_DIGESTS.
	run_verify() {
		local -a e=(PATH="$PATH" SIDECAR_BIN=jarvis)
		if [ -n "${PO_MODE:-}" ]; then
			e+=(SHA_LINUX_X64="${PO_SHA:-}" SHA_LINUX_ARM64= SHA_DARWIN_ARM64= SHA_DARWIN_X64= SHA_WIN32_X64=
				PUBLISH_ONLY=true DIGESTS="$PO_DIGESTS")
		else
			e+=(SHA_LINUX_X64="$SUM_LINUX_X64" SHA_LINUX_ARM64="$SUM_LINUX_ARM64"
				SHA_DARWIN_ARM64="$SUM_DARWIN_ARM64" SHA_DARWIN_X64="$SUM_DARWIN_X64"
				SHA_WIN32_X64="$SUM_WIN32_X64" PUBLISH_ONLY="${PO_INPUT-false}" DIGESTS="${PO_DIGESTS:-}")
		fi
		(cd "${WORK}/pub" && env -i "${e[@]}" bash -c "$VERIFY") >"${WORK}/pub.log" 2>&1
		RC=$?
	}
	fixture
	run_verify
	if [ "$RC" -eq 0 ]; then
		ok "the artifact check passes the five artifacts the build jobs hashed"
	else
		no "the artifact check passes the five artifacts the build jobs hashed" "$(cat "${WORK}/pub.log")"
	fi
	# expect_refused <label> <::error:: text or empty>
	expect_refused() {
		run_verify
		if [ "$RC" -eq 0 ]; then
			no "the artifact check refuses ${1}" "exited 0: $(cat "${WORK}/pub.log")"
		elif [ -n "$2" ] && ! grep -qF "$2" "${WORK}/pub.log"; then
			no "the artifact check refuses ${1} with '${2}'" "$(cat "${WORK}/pub.log")"
		else
			ok "the artifact check refuses ${1}"
		fi
	}
	fixture
	printf 'swapped\n' >"${WORK}/pub/artifacts/sidecar-linux-arm64/jarvis"
	expect_refused "a leg replaced after its build hashed it" "FAILED"
	fixture
	printf 'swapped\n' >"${WORK}/pub/artifacts/sidecar-win32-x64/jarvis.exe"
	expect_refused "the signed Windows binary replaced after signing" "FAILED"
	fixture
	SUM_DARWIN_X64=""
	expect_refused "a leg that reported no digest" "::error::no digest was reported for sidecar-darwin-x64/jarvis-app.tar.gz"
	fixture
	mkdir -p "${WORK}/pub/artifacts/sidecar-evil" && printf 'x\n' >"${WORK}/pub/artifacts/sidecar-evil/jarvis"
	expect_refused "an extra sidecar-* artifact in the download" "not exactly the five"
	fixture
	printf 'x\n' >"${WORK}/pub/artifacts/sidecar-linux-x64/extra"
	expect_refused "an extra file inside a leg (Prepare copies the whole directory)" "not exactly the five"
	fixture
	rm "${WORK}/pub/artifacts/sidecar-darwin-arm64/jarvis-app.tar.gz"
	expect_refused "a missing artifact" "not exactly the five"
	fixture
	mv "${WORK}/pub/artifacts/sidecar-linux-x64/jarvis" "${WORK}/pub/real"
	ln -s "${WORK}/pub/real" "${WORK}/pub/artifacts/sidecar-linux-x64/jarvis"
	expect_refused "a link in place of a file" "other than files and directories"
	fixture
	tmp="$SUM_LINUX_X64"
	SUM_LINUX_X64="$SUM_LINUX_ARM64"
	SUM_LINUX_ARM64="$tmp"
	expect_refused "two legs digests crossed over" "FAILED"
	# A dispatch declares neither publish_only nor digests: both empty.
	fixture
	PO_INPUT=""
	run_verify
	if [ "$RC" -eq 0 ]; then
		ok "the artifact check passes on a dispatch, where publish_only and digests are not declared"
	else
		no "the artifact check passes on a dispatch, where publish_only and digests are not declared" "$(cat "${WORK}/pub.log")"
	fi
	unset PO_INPUT
	# A call that builds never takes the input, even a well-formed one.
	fixture
	PO_DIGESTS="linux-x64=${SUM_LINUX_X64} linux-arm64=${SUM_LINUX_ARM64} darwin-arm64=${SUM_DARWIN_ARM64} darwin-x64=${SUM_DARWIN_X64} win32-x64=${SUM_WIN32_X64}"
	expect_refused "a digests input on a call that built its own" "::error::the digests input is for a publish_only call"
	unset PO_DIGESTS

	# #952: a publish_only call, the build half done by an earlier call whose
	# digests output arrives as the input. Same artifacts, same strictness.
	# po_digests: the input exactly as sidecar-release.yml composes it.
	po_digests() {
		PO_DIGESTS="linux-x64=${SUM_LINUX_X64} linux-arm64=${SUM_LINUX_ARM64} darwin-arm64=${SUM_DARWIN_ARM64} darwin-x64=${SUM_DARWIN_X64} win32-x64=${SUM_WIN32_X64}"
	}
	PO_MODE=1
	fixture
	po_digests
	run_verify
	if [ "$RC" -eq 0 ]; then
		ok "publish_only: the artifact check passes the five artifacts, by the digests the build call reported"
	else
		no "publish_only: the artifact check passes the five artifacts, by the digests the build call reported" "$(cat "${WORK}/pub.log")"
	fi
	fixture
	po_digests
	printf 'swapped\n' >"${WORK}/pub/artifacts/sidecar-darwin-arm64/jarvis-app.tar.gz"
	expect_refused "publish_only: a leg replaced after the build call hashed it" "FAILED"
	fixture
	po_digests
	printf 'swapped\n' >"${WORK}/pub/artifacts/sidecar-win32-x64/jarvis.exe"
	expect_refused "publish_only: the signed Windows binary replaced after signing" "FAILED"
	fixture
	SUM_DARWIN_X64=""
	po_digests
	expect_refused "publish_only: a leg the build call reported no digest for" "::error::the digests input is not one sha256 for each of the five legs"
	fixture
	PO_DIGESTS=""
	expect_refused "publish_only: no digests input at all" "::error::the digests input is not one sha256 for each of the five legs"
	# Crossed over by label: the parse binds each label to its own leg, so a
	# swap of two values is a mismatch, not a quiet reassignment.
	fixture
	PO_DIGESTS="linux-x64=${SUM_LINUX_ARM64} linux-arm64=${SUM_LINUX_X64} darwin-arm64=${SUM_DARWIN_ARM64} darwin-x64=${SUM_DARWIN_X64} win32-x64=${SUM_WIN32_X64}"
	expect_refused "publish_only: two legs digests crossed over" "FAILED"
	# Out of order, an extra leg, a trailing newline, upper-case hex, a
	# short digest: the input is one exact shape, nothing near it.
	fixture
	PO_DIGESTS="linux-arm64=${SUM_LINUX_ARM64} linux-x64=${SUM_LINUX_X64} darwin-arm64=${SUM_DARWIN_ARM64} darwin-x64=${SUM_DARWIN_X64} win32-x64=${SUM_WIN32_X64}"
	expect_refused "publish_only: the legs out of order" "::error::the digests input is not one sha256 for each of the five legs"
	fixture
	po_digests
	PO_DIGESTS="${PO_DIGESTS} evil=${SUM_LINUX_X64}"
	expect_refused "publish_only: a sixth entry in the digests input" "::error::the digests input is not one sha256 for each of the five legs"
	fixture
	po_digests
	PO_DIGESTS="${PO_DIGESTS}"$'\n'
	expect_refused "publish_only: a trailing newline in the digests input" "::error::the digests input is not one sha256 for each of the five legs"
	fixture
	po_digests
	PO_DIGESTS="${PO_DIGESTS^^}"
	expect_refused "publish_only: upper-case labels and hex" "::error::the digests input is not one sha256 for each of the five legs"
	fixture
	SUM_LINUX_X64="${SUM_LINUX_X64:0:63}"
	po_digests
	expect_refused "publish_only: a digest one character short" "::error::the digests input is not one sha256 for each of the five legs"
	# One source per call: a build job of a publish_only call reporting a
	# digest means the build half ran here after all.
	fixture
	po_digests
	PO_SHA="$SUM_LINUX_X64"
	expect_refused "publish_only: a digest from a build job of its own" "::error::a publish_only call takes its digests from the digests input"
	unset PO_SHA
	# The download is still held to exactly the five files.
	fixture
	po_digests
	mkdir -p "${WORK}/pub/artifacts/sidecar-evil" && printf 'x\n' >"${WORK}/pub/artifacts/sidecar-evil/jarvis"
	expect_refused "publish_only: an extra sidecar-* artifact in the download" "not exactly the five"
	unset PO_MODE PO_DIGESTS
fi
# The other three digest checks on the release path, executed verbatim too
# (#781 re-review): the structure rules see their shape, and only running
# them shows a tampered file actually stops the job.
# verbatim_case <label> <0|nonzero> <dir> <script> [VAR=value ...]
verbatim_case() {
	local label="$1" want="$2" dir="$3" script="$4"
	shift 4
	# bash -e, no pipefail: what GitHub runs for a step with no shell: key.
	(cd "$dir" && env -i PATH="$PATH" "$@" bash -e -c "$script") >"${WORK}/v.log" 2>&1
	local rc=$?
	if { [ "$want" = 0 ] && [ "$rc" -eq 0 ]; } || { [ "$want" != 0 ] && [ "$rc" -ne 0 ]; }; then
		ok "$label"
	else
		no "$label" "exit ${rc}: $(cat "${WORK}/v.log")"
	fi
}
# inbox_suite <job> <script> <inbox under RUNNER_TEMP> <file> <copies yes|no> [VAR=value ...]
# The signing inputs arrive in a directory of their own, not the checkout
# (#817 review): the script must take exactly that one regular file, by its
# digest, and copy nothing into the working directory when it refuses. An
# artifact that also carries scripts/sign-windows.sh is the attack this
# exists for.
inbox_suite() {
	local job="$1" script="$2" box="$3" file="$4" copies="$5"
	shift 5
	local d="${WORK}/inbox" sum
	reset_inbox() { rm -rf "$d" && mkdir -p "$d/rt/$box" "$d/cwd" && printf 'payload\n' >"$d/rt/$box/$file"; }
	reset_inbox
	sum="$(sha256sum "$d/rt/$box/$file" | cut -d' ' -f1)"
	verbatim_case "$job accepts the one file it was given the digest of" 0 "$d/cwd" "$script" SHA256="$sum" RUNNER_TEMP="$d/rt" "$@"
	if [ "$copies" = yes ]; then
		if cmp -s "$d/rt/$box/$file" "$d/cwd/$file"; then ok "$job copies the checked file into place"; else no "$job copies the checked file into place"; fi
	fi
	reset_inbox
	verbatim_case "$job refuses an empty digest" 1 "$d/cwd" "$script" SHA256= RUNNER_TEMP="$d/rt" "$@"
	reset_inbox
	printf 'swapped\n' >"$d/rt/$box/$file"
	verbatim_case "$job refuses a file replaced after it was hashed" 1 "$d/cwd" "$script" SHA256="$sum" RUNNER_TEMP="$d/rt" "$@"
	reset_inbox
	mkdir -p "$d/rt/$box/scripts" && printf 'evil\n' >"$d/rt/$box/scripts/sign-windows.sh"
	verbatim_case "$job refuses an artifact that also carries a replacement script" 1 "$d/cwd" "$script" SHA256="$sum" RUNNER_TEMP="$d/rt" "$@"
	if [ -e "$d/cwd/$file" ]; then no "$job copies nothing into place when it refuses"; else ok "$job copies nothing into place when it refuses"; fi
	reset_inbox
	mv "$d/rt/$box/$file" "$d/real" && ln -s "$d/real" "$d/rt/$box/$file"
	verbatim_case "$job refuses a link in place of the file" 1 "$d/cwd" "$script" SHA256="$sum" RUNNER_TEMP="$d/rt" "$@"
}
SIGNV="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step sign-sidecar-windows 'Verify the binary')" || SIGNV=""
BRAINV="$(yq step publish-brain 'Verify the tarball')" || BRAINV=""
RELV="$(yq step github-release 'Verify sidecar binaries')" || RELV=""
if [ -z "$SIGNV" ] || [ -z "$BRAINV" ] || [ -z "$RELV" ]; then
	no "found the three remaining digest checks (sign-sidecar-windows, publish-brain, github-release)"
else
	inbox_suite sign-sidecar-windows "$SIGNV" unsigned jarvis.exe yes SIDECAR_BIN=jarvis
	d="${WORK}/v" && rm -rf "$d" && mkdir -p "$d/tmp/brain-pack" "$d/rel/artifacts/sidecar-linux-x64"

	tgz=usejarvis-brain-1.2.3.tgz
	printf 'tarball\n' >"$d/tmp/brain-pack/$tgz"
	tgz_sum="$(sha256sum "$d/tmp/brain-pack/$tgz" | cut -d' ' -f1)"
	verbatim_case "publish-brain accepts the tarball pack-brain hashed" 0 "$d" "$BRAINV" TARBALL="$tgz" SHA256="$tgz_sum" RUNNER_TEMP="$d/tmp"
	verbatim_case "publish-brain refuses an empty digest" 1 "$d" "$BRAINV" TARBALL="$tgz" SHA256= RUNNER_TEMP="$d/tmp"
	verbatim_case "publish-brain refuses a tarball name outside the package" 1 "$d" "$BRAINV" TARBALL="../evil.tgz" SHA256="$tgz_sum" RUNNER_TEMP="$d/tmp"
	printf 'swapped\n' >"$d/tmp/brain-pack/$tgz"
	verbatim_case "publish-brain refuses a tarball replaced after packing" 1 "$d" "$BRAINV" TARBALL="$tgz" SHA256="$tgz_sum" RUNNER_TEMP="$d/tmp"

	printf 'linux binary\n' >"$d/rel/artifacts/sidecar-linux-x64/jarvis"
	sums="$(cd "$d/rel/artifacts" && sha256sum ./sidecar-linux-x64/jarvis | base64 -w0)"
	verbatim_case "github-release accepts the binaries publish-sidecar published" 0 "$d/rel" "$RELV" SUMS="$sums"
	verbatim_case "github-release refuses when the sidecar reported no digests" 1 "$d/rel" "$RELV" SUMS=
	printf 'swapped\n' >"$d/rel/artifacts/sidecar-linux-x64/jarvis"
	verbatim_case "github-release refuses a binary replaced after publish-sidecar" 1 "$d/rel" "$RELV" SUMS="$sums"
fi
# The leg side, run as the runner would.
LEGDIGEST="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step build-sidecar-darwin-arm64 digest)" || LEGDIGEST=""
if [ -z "$LEGDIGEST" ]; then
	no "found build-sidecar-darwin-arm64's digest step"
else
	rm -rf "${WORK}/leg" && mkdir -p "${WORK}/leg"
	printf 'a darwin bundle\n' >"${WORK}/leg/jarvis-app.tar.gz"
	: >"${WORK}/leg/out"
	(cd "${WORK}/leg" && env -i PATH="$PATH" GITHUB_OUTPUT="${WORK}/leg/out" FILE=jarvis-app.tar.gz LEG=darwin-arm64 bash -c "$LEGDIGEST") >/dev/null 2>&1
	want="sha256=$(sha256sum "${WORK}/leg/jarvis-app.tar.gz" | cut -d' ' -f1)"
	if [ "$(cat "${WORK}/leg/out")" = "$want" ]; then
		ok "a leg job writes exactly its own digest output"
	else
		no "a leg job writes exactly its own digest output" "got: $(cat "${WORK}/leg/out"); want: ${want}"
	fi
fi

echo
echo "installer-release.yml: the signer and the publisher take artifacts only by digest (#779)"
# The installer build was split from its signing like the sidecar (#779),
# so the unsigned installer crosses build-windows -> sign-windows, and the
# signed one and the DMG cross into publish, each by a job-output digest.
# Both checks executed verbatim against fixtures.
INSTALLER_WORKFLOW="${INSTALLER_RELEASE_WORKFLOW:-${HERE}/../workflows/installer-release.yml}"
found="$(YQ_FILE="$INSTALLER_WORKFLOW" yq installer-digests)" || {
	no "installer digest structure check ran" "the bun helper failed"
	found=""
}
if [ -z "$found" ]; then
	ok "build-windows, sign-windows, build-macos and sign-macos output a digest taken last, and each consumer checks the right one first"
else
	no "installer artifact digests" "$found"
fi
echo
echo "unsigned artifacts outlive the window for re-running a failed signer (#1165)"
for wf in "$SIDECAR_WORKFLOW" "$INSTALLER_WORKFLOW"; do
	found="$(YQ_FILE="$wf" yq retention)" || {
		no "retention check ran on $(basename "$wf")" "the bun helper failed"
		continue
	}
	if [ -z "$found" ]; then
		ok "$(basename "$wf"): every unsigned-* artifact is kept 35 days on a real run, 1 on a dry run"
	else
		no "$(basename "$wf"): unsigned artifact retention" "$found"
	fi
done
# shellcheck disable=SC2016 # every mutant is literal workflow text.
{
	MUTANT_MODE=retention
	MUTANT_FROM="$SIDECAR_WORKFLOW"
	mutant 'the unsigned Windows sidecar kept 1 day again (#1165)' \
		$'          name: unsigned-win32-x64\n          path: sidecar/${{ env.SIDECAR_BIN }}.exe\n          if-no-files-found: error\n          # A failed signer or verifier can be re-run up to 30 days after the\n          # run started, and it downloads this; a re-run of all jobs instead\n          # rebuilds other bytes (#958). A dry run keeps it a day (#1165).\n          retention-days: ${{ env.DRY_RUN == \'true\' && 1 || 35 }}\n' \
		$'          name: unsigned-win32-x64\n          path: sidecar/${{ env.SIDECAR_BIN }}.exe\n          if-no-files-found: error\n          retention-days: 1\n' \
		'build-sidecar-windows: uploads unsigned-win32-x64 with retention-days'
	mutant 'the unsigned darwin bundles kept the repository default, whatever it is (#1165)' \
		$'          path: sidecar/jarvis-app.tar.gz\n          if-no-files-found: error\n          # A failed signer or verifier can be re-run up to 30 days after the\n          # run started, and it downloads this; a re-run of all jobs instead\n          # rebuilds other bytes (#958). A dry run keeps it a day (#1165).\n          retention-days: ${{ env.DRY_RUN == \'true\' && 1 || 35 }}\n' \
		$'          path: sidecar/jarvis-app.tar.gz\n          if-no-files-found: error\n' \
		'with retention-days null'
	MUTANT_FROM="$INSTALLER_WORKFLOW"
	mutant 'the unsigned installer app kept 1 day again (#1165)' \
		$'          name: unsigned-installer-darwin\n          path: sidecar/install-jarvis-app.tar.gz\n          if-no-files-found: error\n          # A failed signer or verifier can be re-run up to 30 days after the\n          # run started, and it downloads this; a re-run of all jobs instead\n          # rebuilds other bytes (#958). A dry run keeps it a day (#1165).\n          retention-days: ${{ env.DRY_RUN == \'true\' && 1 || 35 }}\n' \
		$'          name: unsigned-installer-darwin\n          path: sidecar/install-jarvis-app.tar.gz\n          if-no-files-found: error\n          retention-days: 1\n' \
		'build-macos: uploads unsigned-installer-darwin with retention-days'
	unset MUTANT_MODE MUTANT_FROM
}

# shellcheck disable=SC2016 # every mutant is literal workflow text.
{
	MUTANT_MODE=installer-digests
	MUTANT_FROM="$INSTALLER_WORKFLOW"
	mutant 'publish checking the Windows installer against the UNSIGNED build digest (#779)' \
		$'          SHA_WIN32_X64: ${{ needs.sign-windows.outputs.sha256 }}\n          SHA_DARWIN:' $'          SHA_WIN32_X64: ${{ needs.build-windows.outputs.sha256 }}\n          SHA_DARWIN:'
	mutant 'the Jarvis-Setup.exe copy checked against the UNSIGNED build digest (Windows rename)' \
		$'          SHA_WIN32_X64: ${{ needs.sign-windows.outputs.sha256 }}\n        run: |' $'          SHA_WIN32_X64: ${{ needs.build-windows.outputs.sha256 }}\n        run: |'
	mutant 'installer-latest no longer shipping Jarvis-Setup.exe, which the website links (Windows rename)' \
		$'          files: |\n            release/Pillow-Setup.exe\n            release/Jarvis-Setup.exe\n            release/Install-Jarvis.dmg\n            release/SHA256SUMS\n\n      # The version' $'          files: |\n            release/Pillow-Setup.exe\n            release/Install-Jarvis.dmg\n            release/SHA256SUMS\n\n      # The version'
	mutant 'the versioned release shipping only the old installer name (Windows rename)' \
		$'          files: |\n            release/Pillow-Setup.exe\n            release/Jarvis-Setup.exe\n            release/Install-Jarvis.dmg\n            release/SHA256SUMS\n\n      # Rolling' $'          files: |\n            release/Jarvis-Setup.exe\n            release/Install-Jarvis.dmg\n            release/SHA256SUMS\n\n      # Rolling'
	mutant 'publish not waiting for the signer, so its digest reads empty (#779)' \
		'    needs: [resolve, sign-windows, verify-windows, sign-macos, verify-macos]' '    needs: [resolve, build-windows, verify-windows, sign-macos, verify-macos]'
	mutant 'publish checking the DMG against the unsigned app build digest (#870)' \
		'          SHA_DARWIN: ${{ needs.sign-macos.outputs.sha256 }}' '          SHA_DARWIN: ${{ needs.build-macos.outputs.sha256 }}'
	mutant 'the macOS signer checking the app against no build digest (#870)' \
		'          SHA256: ${{ needs.build-macos.outputs.sha256 }}' '          SHA256: ${{ needs.resolve.outputs.version }}'
	mutant 'build-macos uploading the DMG that ships itself (#870)' \
		$'          name: unsigned-installer-darwin\n          path: sidecar/install-jarvis-app.tar.gz' $'          name: installer-darwin\n          path: sidecar/install-jarvis-app.tar.gz'
	mutant 'the DMG digest taken before the DMG is signed (#870)' \
		'      - name: Sign, notarize and staple' $'      - id: digest\n        run: "true"\n      - name: Sign, notarize and staple'
	mutant 'a matrix on the macOS signer, sharing its digest output (#870)' \
		$'  sign-macos:\n    needs: [resolve, build-macos]\n' $'  sign-macos:\n    strategy:\n      matrix:\n        shard: [a, b]\n    needs: [resolve, build-macos]\n'
	mutant 'the app digest dropped from build-macos (#779, #870)' \
		$'    outputs:\n      sha256: ${{ steps.digest.outputs.sha256 }}\n    steps:\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n        with:\n          persist-credentials: false\n      - uses: actions/setup-go@d8cbb8045d7f43706b9177cceb36c1f91a6644d5 # v7.1.0\n        with:\n          # The Actions cache is writable by any run on main, and Go reuses\n          # cached modules and build output without re-verifying them (#681).\n          cache: false\n          go-version-file: sidecar/go.mod\n          cache-dependency-path: sidecar/go.sum\n\n      - name: Build universal' \
		$'    steps:\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n        with:\n          persist-credentials: false\n      - uses: actions/setup-go@d8cbb8045d7f43706b9177cceb36c1f91a6644d5 # v7.1.0\n        with:\n          # The Actions cache is writable by any run on main, and Go reuses\n          # cached modules and build output without re-verifying them (#681).\n          cache: false\n          go-version-file: sidecar/go.mod\n          cache-dependency-path: sidecar/go.sum\n\n      - name: Build universal'
	mutant 'the signed digest taken before signing (#779)' \
		'      - name: Sign installer (Cloud KMS)' $'      - id: digest\n        run: "true"\n      - name: Sign installer (Cloud KMS)'
	mutant 'a matrix on the macOS installer build, sharing its digest output (#779 re-review)' \
		$'    runs-on: macos-26\n    permissions:\n      contents: read\n    outputs:\n      sha256: ${{ steps.digest.outputs.sha256 }}\n    steps:\n      - uses: actions/checkout' $'    runs-on: macos-26\n    strategy:\n      matrix:\n        include:\n          - arch: universal\n        shard: [a, b]\n    permissions:\n      contents: read\n    outputs:\n      sha256: ${{ steps.digest.outputs.sha256 }}\n    steps:\n      - uses: actions/checkout'
	mutant 'the signed digest step allowed to fail (#779 re-review)' \
		$'      # The SIGNED installer\'s digest: signing changes the bytes, and publish\n      # takes the artifact only by this.\n      - name: Digest\n        id: digest\n' $'      # The SIGNED installer\'s digest: signing changes the bytes, and publish\n      # takes the artifact only by this.\n      - name: Digest\n        id: digest\n        continue-on-error: true\n'
	mutant 'the publish check switched off on its own (#779)' \
		$'      - name: Verify the installers\n        env:' $'      - name: Verify the installers\n        if: false\n        env:'
	unset MUTANT_MODE MUTANT_FROM
}
SIGNCHECK="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step sign-windows 'Verify the installer')" || SIGNCHECK=""
PUBCHECK="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step publish 'Verify the installers')" || PUBCHECK=""
if [ -z "$SIGNCHECK" ]; then
	no "found installer-release.yml sign-windows step 'Verify the installer'"
else
	inbox_suite sign-windows "$SIGNCHECK" unsigned Pillow-Setup.exe yes
	# The refusal names what was missing.
	rm -rf "${WORK}/inst" && mkdir -p "${WORK}/inst/rt/unsigned" "${WORK}/inst/cwd"
	(cd "${WORK}/inst/cwd" && env -i PATH="$PATH" SHA256= RUNNER_TEMP="${WORK}/inst/rt" bash -c "$SIGNCHECK") >"${WORK}/inst.log" 2>&1
	if grep -qF "::error::build-windows reported no digest" "${WORK}/inst.log"; then ok "sign-windows names a missing build-windows digest"; else no "sign-windows names a missing build-windows digest" "$(cat "${WORK}/inst.log")"; fi
fi
if [ -z "$PUBCHECK" ]; then
	no "found installer-release.yml publish step 'Verify the installers'"
else
	inst_fixture() {
		rm -rf "${WORK}/ipub" && mkdir -p "${WORK}/ipub/artifacts/installer-win32-x64" "${WORK}/ipub/artifacts/installer-darwin"
		printf 'signed exe\n' >"${WORK}/ipub/artifacts/installer-win32-x64/Pillow-Setup.exe"
		printf 'dmg\n' >"${WORK}/ipub/artifacts/installer-darwin/Install-Jarvis.dmg"
		SUM_WIN="$(sha256sum "${WORK}/ipub/artifacts/installer-win32-x64/Pillow-Setup.exe" | cut -d' ' -f1)"
		SUM_DMG="$(sha256sum "${WORK}/ipub/artifacts/installer-darwin/Install-Jarvis.dmg" | cut -d' ' -f1)"
	}
	pub_check() {
		(cd "${WORK}/ipub" && env -i PATH="$PATH" SHA_WIN32_X64="$SUM_WIN" SHA_DARWIN="$SUM_DMG" bash -c "$PUBCHECK") >"${WORK}/ipub.log" 2>&1
		RC=$?
	}
	# pub_refused <label> <expected text>
	pub_refused() {
		pub_check
		if [ "$RC" -ne 0 ] && grep -qF -- "$2" "${WORK}/ipub.log"; then
			ok "publish refuses ${1}"
		else
			no "publish refuses ${1} with '${2}'" "exit ${RC}: $(cat "${WORK}/ipub.log")"
		fi
	}
	inst_fixture
	pub_check
	if [ "$RC" -eq 0 ]; then ok "publish accepts the two installers their jobs hashed"; else no "publish accepts the two installers their jobs hashed" "$(cat "${WORK}/ipub.log")"; fi
	inst_fixture
	printf 'unsigned\n' >"${WORK}/ipub/artifacts/installer-win32-x64/Pillow-Setup.exe"
	pub_refused "a Windows installer replaced after signing" "FAILED"
	inst_fixture
	printf 'other\n' >"${WORK}/ipub/artifacts/installer-darwin/Install-Jarvis.dmg"
	pub_refused "a DMG replaced after its build" "FAILED"
	inst_fixture
	SUM_DMG=""
	pub_refused "a DMG with no digest" "::error::no digest was reported for DARWIN"
	inst_fixture
	mkdir -p "${WORK}/ipub/artifacts/installer-evil" && printf 'x\n' >"${WORK}/ipub/artifacts/installer-evil/Pillow-Setup.exe"
	pub_refused "an extra installer-* artifact" "not exactly the two"
	inst_fixture
	rm "${WORK}/ipub/artifacts/installer-darwin/Install-Jarvis.dmg"
	pub_refused "a missing DMG" "not exactly the two"
	inst_fixture
	tmp="$SUM_WIN"; SUM_WIN="$SUM_DMG"; SUM_DMG="$tmp"
	pub_refused "the two digests crossed over" "FAILED"
fi

# The Windows rename (15 Dec 2026): the installer ships as Pillow-Setup.exe,
# and Jarvis-Setup.exe, which the website and the dashboard link to, is a copy
# of the same signed bytes, checked against the signed digest. Executed
# verbatim.
STAGE="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step publish 'Stage release assets')" || STAGE=""
if [ -z "$STAGE" ] || [ -z "$PUBCHECK" ]; then
	no "found installer-release.yml publish step 'Stage release assets'"
else
	stage_run() {
		(cd "${WORK}/ipub" && env -i PATH="$PATH" SHA_WIN32_X64="$SUM_WIN" INSTALLER_VERSION=1.2.3 bash -c "$STAGE") >"${WORK}/istage.log" 2>&1
		RC=$?
	}
	inst_fixture
	stage_run
	if [ "$RC" -eq 0 ] &&
		cmp -s "${WORK}/ipub/release/Jarvis-Setup.exe" "${WORK}/ipub/artifacts/installer-win32-x64/Pillow-Setup.exe" &&
		cmp -s "${WORK}/ipub/release/Pillow-Setup.exe" "${WORK}/ipub/artifacts/installer-win32-x64/Pillow-Setup.exe" &&
		grep -qxF "${SUM_WIN}  Jarvis-Setup.exe" "${WORK}/ipub/release/SHA256SUMS" &&
		grep -qxF "${SUM_WIN}  Pillow-Setup.exe" "${WORK}/ipub/release/SHA256SUMS"; then
		ok "publish stages Jarvis-Setup.exe as a byte-identical copy of the signed Pillow-Setup.exe"
	else
		no "publish stages Jarvis-Setup.exe as a byte-identical copy of the signed Pillow-Setup.exe" "exit ${RC}: $(cat "${WORK}/istage.log")"
	fi
	inst_fixture
	SUM_WIN="$SUM_DMG"
	stage_run
	if [ "$RC" -ne 0 ] && grep -qF "FAILED" "${WORK}/istage.log" && [ ! -e "${WORK}/ipub/release/SHA256SUMS" ]; then
		ok "publish stages nothing when the installer is not the one sign-windows signed"
	else
		no "publish stages nothing when the installer is not the one sign-windows signed" "exit ${RC}: $(cat "${WORK}/istage.log")"
	fi
	inst_fixture
	SUM_WIN=""
	stage_run
	if [ "$RC" -ne 0 ]; then
		ok "publish stages nothing without the signed digest"
	else
		no "publish stages nothing without the signed digest" "exit ${RC}: $(cat "${WORK}/istage.log")"
	fi
fi

# #870: the macOS signers take the unsigned bundles by digest, then unpack
# only a bundle and nothing beside it. Executed verbatim, shasum included
# (what a macOS runner has).
MACCHECK="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step sign-macos 'Verify the installer app')" || MACCHECK=""
MACUNPACK="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step sign-macos 'Unpack the installer app')" || MACUNPACK=""
SDCHECK="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step sign-sidecar-darwin 'Verify the bundles')" || SDCHECK=""
SDUNPACK="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step sign-sidecar-darwin 'Unpack the bundles')" || SDUNPACK=""
if ! command -v shasum >/dev/null; then
	no "shasum is on PATH, for the macOS signer digest checks (#870)"
elif [ -z "$MACCHECK" ] || [ -z "$MACUNPACK" ] || [ -z "$SDCHECK" ] || [ -z "$SDUNPACK" ]; then
	no "found the macOS signer digest checks and unpack steps (sign-macos, sign-sidecar-darwin) (#870)"
else
	inbox_suite sign-macos "$MACCHECK" unsigned install-jarvis-app.tar.gz no
	# sign-sidecar-darwin: two bundles, each bound to its own leg digest.
	sd="${WORK}/sd"
	sd_fixture() {
		rm -rf "$sd" && mkdir -p "$sd/rt/unsigned/darwin-arm64" "$sd/rt/unsigned/darwin-x64" "$sd/cwd"
		printf 'arm64 bundle\n' >"$sd/rt/unsigned/darwin-arm64/jarvis-app.tar.gz"
		printf 'x64 bundle\n' >"$sd/rt/unsigned/darwin-x64/jarvis-app.tar.gz"
		SD_ARM="$(sha256sum "$sd/rt/unsigned/darwin-arm64/jarvis-app.tar.gz" | cut -d' ' -f1)"
		SD_X64="$(sha256sum "$sd/rt/unsigned/darwin-x64/jarvis-app.tar.gz" | cut -d' ' -f1)"
	}
	sd_case() { verbatim_case "sign-sidecar-darwin $1" "$2" "$sd/cwd" "$SDCHECK" SHA_DARWIN_ARM64="$SD_ARM" SHA_DARWIN_X64="$SD_X64" RUNNER_TEMP="$sd/rt"; }
	sd_fixture
	sd_case "accepts the two bundles their legs hashed" 0
	sd_fixture
	printf 'swapped\n' >"$sd/rt/unsigned/darwin-x64/jarvis-app.tar.gz"
	sd_case "refuses a bundle replaced after its leg hashed it" 1
	sd_fixture
	tmp="$SD_ARM"; SD_ARM="$SD_X64"; SD_X64="$tmp"
	sd_case "refuses the two leg digests crossed over" 1
	sd_fixture
	SD_ARM=""
	sd_case "refuses an empty leg digest" 1
	sd_fixture
	printf 'evil\n' >"$sd/rt/unsigned/darwin-arm64/entitlements.plist"
	sd_case "refuses an artifact that carries a second file" 1
	sd_fixture
	rm "$sd/rt/unsigned/darwin-x64/jarvis-app.tar.gz"
	sd_case "refuses a missing bundle" 1
	sd_fixture
	mv "$sd/rt/unsigned/darwin-arm64/jarvis-app.tar.gz" "$sd/real" && ln -s "$sd/real" "$sd/rt/unsigned/darwin-arm64/jarvis-app.tar.gz"
	sd_case "refuses a link in place of a bundle" 1

	# The unpack steps: Jarvis.app (or Install Jarvis.app) alone, of plain
	# files and directories, and nothing written outside the work directory.
	mk_tgz() { # mk_tgz <out> <dir to archive from> <member...>
		local out="$1" from="$2"
		shift 2
		mkdir -p "$(dirname "$out")" && tar -C "$from" -czf "$out" "$@"
	}
	up="${WORK}/up"
	up_reset() { rm -rf "$up" && mkdir -p "$up/src/Jarvis.app/Contents/MacOS" "$up/src/Install Jarvis.app/Contents/MacOS" "$up/cwd" && printf 'bin\n' >"$up/src/Jarvis.app/Contents/MacOS/jarvis" && printf 'bin\n' >"$up/src/Install Jarvis.app/Contents/MacOS/install-jarvis"; }
	sd_tgz() { mk_tgz "$up/rt/unsigned/darwin-arm64/jarvis-app.tar.gz" "$up/src" "$@" && mk_tgz "$up/rt/unsigned/darwin-x64/jarvis-app.tar.gz" "$up/src" Jarvis.app; }
	up_reset; sd_tgz Jarvis.app
	verbatim_case "sign-sidecar-darwin unpacks a bundle that is Jarvis.app alone" 0 "$up/cwd" "$SDUNPACK" RUNNER_TEMP="$up/rt"
	if [ -f "$up/rt/work/darwin-arm64/Jarvis.app/Contents/MacOS/jarvis" ] && [ -f "$up/rt/work/darwin-x64/Jarvis.app/Contents/MacOS/jarvis" ]; then ok "sign-sidecar-darwin unpacks each leg into its own work directory"; else no "sign-sidecar-darwin unpacks each leg into its own work directory"; fi
	up_reset; printf 'x\n' >"$up/src/evil.sh"; sd_tgz Jarvis.app evil.sh
	verbatim_case "sign-sidecar-darwin refuses a bundle archive with a member beside Jarvis.app" 1 "$up/cwd" "$SDUNPACK" RUNNER_TEMP="$up/rt"
	if [ -e "$up/rt/work/darwin-arm64/evil.sh" ]; then no "sign-sidecar-darwin unpacks nothing it refuses"; else ok "sign-sidecar-darwin unpacks nothing it refuses"; fi
	up_reset; ln -s /etc/passwd "$up/src/Jarvis.app/Contents/MacOS/link"; sd_tgz Jarvis.app
	verbatim_case "sign-sidecar-darwin refuses a link inside Jarvis.app" 1 "$up/cwd" "$SDUNPACK" RUNNER_TEMP="$up/rt"
	up_reset; mkdir -p "$up/src/Jarvis.appx" && printf 'x\n' >"$up/src/Jarvis.appx/y"; sd_tgz Jarvis.app Jarvis.appx
	verbatim_case "sign-sidecar-darwin refuses a member whose name only starts with Jarvis.app" 1 "$up/cwd" "$SDUNPACK" RUNNER_TEMP="$up/rt"
	up_reset; mkdir -p "$up/rt/unsigned/darwin-arm64" && tar -C "$up/src" -czf "$up/rt/unsigned/darwin-arm64/jarvis-app.tar.gz" --transform 's|^Jarvis.app/Contents/MacOS/jarvis$|Jarvis.app/../../../escaped|' Jarvis.app && mk_tgz "$up/rt/unsigned/darwin-x64/jarvis-app.tar.gz" "$up/src" Jarvis.app
	# tar itself refuses this member too, so this pins the outcome; the
	# name check is what "unpacks nothing it refuses" pins (#870 review).
	verbatim_case "sign-sidecar-darwin refuses a member that climbs out with .." 1 "$up/cwd" "$SDUNPACK" RUNNER_TEMP="$up/rt"
	if [ -e "$up/escaped" ] || [ -e "$up/rt/escaped" ]; then no "sign-sidecar-darwin writes nothing outside its work directory"; else ok "sign-sidecar-darwin writes nothing outside its work directory"; fi
	# A hard link passes both the name check and a type check of what lands
	# (it is a regular file), so the archive listing decides (#870 review).
	up_reset; ln "$up/src/Jarvis.app/Contents/MacOS/jarvis" "$up/src/Jarvis.app/Contents/MacOS/hard"; sd_tgz Jarvis.app
	verbatim_case "sign-sidecar-darwin refuses a hard link inside Jarvis.app" 1 "$up/cwd" "$SDUNPACK" RUNNER_TEMP="$up/rt"
	if grep -qF "not a plain file or directory" "${WORK}/v.log"; then ok "sign-sidecar-darwin names the hard link as what it refuses"; else no "sign-sidecar-darwin names the hard link as what it refuses" "$(cat "${WORK}/v.log")"; fi
	in_tgz() { mk_tgz "$up/rt/unsigned/install-jarvis-app.tar.gz" "$up/src" "$@"; }
	up_reset; in_tgz "Install Jarvis.app"
	verbatim_case "sign-macos unpacks an archive that is Install Jarvis.app alone" 0 "$up/cwd" "$MACUNPACK" RUNNER_TEMP="$up/rt"
	if [ -f "$up/rt/work/Install Jarvis.app/Contents/MacOS/install-jarvis" ]; then ok "sign-macos unpacks the app into its work directory"; else no "sign-macos unpacks the app into its work directory"; fi
	up_reset; in_tgz "Install Jarvis.app" Jarvis.app
	verbatim_case "sign-macos refuses an archive with a second app" 1 "$up/cwd" "$MACUNPACK" RUNNER_TEMP="$up/rt"
	up_reset; ln -s /etc "$up/src/Install Jarvis.app/Contents/etc"; in_tgz "Install Jarvis.app"
	verbatim_case "sign-macos refuses a link inside the app" 1 "$up/cwd" "$MACUNPACK" RUNNER_TEMP="$up/rt"
	up_reset; ln "$up/src/Install Jarvis.app/Contents/MacOS/install-jarvis" "$up/src/Install Jarvis.app/Contents/h"; in_tgz "Install Jarvis.app"
	verbatim_case "sign-macos refuses a hard link inside the app" 1 "$up/cwd" "$MACUNPACK" RUNNER_TEMP="$up/rt"
	# shasum takes the algorithm from the digest length in check mode, so a
	# SHA-1 must be refused before it gets there (#870 review).
	sha1="$(sha1sum "$up/src/Install Jarvis.app/Contents/MacOS/install-jarvis" | cut -d' ' -f1)"
	rm -rf "${WORK}/s1" && mkdir -p "${WORK}/s1/rt/unsigned" "${WORK}/s1/cwd" && cp "$up/src/Install Jarvis.app/Contents/MacOS/install-jarvis" "${WORK}/s1/rt/unsigned/install-jarvis-app.tar.gz"
	verbatim_case "sign-macos refuses a SHA-1 digest of the right file" 1 "${WORK}/s1/cwd" "$MACCHECK" SHA256="$sha1" RUNNER_TEMP="${WORK}/s1/rt"
	sd_fixture
	SD_ARM="$(sha1sum "$sd/rt/unsigned/darwin-arm64/jarvis-app.tar.gz" | cut -d' ' -f1)"
	sd_case "refuses a SHA-1 digest of the right bundle" 1
fi

echo
echo "post-sign verification runs without id-token, on what ships, before publishing (#817)"
for f in "$SIDECAR_WORKFLOW" "$INSTALLER_WORKFLOW"; do
	found="$(YQ_FILE="$f" yq postsign)" || {
		no "$(basename "$f"): post-sign check ran" "the bun helper failed"
		continue
	}
	if [ -z "$found" ]; then
		ok "$(basename "$f"): the signer defers, the verify job holds no token, checks the shipped digest, and gates the publish"
	else
		no "$(basename "$f"): post-sign verification" "$found"
	fi
done
# shellcheck disable=SC2016 # every mutant is literal workflow text.
{
	MUTANT_MODE=postsign
	MUTANT_FROM="$SIDECAR_WORKFLOW"
	mutant 'the KMS signer left to skip on a publish_only call only by propagation (#952 review)' \
		$'    # later adds a status function that would carry it past its skipped need.\n    if: needs.resolve.outputs.build == \'true\'' $'    # later adds a status function that would carry it past its skipped need.\n    if: needs.resolve.outputs.should_release == \'true\'' \
		'sign-sidecar-windows: runs under'
	mutant 'publish-sidecar not waiting for the signature check (#817)' \
		'    needs: [resolve, verify-sidecar-windows, verify-sidecar-darwin, build-sidecar-linux-x64,' '    needs: [resolve, verify-sidecar-darwin, build-sidecar-linux-x64,'
	mutant 'the sidecar signer verifying in place again, in the job holding id-token (#817)' \
		'scripts/sign-windows.sh --defer-verify "${SIDECAR_BIN}.exe"' 'scripts/sign-windows.sh "${SIDECAR_BIN}.exe"'
	mutant 'the sidecar signature check given id-token (#817)' \
		$'  verify-sidecar-windows:\n    needs: [resolve, sign-sidecar-windows]\n    if: needs.resolve.outputs.build == \'true\'\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n' \
		$'  verify-sidecar-windows:\n    needs: [resolve, sign-sidecar-windows]\n    if: needs.resolve.outputs.build == \'true\'\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      id-token: write\n'
	mutant 'the sidecar signer reporting it never signs, so the check always skips (#817)' \
		'      signed: ${{ steps.winsign.outputs.ready }}' '      signed: "false"'
	mutant 'the sidecar signature check verifying an artifact other than the one that ships (#817)' \
		$'          name: sidecar-win32-x64\n          path: ${{ runner.temp }}/signed\n' $'          name: unsigned-win32-x64\n          path: ${{ runner.temp }}/signed\n'
	mutant 'the sidecar signature check job allowed to fail as a whole (#817 review)' \
		$'  verify-sidecar-windows:\n    needs: [resolve, sign-sidecar-windows]\n' $'  verify-sidecar-windows:\n    needs: [resolve, sign-sidecar-windows]\n    continue-on-error: true\n'
	# The one status-function form publish-sidecar may carry (#952) is pinned
	# whole; each of these is a nearby edit that would let it run past a
	# failed or skipped dependency on a call that is not publish_only.
	PS_IF="    if: (needs.resolve.outputs.publish == 'true' && success()) || (inputs.publish_only == true && inputs.publish == true && inputs.digests != '' && !cancelled() && !failure())"
	mutant 'publish-sidecar running past a failed signature check (#817 review)' \
		"$PS_IF" "    if: \${{ !cancelled() && needs.resolve.outputs.publish == 'true' }}" \
		'publish-sidecar: runs under'
	mutant 'publish-sidecar running past skipped jobs on any call, the publish_only term dropped (#952)' \
		"$PS_IF" "    if: (needs.resolve.outputs.publish == 'true' && success()) || (inputs.publish == true && inputs.digests != '' && !cancelled() && !failure())" \
		'publish-sidecar: runs under'
	mutant 'publish-sidecar running past a failed build on a publish_only call (#952)' \
		"$PS_IF" "    if: (needs.resolve.outputs.publish == 'true' && success()) || (inputs.publish_only == true && inputs.publish == true && inputs.digests != '' && !cancelled())" \
		'publish-sidecar: runs under'
	mutant 'a publish_only call publishing with no digests, that is when nothing was built (#952 follow-up)' \
		"$PS_IF" "    if: (needs.resolve.outputs.publish == 'true' && success()) || (inputs.publish_only == true && inputs.publish == true && !cancelled() && !failure())" \
		'publish-sidecar: runs under'
	mutant 'a dispatch publishing past a skipped build, success() dropped from the first branch (#952 follow-up)' \
		"$PS_IF" "    if: (needs.resolve.outputs.publish == 'true' && !failure()) || (inputs.publish_only == true && inputs.publish == true && inputs.digests != '' && !cancelled() && !failure())" \
		'publish-sidecar: runs under'
	mutant 'publish-sidecar running whatever happened above it (#952)' \
		"$PS_IF" "    if: always() && needs.resolve.outputs.publish == 'true'" \
		'publish-sidecar: runs under'
	mutant 'publish-sidecar no longer gated on the publish half (#952)' \
		"$PS_IF" "    if: (needs.resolve.outputs.should_release == 'true' && success()) || (inputs.publish_only == true && inputs.publish == true && inputs.digests != '' && !cancelled() && !failure())" \
		'publish-sidecar: runs under'
	mutant 'the sidecar signature check job run under a condition of its own (#817 review)' \
		$'  verify-sidecar-windows:\n    needs: [resolve, sign-sidecar-windows]\n    if: needs.resolve.outputs.build == \'true\'\n' $'  verify-sidecar-windows:\n    needs: [resolve, sign-sidecar-windows]\n    if: always()\n'
	mutant 'the sidecar signature check pinned to another chain file (#871)' \
		$'          SIGN_REQUIRE_TRUSTED_CHAIN: "1"\n' $'          SIGN_REQUIRE_TRUSTED_CHAIN: "1"\n          CODESIGN_CERT_FILE: ${{ runner.temp }}/signed/chain.pem\n' \
		'the step env sets CODESIGN_CERT_FILE'
	mutant 'the sidecar workflow env pointing the pin elsewhere (#871)' \
		$'\nenv:\n' $'\nenv:\n  CODESIGN_CERT_FILE: /tmp/chain.pem\n' \
		'the workflow env sets CODESIGN_CERT_FILE'
	mutant 'the sidecar signature check relaxed to an untrusted chain (#817)' \
		$'          SIGN_REQUIRE_TRUSTED_CHAIN: "1"\n        run: |\n          set -euo pipefail\n          ../.github/scripts/require-signing-pin.sh' $'          SIGN_REQUIRE_TRUSTED_CHAIN: "0"\n        run: |\n          set -euo pipefail\n          ../.github/scripts/require-signing-pin.sh'
	MUTANT_FROM="$INSTALLER_WORKFLOW"
	mutant 'the installer publish not waiting for the signature check (#817)' \
		'    needs: [resolve, sign-windows, verify-windows, sign-macos, verify-macos]' '    needs: [resolve, sign-windows, sign-macos, verify-macos]'
	mutant 'the installer signature check against the UNSIGNED build digest (#817)' \
		'          SHA256: ${{ needs.sign-windows.outputs.sha256 }}' '          SHA256: ${{ needs.build-windows.outputs.sha256 }}'
	mutant 'the installer signature check switched off on its own (#817)' \
		$'      - name: Verify the Authenticode signature\n        if: needs.sign-windows.outputs.signed == \'true\'' $'      - name: Verify the Authenticode signature\n        if: false'
	mutant 'the installer signature check allowed to fail (#817)' \
		$'      - name: Verify the Authenticode signature\n        if: needs.sign-windows.outputs.signed == \'true\'' $'      - name: Verify the Authenticode signature\n        continue-on-error: true\n        if: needs.sign-windows.outputs.signed == \'true\''
	mutant 'the installer signature check given a write scope (#817)' \
		$'  verify-windows:\n    needs: [resolve, sign-windows]\n    if: needs.resolve.outputs.should_release == \'true\'\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n' \
		$'  verify-windows:\n    needs: [resolve, sign-windows]\n    if: needs.resolve.outputs.should_release == \'true\'\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: write\n'
	mutant 'the installer signature check run without its publisher pin (#817)' \
		$'          SIGNING_PUBLISHER_CN: ${{ vars.SIGNING_PUBLISHER_CN }}\n          ALLOW_UNPINNED_WINDOWS: ${{ vars.ALLOW_UNPINNED_WINDOWS }}\n          # Sectigo' $'          ALLOW_UNPINNED_WINDOWS: ${{ vars.ALLOW_UNPINNED_WINDOWS }}\n          # Sectigo'
	mutant 'the installer signer allowed to fail as a whole (#817 review)' \
		$'  sign-windows:\n    needs: [resolve, build-windows]\n' $'  sign-windows:\n    needs: [resolve, build-windows]\n    continue-on-error: true\n'
	mutant 'the installer publish running after a failure (#817 review)' \
		$'    needs: [resolve, sign-windows, verify-windows, sign-macos, verify-macos]\n    if: needs.resolve.outputs.should_release == \'true\'' $'    needs: [resolve, sign-windows, verify-windows, sign-macos, verify-macos]\n    if: always() && needs.resolve.outputs.should_release == \'true\''
	mutant 'the installer digest check made skippable (#817)' \
		$'      - name: Verify the signed installer digest\n' $'      - name: Verify the signed installer digest\n        if: false\n'
	mutant 'the installer signature check pinned to another chain file (#871)' \
		$'          SIGN_REQUIRE_TRUSTED_CHAIN: "1"\n' $'          SIGN_REQUIRE_TRUSTED_CHAIN: "1"\n          CODESIGN_CERT_FILE: ${{ runner.temp }}/signed/chain.pem\n' \
		'the step env sets CODESIGN_CERT_FILE'
	mutant 'the installer signature check job env pointing the pin elsewhere (#871)' \
		$'  verify-windows:\n    needs: [resolve, sign-windows]\n' $'  verify-windows:\n    needs: [resolve, sign-windows]\n    env:\n      CODESIGN_CERT_FILE: /tmp/chain.pem\n' \
		'the job env sets CODESIGN_CERT_FILE'
	mutant 'the installer signature check pinning a chain it was handed in its script (#871)' \
		'          scripts/sign-windows.sh --verify-only "${RUNNER_TEMP}/signed/Pillow-Setup.exe"' '          CODESIGN_CERT_FILE="${RUNNER_TEMP}/signed/chain.pem" scripts/sign-windows.sh --verify-only "${RUNNER_TEMP}/signed/Pillow-Setup.exe"' \
		'sets CODESIGN_CERT_FILE in its script'
	mutant 'the installer signature check told another chain through GITHUB_ENV (#871)' \
		'      - name: Verify the Authenticode signature' $'      - run: echo "CODESIGN_CERT_FILE=/tmp/chain.pem" >> "$GITHUB_ENV"\n      - name: Verify the Authenticode signature' \
		'a step before the signature check writes GITHUB_ENV'
	mutant 'the installer signature check handed another PATH (#871 review)' \
		'      - name: Verify the Authenticode signature' $'      - run: echo "/tmp/bin" >> "$GITHUB_PATH"\n      - name: Verify the Authenticode signature' \
		'writes GITHUB_ENV or GITHUB_PATH'
	mutant 'the installer signature check after an action that can export env (#871 review)' \
		'      - name: Verify the Authenticode signature' $'      - uses: someone/setup-tools@0123456789012345678901234567890123456789\n      - name: Verify the Authenticode signature' \
		'before the signature check (only checkout and download-artifact)'
	mutant 'the installer signature check in a container (#871 review)' \
		$'  verify-windows:\n    needs: [resolve, sign-windows]\n' $'  verify-windows:\n    needs: [resolve, sign-windows]\n    container: ubuntu:24.04\n' \
		'runs in a container'
	unset MUTANT_MODE MUTANT_FROM
}
# The two digest checks, executed verbatim.
SIDEV="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step verify-sidecar-windows 'Verify the signed binary digest')" || SIDEV=""
INSTV="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step verify-windows 'Verify the signed installer digest')" || INSTV=""
if [ -z "$SIDEV" ] || [ -z "$INSTV" ]; then
	no "found the two post-sign digest checks (verify-sidecar-windows, verify-windows)"
else
	inbox_suite verify-sidecar-windows "$SIDEV" signed jarvis.exe no SIDECAR_BIN=jarvis
	inbox_suite verify-windows "$INSTV" signed Pillow-Setup.exe no
fi

echo
echo "Windows signing readiness fails a real run that would ship unsigned (#869)"
# Both signers decide here whether to sign at all, and every signing and
# verification step follows that decision, so a readiness step that says
# "not ready" on a real run ships an unsigned binary with only a warning.
# Executed verbatim, under bash -e as the runner runs it, against every
# combination of the two preconditions, the dry run and the escape hatch.
# shellcheck disable=SC2016 # the escape hatch text is matched literally.
{
	MUTANT_MODE=postsign
	MUTANT_FROM="$SIDECAR_WORKFLOW"
	mutant 'the sidecar readiness step allowed to fail (#869)' \
		$'      - name: Windows signing readiness\n        id: winsign\n' $'      - name: Windows signing readiness\n        id: winsign\n        continue-on-error: true\n' \
		'the readiness step has continue-on-error'
	mutant 'the sidecar readiness step switched off on its own (#869)' \
		$'      - name: Windows signing readiness\n        id: winsign\n' $'      - name: Windows signing readiness\n        id: winsign\n        if: env.DRY_RUN != \'true\'\n' \
		'the readiness step runs under'
	mutant 'the sidecar escape hatch read from something other than its variable (#869)' \
		$'          ALLOW_UNSIGNED_WINDOWS: ${{ vars.ALLOW_UNSIGNED_WINDOWS }}\n        run: |\n          set -euo pipefail\n          missing=' $'          ALLOW_UNSIGNED_WINDOWS: "true"\n        run: |\n          set -euo pipefail\n          missing=' \
		'the readiness step env must be exactly'
	MUTANT_FROM="$INSTALLER_WORKFLOW"
	mutant 'the installer readiness step allowed to fail (#869)' \
		$'      - name: Windows signing readiness\n        id: winsign\n' $'      - name: Windows signing readiness\n        id: winsign\n        continue-on-error: true\n' \
		'the readiness step has continue-on-error'
	mutant 'the installer escape hatch dropped from the readiness env (#869)' \
		$'          GCP_KMS_KEYRING: ${{ vars.GCP_KMS_KEYRING }}\n          ALLOW_UNSIGNED_WINDOWS: ${{ vars.ALLOW_UNSIGNED_WINDOWS }}\n        run: |\n          set -euo pipefail\n          missing=' $'          GCP_KMS_KEYRING: ${{ vars.GCP_KMS_KEYRING }}\n        run: |\n          set -euo pipefail\n          missing=' \
		'the readiness step env must be exactly'
	mutant 'the installer readiness step handed a token as well (#869)' \
		$'          GCP_KMS_KEYRING: ${{ vars.GCP_KMS_KEYRING }}\n          ALLOW_UNSIGNED_WINDOWS: ${{ vars.ALLOW_UNSIGNED_WINDOWS }}\n        run: |\n          set -euo pipefail\n          missing=' $'          GCP_KMS_KEYRING: ${{ vars.GCP_KMS_KEYRING }}\n          ALLOW_UNSIGNED_WINDOWS: ${{ vars.ALLOW_UNSIGNED_WINDOWS }}\n          GH_TOKEN: ${{ github.token }}\n        run: |\n          set -euo pipefail\n          missing=' \
		'the readiness step env must be exactly'
	mutant 'the installer signer told it is a rehearsal through GITHUB_ENV (#869 review)' \
		'      - name: Windows signing readiness' $'      - run: echo "DRY_RUN=true" >> "$GITHUB_ENV"\n      - name: Windows signing readiness' \
		'a step before readiness writes GITHUB_ENV'
	mutant 'the installer signer job env setting the escape hatch (#869 review)' \
		$'  sign-windows:\n    needs: [resolve, build-windows]\n' $'  sign-windows:\n    needs: [resolve, build-windows]\n    env:\n      ALLOW_UNSIGNED_WINDOWS: "true"\n' \
		'the job env sets ALLOW_UNSIGNED_WINDOWS'
	mutant 'the installer unsigned-binary refusal switched off (#869 review)' \
		$'      - name: Refuse an unsigned binary on a real run\n' $'      - name: Refuse an unsigned binary on a real run\n        if: needs.sign-windows.outputs.signed == \'true\'\n' \
		'the unsigned-binary refusal can be skipped'
	mutant 'the installer unsigned-binary refusal removed (#869 review)' \
		'      - name: Refuse an unsigned binary on a real run' '      - name: Something else' \
		'no step refusing an unsigned binary on a real run'
	MUTANT_FROM="$SIDECAR_WORKFLOW"
	mutant 'the sidecar unsigned-binary refusal told the signer always signed (#869 review)' \
		'          SIGNED: ${{ needs.sign-sidecar-windows.outputs.signed }}' '          SIGNED: "true"' \
		'the unsigned-binary refusal env must be exactly'
	mutant 'the sidecar unsigned-binary refusal allowed to fail (#869 review)' \
		$'      - name: Refuse an unsigned binary on a real run\n' $'      - name: Refuse an unsigned binary on a real run\n        continue-on-error: true\n' \
		'the unsigned-binary refusal can be skipped or allowed to fail'
	unset MUTANT_MODE MUTANT_FROM
}
SREADY="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step sign-sidecar-windows winsign)" || SREADY=""
IREADY="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step sign-windows winsign)" || IREADY=""
if [ -z "$SREADY" ] || [ -z "$IREADY" ]; then
	no "found both Windows signing readiness steps (sign-sidecar-windows, sign-windows)"
else
	# ready_case <job> <script> <want rc 0|1> <want output> <keyring> <chain yes|no> <dry run> <hatch> <label> [text the log must carry]
	ready_case() {
		local job="$1" script="$2" want="$3" wantout="$4" keyring="$5" chain="$6" dry="$7" hatch="$8" label="$9" text="${10:-}"
		local d="${WORK}/ready"
		rm -rf "$d" && mkdir -p "$d/cwd/sidecar/packaging/windows"
		[ "$chain" = yes ] && printf 'chain\n' >"$d/cwd/sidecar/packaging/windows/codesign-chain.pem"
		: >"$d/out"
		(cd "$d/cwd" && env -i PATH="$PATH" GITHUB_OUTPUT="$d/out" GCP_KMS_KEYRING="$keyring" DRY_RUN="$dry" \
			ALLOW_UNSIGNED_WINDOWS="$hatch" bash -e -c "$script") >"$d/log" 2>&1
		local rc=$?
		local got
		got="$(cat "$d/out")"
		if { [ "$want" = 0 ] && [ "$rc" -ne 0 ]; } || { [ "$want" != 0 ] && [ "$rc" -eq 0 ]; }; then
			no "$job: $label" "exit ${rc}, wanted $([ "$want" = 0 ] && echo 0 || echo non-zero): $(cat "$d/log")"
		elif [ "$got" != "$wantout" ]; then
			no "$job: $label" "GITHUB_OUTPUT was '${got}', wanted '${wantout}'; log: $(cat "$d/log")"
		elif [ -n "$text" ] && ! grep -qF -- "$text" "$d/log"; then
			no "$job: $label, saying '${text}'" "$(cat "$d/log")"
		elif [ "$want" != 0 ] && [ "$(grep -c '^::error::' "$d/log")" -ne 1 ]; then
			no "$job: $label, with exactly one ::error::" "$(cat "$d/log")"
		else
			ok "$job: $label"
		fi
	}
	KR=projects/p/locations/global/keyRings/k
	for pair in "sign-sidecar-windows:SREADY" "sign-windows:IREADY"; do
		job="${pair%%:*}"
		var="${pair#*:}"
		script="${!var}"
		ready_case "$job" "$script" 0 "ready=true" "$KR" yes false "" "signs a real run when both preconditions hold"
		ready_case "$job" "$script" 0 "ready=true" "$KR" yes true "" "signs a dry run when both preconditions hold"
		# The real-run refusals: each names its cause and every way forward.
		ready_case "$job" "$script" 1 "" "" yes false "" "refuses a real run with GCP_KMS_KEYRING unset" "::error::Windows signing is not configured (GCP_KMS_KEYRING unset)"
		ready_case "$job" "$script" 1 "" "" yes false "" "names the escape hatch when it refuses" "ALLOW_UNSIGNED_WINDOWS"
		ready_case "$job" "$script" 1 "" "" yes false "" "says to set the keyring variable when it is the one missing" "Set the GCP_KMS_KEYRING repository variable"
		ready_case "$job" "$script" 1 "" "$KR" no false "" "refuses a real run with the certificate chain missing" "::error::GCP_KMS_KEYRING is set but sidecar/packaging/windows/codesign-chain.pem is missing"
		ready_case "$job" "$script" 1 "" "$KR" no false "" "says to commit the chain when it is the one missing" "commit sidecar/packaging/windows/codesign-chain.pem"
		ready_case "$job" "$script" 1 "" "" no false "" "refuses a real run with neither, naming the keyring first" "GCP_KMS_KEYRING unset"
		# A rehearsal needs no signing configuration: it warns, as before.
		ready_case "$job" "$script" 0 "ready=false" "" yes true "" "lets a dry run continue unsigned with the keyring unset" "::warning::Windows signing is not configured (GCP_KMS_KEYRING unset)"
		ready_case "$job" "$script" 0 "ready=false" "$KR" no true "" "lets a dry run continue unsigned with the chain missing" "::warning::GCP_KMS_KEYRING is set but sidecar/packaging/windows/codesign-chain.pem is missing"
		ready_case "$job" "$script" 0 "ready=false" "" yes true "" "tells a dry run that a real release would stop there" "a real release would stop here"
		# The escape hatch: exactly the string true, recorded as a warning.
		ready_case "$job" "$script" 0 "ready=false" "" yes false true "ships unsigned on purpose with ALLOW_UNSIGNED_WINDOWS=true" "because ALLOW_UNSIGNED_WINDOWS is true"
		ready_case "$job" "$script" 0 "ready=false" "$KR" no false true "ships unsigned on purpose with the chain missing and the hatch set" "::warning::GCP_KMS_KEYRING is set but"
		for h in TRUE True 1 yes " true" "true " false; do
			ready_case "$job" "$script" 1 "" "" yes false "$h" "refuses the escape hatch spelled $(printf '%q' "$h")" "::error::"
		done
		# The hatch never turns signing off when signing is possible, and a
		# hatch left set after the config is fixed is pointed out.
		ready_case "$job" "$script" 0 "ready=true" "$KR" yes false true "still signs when the hatch is set but signing is configured" "::warning::ALLOW_UNSIGNED_WINDOWS is set but signing is configured"
		ready_case "$job" "$script" 0 "ready=false" "" yes true true "takes the dry-run branch when a dry run also has the hatch set" "This dry run continues"
	done
fi
# The token-less verify jobs refuse the signer answer on their own (#869
# review), executed verbatim.
SREFUSE="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step verify-sidecar-windows 'Refuse an unsigned binary on a real run')" || SREFUSE=""
IREFUSE="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step verify-windows 'Refuse an unsigned binary on a real run')" || IREFUSE=""
if [ -z "$SREFUSE" ] || [ -z "$IREFUSE" ]; then
	no "found both unsigned-binary refusals (verify-sidecar-windows, verify-windows)"
else
	# refuse_case <job> <script> <want 0|1> <signed> <dry run> <hatch> <label>
	refuse_case() {
		verbatim_case "$1: $7" "$3" "$WORK" "$2" SIGNED="$4" DRY_RUN="$5" ALLOW_UNSIGNED_WINDOWS="$6"
		if [ "$3" != 0 ] && ! grep -qF "::error::" "${WORK}/v.log"; then no "$1: $7, with an ::error::" "$(cat "${WORK}/v.log")"; fi
	}
	for pair in "verify-sidecar-windows:SREFUSE" "verify-windows:IREFUSE"; do
		job="${pair%%:*}"
		var="${pair#*:}"
		script="${!var}"
		refuse_case "$job" "$script" 0 true false "" "passes a signed binary on a real run"
		refuse_case "$job" "$script" 1 false false "" "refuses an unsigned binary on a real run"
		refuse_case "$job" "$script" 1 "" false "" "refuses when the signer reported nothing"
		refuse_case "$job" "$script" 0 false true "" "passes an unsigned binary on a dry run"
		refuse_case "$job" "$script" 0 false false true "passes an unsigned binary under ALLOW_UNSIGNED_WINDOWS=true"
		refuse_case "$job" "$script" 1 false false TRUE "refuses the hatch spelled TRUE"
	done
fi

echo
echo "an empty signer pin fails a real run, at every build and check that uses it (#922)"
pin_files=("$SIDECAR_WORKFLOW" "$INSTALLER_WORKFLOW")
for f in "${HERE}"/../workflows/*.yml; do
	case "$(basename "$f")" in sidecar-release.yml | installer-release.yml) ;; *) pin_files+=("$f") ;; esac
done
[ "${#pin_files[@]}" -ge 5 ] || no "found the other workflows to scan for signer pins" "${pin_files[*]}"
for f in "${pin_files[@]}"; do
	found="$(YQ_FILE="$f" yq pins)" || {
		no "$(basename "$f"): pin gate check ran" "the bun helper failed"
		continue
	}
	if [ -z "$found" ]; then
		ok "$(basename "$f"): every pinned build and post-sign check runs the pin gate first, from the repository variables"
	else
		no "$(basename "$f"): pin gate sites" "$found"
	fi
done
echo
echo "the signer key pin list comes from the committed chain, and nothing else (#1165)"
# spki_of <pem>: the SHA-256 of the first certificate key, by node:crypto,
# not openssl, so the script and this agree on the bytes and not on a tool.
spki_of() {
	PEM="$1" bun -e '
const { X509Certificate, createHash } = require("node:crypto");
const pem = require("node:fs").readFileSync(process.env.PEM, "utf8").match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/)[0];
const der = new X509Certificate(pem).publicKey.export({ type: "spki", format: "der" });
process.stdout.write(createHash("sha256").update(der).digest("hex"));
'
}
SPKI_SH="${HERE}/codesign-spki-pins.sh"
pdir="${WORK}/spki"
mkdir -p "$pdir"
real="${HERE}/../../sidecar/packaging/windows"
got="$("$SPKI_SH" "$real" 2>/dev/null)"
want="$(spki_of "${real}/codesign-chain.pem")"
if [[ "$want" =~ ^[0-9a-f]{64}$ ]] && [ "$got" = "$want" ]; then ok "the committed chain gives one pin, its leaf key (${want})"; else no "the committed chain gives one pin, its leaf key" "got '${got}', want '${want}'"; fi
if [ -e "${real}/codesign-next-leaf.pem" ]; then no "no key rotation is under way (codesign-next-leaf.pem is committed)" "remove it once the rotation is done, or update this test"; fi
cp "${real}/codesign-chain.pem" "${pdir}/codesign-chain.pem"
openssl req -x509 -newkey rsa:2048 -nodes -keyout "${pdir}/next.key" -out "${pdir}/codesign-next-leaf.pem" -days 1 -subj "/CN=Next" >/dev/null 2>&1
next="$(spki_of "${pdir}/codesign-next-leaf.pem")"
got="$("$SPKI_SH" "$pdir" 2>/dev/null)"
if [ "$got" = "${want},${next}" ]; then ok "a rotation pins the current and the next key, in that order"; else no "a rotation pins the current and the next key, in that order" "got '${got}'"; fi
cp "${real}/codesign-chain.pem" "${pdir}/codesign-next-leaf.pem"
got="$("$SPKI_SH" "$pdir" 2>/dev/null)"
if [ "$got" = "$want" ]; then ok "a next leaf on the same key adds no second pin"; else no "a next leaf on the same key adds no second pin" "got '${got}'"; fi
printf 'not a certificate\n' >"${pdir}/codesign-next-leaf.pem"
if got="$("$SPKI_SH" "$pdir" 2>/dev/null)" || [ -n "$got" ]; then no "an unreadable next leaf fails, printing no pin" "exit 0 or printed '${got}'"; else ok "an unreadable next leaf fails, printing no pin"; fi
rm -f "${pdir}/codesign-next-leaf.pem" "${pdir}/codesign-chain.pem"
if got="$("$SPKI_SH" "$pdir" 2>/dev/null)" || [ -n "$got" ]; then no "a missing chain fails, printing no pin" "exit 0 or printed '${got}'"; else ok "a missing chain fails, printing no pin"; fi
printf 'not a certificate\n' >"${pdir}/codesign-chain.pem"
if got="$("$SPKI_SH" "$pdir" 2>/dev/null)" || [ -n "$got" ]; then no "an unreadable chain fails, printing no pin" "exit 0 or printed '${got}'"; else ok "an unreadable chain fails, printing no pin"; fi
rm -rf "$pdir"

# (#1165) build-sidecar.sh is read from the scripts directory, so its mutants
# are copies of that directory.
bs_mutant() {
	local label="$1" reason="$4" d="${WORK}/bs-mutant"
	rm -rf "$d" && mkdir -p "$d"
	if ! FROM="${HERE}/build-sidecar.sh" TO="${d}/build-sidecar.sh" OLD="$2" NEW="$3" bun -e '
const s = await Bun.file(process.env.FROM).text();
if (s.split(process.env.OLD).length !== 2) process.exit(2);
await Bun.write(process.env.TO, s.replace(process.env.OLD, () => process.env.NEW));
'; then
		no "mutant '${label}' could be applied (build-sidecar.sh no longer has the text it mutates)"
		return
	fi
	local found
	found="$(YQ_FILE="$SIDECAR_WORKFLOW" BUILD_SCRIPTS_DIR="$d" yq pins)"
	if grep -qF -- "$reason" <<<"$found"; then ok "reports: ${label}"; else no "reports: ${label}" "wanted '${reason}', got: ${found}"; fi
	rm -rf "$d"
}
# shellcheck disable=SC2016 # literal script text.
{
	bs_mutant 'the sidecar linking the publisher CN but no signer key pin (#1165)' \
		$'\t\t\tLDFLAGS="$LDFLAGS -X \'github.com/jarvis/sidecar/internal/update.expectedPublisherSPKI=${SPKI}\'"\n' '' \
		'build-sidecar.sh does not read the signer key pin from codesign-spki-pins.sh'
	bs_mutant 'the sidecar key pin taken whatever the CN (#1165)' \
		$'\t\tif [ -n "$PIN" ]; then\n\t\t\tSPKI=' $'\t\tif true; then\n\t\t\tSPKI=' \
		'build-sidecar.sh does not link the signer key pin exactly when $PIN is set'
	bs_mutant 'the sidecar not checking the key pin reached the binary (#1165)' \
		'	if [ -n "${SPKI}" ] && ! grep -qF "${SPKI}" /tmp/sidecar-strings.txt; then' '	if false; then' \
		'build-sidecar.sh does not check that the signer key pin reached the binary'
}
# shellcheck disable=SC2016 # every mutant is literal workflow text.
{
	MUTANT_MODE=pins
	MUTANT_FROM="$INSTALLER_WORKFLOW"
	mutant 'the installer linking the publisher CN but no signer key pin (#1165)' \
		$'            LDFLAGS="$LDFLAGS -X \'github.com/jarvis/sidecar/internal/update.expectedPublisherSPKI=${SPKI}\'"\n' '' \
		'build-windows: step "Build installer" does not read the signer key pin from codesign-spki-pins.sh'
	mutant 'the installer key pin read from elsewhere than the committed chain (#1165)' \
		'            SPKI="$(../.github/scripts/codesign-spki-pins.sh packaging/windows)"' '            SPKI="${SIGNING_SPKI:-}"' \
		'build-windows: step "Build installer" does not read the signer key pin from codesign-spki-pins.sh'
	mutant 'the installer key pin read only on a dry run (#1165)' \
		$'          if [ -n "${SIGNING_PUBLISHER_CN}" ]; then\n            SPKI=' $'          if [ "${DRY_RUN}" = "true" ]; then\n            SPKI=' \
		'build-windows: step "Build installer" does not link the signer key pin exactly when ${SIGNING_PUBLISHER_CN} is set'
	mutant 'the installer not checking the key pin reached Pillow-Setup.exe (#1165)' \
		'          if [ -n "${SPKI}" ] && ! grep -qF "${SPKI}" /tmp/installer-strings.txt; then' '          if false; then' \
		'build-windows: step "Build installer" does not check that the signer key pin reached the binary'
	mutant 'the installer Windows build back to warning on an empty pin (#922)' \
		$'          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          export CC=' $'          [ -n "${SIGNING_PUBLISHER_CN}" ] || echo "::warning::unpinned"\n          export CC=' \
		'build-windows: step "Build installer" does not run require-signing-pin.sh'
	mutant 'the installer Windows build pin gate told to carry on (#922)' \
		$'          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          export CC=' $'          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe || true\n          export CC=' \
		'build-windows: step "Build installer" does not run require-signing-pin.sh'
	mutant 'the installer Windows build escape hatch fixed to true (#922)' \
		$'          SIGNING_PUBLISHER_CN: ${{ vars.SIGNING_PUBLISHER_CN }}\n          ALLOW_UNPINNED_WINDOWS: ${{ vars.ALLOW_UNPINNED_WINDOWS }}\n        run: |\n          set -euo pipefail\n          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          export' $'          SIGNING_PUBLISHER_CN: ${{ vars.SIGNING_PUBLISHER_CN }}\n          ALLOW_UNPINNED_WINDOWS: "true"\n        run: |\n          set -euo pipefail\n          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          export' \
		'does not take ALLOW_UNPINNED_WINDOWS from vars.ALLOW_UNPINNED_WINDOWS'
	mutant 'the installer Windows build told it is a dry run (#922)' \
		$'  build-windows:\n' $'  build-windows:\n    env:\n      DRY_RUN: "true"\n' \
		'build-windows: the job env sets DRY_RUN'
	mutant 'the installer macOS build pin gate dropped (#922)' \
		$'          ../.github/scripts/require-signing-pin.sh APPLE_TEAM_ID ALLOW_UNPINNED_MACOS "Install Jarvis.app"\n' '' \
		'build-macos: step "Build universal installer app" does not run require-signing-pin.sh'
	mutant 'the installer signature check verifying before the pin gate (#922)' \
		$'          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          scripts/sign-windows.sh --verify-only "${RUNNER_TEMP}/signed/Pillow-Setup.exe"' $'          scripts/sign-windows.sh --verify-only "${RUNNER_TEMP}/signed/Pillow-Setup.exe"\n          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe' \
		'verify-windows: step "Verify the Authenticode signature" does its work before the pin gate'
	mutant 'the installer macOS build gated on the Windows hatch (#922)' \
		'../.github/scripts/require-signing-pin.sh APPLE_TEAM_ID ALLOW_UNPINNED_MACOS "Install Jarvis.app"' '../.github/scripts/require-signing-pin.sh APPLE_TEAM_ID ALLOW_UNPINNED_WINDOWS "Install Jarvis.app"' \
		'build-macos: step "Build universal installer app" does not run require-signing-pin.sh APPLE_TEAM_ID ALLOW_UNPINNED_MACOS'
	mutant 'the installer signature check back to warning on an empty CN (#922)' \
		$'          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          scripts/sign-windows.sh' $'          scripts/sign-windows.sh' \
		'verify-windows: step "Verify the Authenticode signature" does not run require-signing-pin.sh'
	mutant 'the installer Windows build with errexit turned off before the gate (#922 review)' \
		$'          set -euo pipefail\n          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          export CC=' $'          set -euo pipefail\n          set +e\n          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          export CC=' \
		'not straight after set -euo pipefail'
	mutant 'the installer Windows build gate continued onto an || true line (#922 review)' \
		$'          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          export CC=' $'          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe \\\n            || true\n          export CC=' \
		'build-windows: step "Build installer" does not run require-signing-pin.sh'
	mutant 'the installer macOS build exporting the hatch in its script (#922 review)' \
		$'          ../.github/scripts/require-signing-pin.sh APPLE_TEAM_ID ALLOW_UNPINNED_MACOS "Install Jarvis.app"\n' $'          ../.github/scripts/require-signing-pin.sh APPLE_TEAM_ID ALLOW_UNPINNED_MACOS "Install Jarvis.app"\n          export DRY_RUN=true\n' \
		'assigns what the pin gate reads'
	mutant 'the installer signature check turning errexit off after the gate (#922 review)' \
		$'          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          scripts/sign-windows.sh' $'          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          set +o errexit\n          scripts/sign-windows.sh' \
		'turns errexit off'
	mutant 'the installer signature check without set -e (#922)' \
		$'        run: |\n          set -euo pipefail\n          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          scripts/sign-windows.sh' $'        run: |\n          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS Pillow-Setup.exe\n          scripts/sign-windows.sh' \
		'does not start with set -euo pipefail'
	MUTANT_FROM="$SIDECAR_WORKFLOW"
	mutant 'the sidecar macOS legs without their escape hatch variable (#922)' \
		$'          APPLE_TEAM_ID: ${{ vars.APPLE_TEAM_ID }}\n          ALLOW_UNPINNED_MACOS: ${{ vars.ALLOW_UNPINNED_MACOS }}\n        run: ../.github/scripts/build-sidecar.sh' $'          APPLE_TEAM_ID: ${{ vars.APPLE_TEAM_ID }}\n          ALLOW_UNPINNED_MACOS: "true"\n        run: ../.github/scripts/build-sidecar.sh' \
		'build-sidecar-darwin-arm64: step "Build sidecar (${{ matrix.goos }}/${{ matrix.goarch }})" does not take ALLOW_UNPINNED_MACOS'
	mutant 'the sidecar macOS legs given a team id from somewhere else (#922)' \
		$'          APPLE_TEAM_ID: ${{ vars.APPLE_TEAM_ID }}\n          ALLOW_UNPINNED_MACOS: ${{ vars.ALLOW_UNPINNED_MACOS }}\n        run: ../.github/scripts/build-sidecar.sh' $'          APPLE_TEAM_ID: ${{ inputs.team }}\n          ALLOW_UNPINNED_MACOS: ${{ vars.ALLOW_UNPINNED_MACOS }}\n        run: ../.github/scripts/build-sidecar.sh' \
		'does not take APPLE_TEAM_ID from vars.APPLE_TEAM_ID'
	mutant 'the sidecar Windows build hatch dropped (#922)' \
		$'          SIGNING_PUBLISHER_CN: ${{ vars.SIGNING_PUBLISHER_CN }}\n          ALLOW_UNPINNED_WINDOWS: ${{ vars.ALLOW_UNPINNED_WINDOWS }}\n        run: ../.github/scripts/build-sidecar.sh' $'          SIGNING_PUBLISHER_CN: ${{ vars.SIGNING_PUBLISHER_CN }}\n        run: ../.github/scripts/build-sidecar.sh' \
		'build-sidecar-windows: step "Build sidecar (windows/amd64)" does not take ALLOW_UNPINNED_WINDOWS'
	mutant 'the sidecar Windows build told to carry on past its pin gate (#922)' \
		$'          ALLOW_UNPINNED_WINDOWS: ${{ vars.ALLOW_UNPINNED_WINDOWS }}\n        run: ../.github/scripts/build-sidecar.sh\n' $'          ALLOW_UNPINNED_WINDOWS: ${{ vars.ALLOW_UNPINNED_WINDOWS }}\n        run: ../.github/scripts/build-sidecar.sh || true\n' \
		'build-sidecar-windows: step "Build sidecar (windows/amd64)" is not exactly ../.github/scripts/build-sidecar.sh'
	mutant 'the sidecar signature check pin gate dropped (#922)' \
		$'          ../.github/scripts/require-signing-pin.sh SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS "${SIDECAR_BIN}.exe"\n' '' \
		'verify-sidecar-windows: step "Verify the Authenticode signature" does not run require-signing-pin.sh'
	mutant 'the sidecar macOS leg told it is a linux build (#922 review)' \
		$'            npm_pkg: darwin-arm64\n            runner: macos-26\n            setup: darwin\n' $'            npm_pkg: darwin-arm64\n            runner: macos-26\n            setup: linux\n' \
		'build-sidecar-darwin-arm64: builds with SETUP'
	mutant 'a new sidecar job linking a pin outside the gate (#922 review)' \
		$'  # --- Windows: cross-compile (no OIDC) ---\n' $'  sneaky:\n    runs-on: ubuntu-24.04\n    steps:\n      - name: Build\n        run: go build -ldflags "-X x.expectedTeamID=" .\n  # --- Windows: cross-compile (no OIDC) ---\n' \
		'sneaky: step "Build" links a signer pin'
	mutant 'the sidecar signature check told it is a dry run (#922)' \
		$'  verify-sidecar-windows:\n    needs: [resolve, sign-sidecar-windows]\n' $'  verify-sidecar-windows:\n    needs: [resolve, sign-sidecar-windows]\n    env:\n      DRY_RUN: "true"\n' \
		'verify-sidecar-windows: the job env sets DRY_RUN'
	unset MUTANT_MODE MUTANT_FROM
}
# The gate itself, executed against every case.
PIN_GATE="${HERE}/require-signing-pin.sh"
# pin_case <want rc> <label> <text the log must carry> <args...> -- [VAR=value ...]
pin_case() {
	local want="$1" label="$2" text="$3"
	shift 3
	local args=()
	while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
		args+=("$1")
		shift
	done
	[ "${1:-}" = "--" ] && shift
	env -i PATH="$PATH" "$@" bash "$PIN_GATE" ${args[@]+"${args[@]}"} >"${WORK}/pin.log" 2>&1
	local rc=$?
	if [ "$rc" != "$want" ]; then
		no "pin gate: $label" "exit ${rc}, wanted ${want}: $(cat "${WORK}/pin.log")"
	elif [ -n "$text" ] && ! grep -qF -- "$text" "${WORK}/pin.log"; then
		no "pin gate: $label, saying '${text}'" "$(cat "${WORK}/pin.log")"
	elif [ "$want" = 1 ] && [ "$(grep -c '^::error::' "${WORK}/pin.log")" -ne 1 ]; then
		no "pin gate: $label, with exactly one ::error::" "$(cat "${WORK}/pin.log")"
	elif [ "$want" = 0 ] && grep -q '^::error::' "${WORK}/pin.log"; then
		no "pin gate: $label, with no ::error::" "$(cat "${WORK}/pin.log")"
	else
		ok "pin gate: $label"
	fi
}
for pair in "SIGNING_PUBLISHER_CN:ALLOW_UNPINNED_WINDOWS:Usejarvis Inc." "APPLE_TEAM_ID:ALLOW_UNPINNED_MACOS:ABCDE12345"; do
	P="${pair%%:*}"
	rest="${pair#*:}"
	H="${rest%%:*}"
	V="${rest#*:}"
	pin_case 0 "$P set passes a real run" "" "$P" "$H" thing -- "$P=$V" DRY_RUN=false
	pin_case 0 "$P set with $H also set says the hatch changed nothing" "::warning::${H} is set but ${P} is configured" "$P" "$H" thing -- "$P=$V" "$H=true" DRY_RUN=false
	pin_case 1 "$P empty fails a real run" "::error::${P} is empty" "$P" "$H" thing -- "$P=" DRY_RUN=false
	pin_case 1 "$P empty fails a real run and names the hatch" "set the repository variable ${H} to true" "$P" "$H" thing -- "$P=" DRY_RUN=false
	pin_case 1 "$P unset fails a run that does not say it is a dry run" "::error::${P} is empty" "$P" "$H" thing --
	# Only "" is empty to a client; anything else is linked as it stands, so
	# a malformed pin fails every run, the hatch and a dry run included.
	for bad in "   " " ${V}" "${V} " "${V}\"x" "${V}'x" "${V}\\x" $'A\tB' $'\u00a0'"${V}" "${V}"$'\u200b'; do
		for extra in DRY_RUN=false DRY_RUN=true "$H=true"; do
			pin_case 1 "$P $(printf '%q' "$bad") is refused as malformed ($extra)" "::error::${P} is set but malformed" "$P" "$H" thing -- "$P=$bad" "$extra"
		done
	done
	pin_case 0 "$P empty lets a dry run continue" "a real release would stop here unless ${H} is true" "$P" "$H" thing -- "$P=" DRY_RUN=true
	pin_case 0 "$P empty ships unpinned on purpose with $H=true" "Shipping it unpinned because ${H} is true" "$P" "$H" thing -- "$P=" "$H=true" DRY_RUN=false
	for h in TRUE True 1 yes " true" "true " false; do
		pin_case 1 "$P empty refuses $H spelled $(printf '%q' "$h")" "::error::" "$P" "$H" thing -- "$P=" "$H=$h" DRY_RUN=false
	done
	for d in TRUE 1 yes " true"; do
		pin_case 1 "$P empty refuses DRY_RUN spelled $(printf '%q' "$d")" "::error::" "$P" "$H" thing -- "$P=" "DRY_RUN=$d"
	done
done
for bad in abcde12345 ABCDE1234 ABCDE123456 ABCDE-1234; do
	pin_case 1 "APPLE_TEAM_ID $bad is not a team id" "ten upper-case letters and digits" APPLE_TEAM_ID ALLOW_UNPINNED_MACOS thing -- "APPLE_TEAM_ID=$bad" DRY_RUN=true
done
# A non-ASCII capital, under a locale whose [A-Z] would match it.
pin_case 1 "APPLE_TEAM_ID with a non-ASCII capital is not a team id, in a UTF-8 locale" "::error::APPLE_TEAM_ID is set but malformed" APPLE_TEAM_ID ALLOW_UNPINNED_MACOS thing -- $'APPLE_TEAM_ID=\u00c4BCDE1234X' LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 DRY_RUN=true
pin_case 1 "the Windows hatch does not unpin macOS" "::error::APPLE_TEAM_ID is empty" APPLE_TEAM_ID ALLOW_UNPINNED_MACOS thing -- APPLE_TEAM_ID= ALLOW_UNPINNED_WINDOWS=true DRY_RUN=false
pin_case 2 "refuses a crossed pair" "does not know the pair" SIGNING_PUBLISHER_CN ALLOW_UNPINNED_MACOS thing -- SIGNING_PUBLISHER_CN= ALLOW_UNPINNED_MACOS=true DRY_RUN=false
pin_case 2 "refuses some other variable named as the hatch" "does not know the pair" SIGNING_PUBLISHER_CN DRY_RUN thing -- SIGNING_PUBLISHER_CN= DRY_RUN=true
pin_case 2 "refuses a call without what it guards" "usage" SIGNING_PUBLISHER_CN ALLOW_UNPINNED_WINDOWS -- SIGNING_PUBLISHER_CN=x

# build-sidecar.sh runs the gate before it compiles, for each pinned target.
# Stubs for go (writes the -ldflags into the output, so the pin check after
# the build sees it) and strings (prints the file), in a sidecar/ of its own.
mkdir -p "${WORK}/bs/bin" "${WORK}/bs/sidecar"
printf '1.2.3\n' >"${WORK}/bs/sidecar/VERSION"
cat >"${WORK}/bs/bin/go" <<'EOF'
#!/usr/bin/env bash
out="" ld=""
while [ "$#" -gt 0 ]; do
	case "$1" in -o) out="$2"; shift 2 ;; -ldflags) ld="$2"; shift 2 ;; *) shift ;; esac
done
printf 'built\n' >>"$GO_LOG"
printf '%s\n' "$ld" >"$out"
EOF
cat >"${WORK}/bs/bin/strings" <<'EOF'
#!/usr/bin/env bash
cat "$1"
EOF
chmod +x "${WORK}/bs/bin/go" "${WORK}/bs/bin/strings"
# bs_case <want 0|1> <built yes|no> <label> [VAR=value ...]
bs_case() {
	local want="$1" built="$2" label="$3"
	shift 3
	rm -f "${WORK}/bs/go.log" "${WORK}/bs/sidecar/out"
	(cd "${WORK}/bs/sidecar" && env -i PATH="${WORK}/bs/bin:$PATH" GO_LOG="${WORK}/bs/go.log" GOARCH=amd64 OUT=out "$@" \
		bash "${HERE}/build-sidecar.sh") >"${WORK}/bs/log" 2>&1
	local rc=$?
	local did=no
	[ -s "${WORK}/bs/go.log" ] && did=yes
	if { [ "$want" = 0 ] && [ "$rc" -ne 0 ]; } || { [ "$want" != 0 ] && [ "$rc" -eq 0 ]; }; then
		no "build-sidecar.sh: $label" "exit ${rc}: $(cat "${WORK}/bs/log")"
	elif [ "$did" != "$built" ]; then
		no "build-sidecar.sh: $label" "go build ran: ${did}, wanted ${built}: $(cat "${WORK}/bs/log")"
	else
		ok "build-sidecar.sh: $label"
	fi
}
# #1165: a pinned Windows build reads the signer key pin from the chain the
# sidecar commits, so the fixture has none until the cases that need it.
bs_case 1 no "refuses a pinned Windows build with no committed chain, before compiling (#1165)" GOOS=windows SETUP=windows-cross "SIGNING_PUBLISHER_CN=Usejarvis Inc." DRY_RUN=false
mkdir -p "${WORK}/bs/sidecar/packaging/windows"
cp "${HERE}/../../sidecar/packaging/windows/codesign-chain.pem" "${WORK}/bs/sidecar/packaging/windows/"
bs_case 1 no "refuses a real Windows build with no publisher pin, before compiling" GOOS=windows SETUP=windows-cross SIGNING_PUBLISHER_CN= DRY_RUN=false
bs_case 0 yes "builds Windows unpinned on a dry run" GOOS=windows SETUP=windows-cross SIGNING_PUBLISHER_CN= DRY_RUN=true
bs_case 0 yes "builds Windows unpinned with ALLOW_UNPINNED_WINDOWS=true" GOOS=windows SETUP=windows-cross SIGNING_PUBLISHER_CN= ALLOW_UNPINNED_WINDOWS=true DRY_RUN=false
bs_case 0 yes "builds Windows with the publisher pin" GOOS=windows SETUP=windows-cross "SIGNING_PUBLISHER_CN=Usejarvis Inc." DRY_RUN=false
if grep -qF "expectedPublisherCN=Usejarvis Inc." "${WORK}/bs/sidecar/out" 2>/dev/null; then ok "build-sidecar.sh: links the publisher pin"; else no "build-sidecar.sh: links the publisher pin" "$(cat "${WORK}/bs/sidecar/out" 2>/dev/null)"; fi
bs_spki="$(spki_of "${HERE}/../../sidecar/packaging/windows/codesign-chain.pem")"
if [[ "$bs_spki" =~ ^[0-9a-f]{64}$ ]] && grep -qF "expectedPublisherSPKI=${bs_spki}'" "${WORK}/bs/sidecar/out" 2>/dev/null; then ok "build-sidecar.sh: links the signer key pin of the committed leaf (#1165)"; else no "build-sidecar.sh: links the signer key pin of the committed leaf (#1165)" "$(cat "${WORK}/bs/sidecar/out" 2>/dev/null)"; fi
bs_case 0 yes "builds Windows unpinned on a dry run, with no key pin either (#1165)" GOOS=windows SETUP=windows-cross SIGNING_PUBLISHER_CN= DRY_RUN=true
if grep -qF "expectedPublisherSPKI" "${WORK}/bs/sidecar/out" 2>/dev/null; then no "build-sidecar.sh: an unpinned build links no key pin (#1165)" "$(cat "${WORK}/bs/sidecar/out")"; else ok "build-sidecar.sh: an unpinned build links no key pin (#1165)"; fi
bs_case 1 no "refuses a real macOS build with no team pin, before compiling" GOOS=darwin SETUP=darwin APPLE_TEAM_ID= DRY_RUN=false
bs_case 1 no "refuses a real macOS build with only the Windows hatch set" GOOS=darwin SETUP=darwin APPLE_TEAM_ID= ALLOW_UNPINNED_WINDOWS=true DRY_RUN=false
bs_case 0 yes "builds macOS unpinned with ALLOW_UNPINNED_MACOS=true" GOOS=darwin SETUP=darwin APPLE_TEAM_ID= ALLOW_UNPINNED_MACOS=true DRY_RUN=false
bs_case 0 yes "builds macOS with the team pin" GOOS=darwin SETUP=darwin APPLE_TEAM_ID=ABCDE12345 DRY_RUN=false
bs_case 0 yes "builds Linux, which has no pin, on a real run" GOOS=linux SETUP=linux DRY_RUN=false

echo
echo "macOS signing fails closed on a real run, and the team that signed is checked (#921)"
# Both macOS signers decide in a readiness step whether to sign, and a
# token-less, secret-less job refuses an unsigned answer on a real run and
# checks the team that signed what ships. The structure is checked here;
# the readiness, the refusal and the team check are executed verbatim below.
for f in "$SIDECAR_WORKFLOW" "$INSTALLER_WORKFLOW"; do
	found="$(YQ_FILE="$f" yq macsign)" || {
		no "$(basename "$f"): macOS signing structure check ran" "the bun helper failed"
		continue
	}
	if [ -z "$found" ]; then
		ok "$(basename "$f"): the signer decides once, a job holding no secret refuses an unsigned bundle and checks the team, and the publish waits for it"
	else
		no "$(basename "$f"): macOS signing fails closed" "$found"
	fi
done
# shellcheck disable=SC2016 # every mutant is literal workflow text.
{
	MUTANT_MODE=macsign
	MUTANT_FROM="$SIDECAR_WORKFLOW"
	mutant 'the sidecar macOS readiness step allowed to fail (#921)' \
		$'      - name: macOS signing readiness\n        id: applesign\n' $'      - name: macOS signing readiness\n        id: applesign\n        continue-on-error: true\n' \
		'the readiness step has continue-on-error'
	mutant 'the sidecar macOS readiness step skipped on a real run (#921)' \
		$'      - name: macOS signing readiness\n        id: applesign\n' $'      - name: macOS signing readiness\n        id: applesign\n        if: env.DRY_RUN == \'true\'\n' \
		'the readiness step runs under'
	mutant 'the sidecar macOS escape hatch read from a literal (#921)' \
		$'          HAVE_ASC_API_KEY_P8: ${{ secrets.ASC_API_KEY_P8 != \'\' }}\n          ALLOW_UNSIGNED_MACOS: ${{ vars.ALLOW_UNSIGNED_MACOS }}\n        run: |\n          set -euo pipefail\n          absent=""' $'          HAVE_ASC_API_KEY_P8: ${{ secrets.ASC_API_KEY_P8 != \'\' }}\n          ALLOW_UNSIGNED_MACOS: "true"\n        run: |\n          set -euo pipefail\n          absent=""' \
		'the readiness step env must be exactly'
	mutant 'the sidecar macOS readiness told the certificate is there whatever it is (#921)' \
		$'          HAVE_APPLE_CERT_P12: ${{ secrets.APPLE_CERT_P12 != \'\' }}\n          HAVE_APPLE_CERT_PASSWORD' $'          HAVE_APPLE_CERT_P12: "true"\n          HAVE_APPLE_CERT_PASSWORD' \
		'the readiness step env must be exactly'
	mutant 'the sidecar macOS readiness handed a secret value (#921)' \
		$'          ALLOW_UNSIGNED_MACOS: ${{ vars.ALLOW_UNSIGNED_MACOS }}\n        run: |\n          set -euo pipefail\n          absent=""' $'          ALLOW_UNSIGNED_MACOS: ${{ vars.ALLOW_UNSIGNED_MACOS }}\n          APPLE_CERT_P12: ${{ secrets.APPLE_CERT_P12 }}\n        run: |\n          set -euo pipefail\n          absent=""' \
		'the readiness step env must be exactly'
	mutant 'the sidecar macOS signer told it is a rehearsal through GITHUB_ENV (#921)' \
		'      - name: macOS signing readiness' $'      - run: echo "DRY_RUN=true" >> "$GITHUB_ENV"\n      - name: macOS signing readiness' \
		'a step before readiness writes GITHUB_ENV'
	mutant 'the sidecar macOS signer job env setting the escape hatch (#921)' \
		$'  sign-sidecar-darwin:\n    needs: [resolve, build-sidecar-darwin-arm64, build-sidecar-darwin-x64]\n' $'  sign-sidecar-darwin:\n    needs: [resolve, build-sidecar-darwin-arm64, build-sidecar-darwin-x64]\n    env:\n      ALLOW_UNSIGNED_MACOS: "true"\n' \
		'the job env sets ALLOW_UNSIGNED_MACOS'
	mutant 'the sidecar macOS signer gated on the old presence flag again (#921)' \
		$'      - name: Sign and notarize (Developer ID)\n        if: steps.applesign.outputs.ready == \'true\'' $'      - name: Sign and notarize (Developer ID)\n        if: env.HAVE_APPLE_SIGNING == \'true\'' \
		'holds the signing secrets under'
	mutant 'the sidecar macOS signer reporting signed whatever happened (#921)' \
		'      signed: ${{ steps.applesign.outputs.ready }}' '      signed: "true"' \
		'output signed must be'
	mutant 'the sidecar unsigned-bundle refusal switched off (#921)' \
		$'      - name: Refuse an unsigned bundle on a real run\n' $'      - name: Refuse an unsigned bundle on a real run\n        if: needs.sign-sidecar-darwin.outputs.signed == \'true\'\n' \
		'the unsigned-bundle refusal can be skipped'
	mutant 'the sidecar unsigned-bundle refusal told the signer always signed (#921)' \
		'          SIGNED: ${{ needs.sign-sidecar-darwin.outputs.signed }}' '          SIGNED: "true"' \
		'the unsigned-bundle refusal env must be exactly'
	mutant 'the sidecar team check removed (#921)' \
		'            ../.github/scripts/verify-macos-signature.sh app "${dest}/Jarvis.app"' '            codesign --verify --strict "${dest}/Jarvis.app"' \
		'never runs verify-macos-signature.sh'
	mutant 'the sidecar team check skipped when signing worked (#921)' \
		$'      - name: Verify the Developer ID signature and team\n        if: needs.sign-sidecar-darwin.outputs.signed == \'true\'' $'      - name: Verify the Developer ID signature and team\n        if: needs.sign-sidecar-darwin.outputs.signed != \'true\'' \
		'checks the signature under'
	mutant 'the sidecar team check told another team (#921)' \
		$'          APPLE_TEAM_ID: ${{ vars.APPLE_TEAM_ID }}\n          ALLOW_UNPINNED_MACOS: ${{ vars.ALLOW_UNPINNED_MACOS }}\n        run: |\n          set -euo pipefail\n          ../.github/scripts/require-signing-pin.sh APPLE_TEAM_ID ALLOW_UNPINNED_MACOS "Jarvis.app"' $'          APPLE_TEAM_ID: ABCDE12345\n          ALLOW_UNPINNED_MACOS: ${{ vars.ALLOW_UNPINNED_MACOS }}\n        run: |\n          set -euo pipefail\n          ../.github/scripts/require-signing-pin.sh APPLE_TEAM_ID ALLOW_UNPINNED_MACOS "Jarvis.app"' \
		'the signature check env must be exactly'
	mutant 'the sidecar team check given a secret (#921)' \
		$'    if: needs.resolve.outputs.build == \'true\'\n    runs-on: macos-26\n    permissions:\n      contents: read\n    steps:\n      # For require-signing-pin.sh and verify-macos-signature.sh.' $'    if: needs.resolve.outputs.build == \'true\'\n    runs-on: macos-26\n    permissions:\n      contents: read\n    env:\n      X: ${{ secrets.ASC_KEY_ID }}\n    steps:\n      # For require-signing-pin.sh and verify-macos-signature.sh.' \
		'verify-sidecar-darwin: reads a secret'
	mutant 'the sidecar team check run on the unsigned bundles (#921)' \
		$'          name: sidecar-darwin-x64\n          path: ${{ runner.temp }}/signed/darwin-x64' $'          name: unsigned-darwin-x64\n          path: ${{ runner.temp }}/signed/darwin-x64' \
		'what ships, into runner.temp/signed'
	mutant 'publish-sidecar not waiting for the macOS check (#921)' \
		' verify-sidecar-windows, verify-sidecar-darwin, build-sidecar-linux-x64' ' verify-sidecar-windows, build-sidecar-linux-x64' \
		'publish-sidecar: does not wait for verify-sidecar-darwin'
	MUTANT_FROM="$INSTALLER_WORKFLOW"
	mutant 'the installer macOS readiness step allowed to fail (#921)' \
		$'      - name: macOS signing readiness\n        id: applesign\n' $'      - name: macOS signing readiness\n        id: applesign\n        continue-on-error: true\n' \
		'the readiness step has continue-on-error'
	mutant 'the installer macOS signer gated on something else (#921)' \
		$'      - name: Sign, notarize and staple\n        if: steps.applesign.outputs.ready == \'true\'' $'      - name: Sign, notarize and staple\n        if: always()' \
		'holds the signing secrets under'
	mutant 'the installer macOS signer job allowed to fail (#921)' \
		$'  sign-macos:\n    needs: [resolve, build-macos]\n' $'  sign-macos:\n    needs: [resolve, build-macos]\n    continue-on-error: true\n' \
		'sign-macos: continue-on-error on the job'
	mutant 'the installer unsigned-bundle refusal removed (#921)' \
		$'      # #921, checked again in a job that holds no secret: an empty answer\n      # (the signer did not say) is a refusal too.\n      - name: Refuse an unsigned bundle on a real run' $'      - name: Something else' \
		'no step refusing an unsigned bundle on a real run'
	mutant 'the installer team check run before the digest check (#921)' \
		$'      - name: Verify the signed DMG digest\n' $'      - run: ../.github/scripts/verify-macos-signature.sh dmg x\n        if: needs.sign-macos.outputs.signed == \'true\'\n        env:\n          APPLE_TEAM_ID: ${{ vars.APPLE_TEAM_ID }}\n          ALLOW_UNPINNED_MACOS: ${{ vars.ALLOW_UNPINNED_MACOS }}\n      - name: Verify the signed DMG digest\n' \
		'is not a shasum -a 256 -c'
	mutant 'the installer team check after an action that can export env (#921)' \
		$'      - name: Verify the signed DMG digest\n' $'      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0\n      - name: Verify the signed DMG digest\n' \
		'before the signature check (only checkout and download-artifact)'
	mutant 'publish not waiting for the macOS check (#921)' \
		'    needs: [resolve, sign-windows, verify-windows, sign-macos, verify-macos]' '    needs: [resolve, sign-windows, verify-windows, sign-macos]' \
		'publish: does not wait for verify-macos'
	unset MUTANT_MODE MUTANT_FROM
}
SDREADY="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step sign-sidecar-darwin applesign)" || SDREADY=""
IMREADY="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step sign-macos applesign)" || IMREADY=""
if [ -z "$SDREADY" ] || [ -z "$IMREADY" ]; then
	no "found both macOS signing readiness steps (sign-sidecar-darwin, sign-macos)"
else
	# mready_case <job> <script> <want rc 0|1> <want output> <secrets set, five 0/1 for P12 PASSWORD KEY_ID ISSUER_ID P8> <dry run> <hatch> <label> [text the log must carry]
	mready_case() {
		local job="$1" script="$2" want="$3" wantout="$4" have="$5" dry="$6" hatch="$7" label="$8" text="${9:-}"
		local d="${WORK}/mready" names=(APPLE_CERT_P12 APPLE_CERT_PASSWORD ASC_KEY_ID ASC_ISSUER_ID ASC_API_KEY_P8) envs=() i
		for i in 0 1 2 3 4; do
			if [ "${have:$i:1}" = 1 ]; then envs+=("HAVE_${names[$i]}=true"); else envs+=("HAVE_${names[$i]}=false"); fi
		done
		rm -rf "$d" && mkdir -p "$d" && : >"$d/out"
		(cd "$d" && env -i PATH="$PATH" GITHUB_OUTPUT="$d/out" DRY_RUN="$dry" ALLOW_UNSIGNED_MACOS="$hatch" "${envs[@]}" bash -e -c "$script") >"$d/log" 2>&1
		local rc=$? got
		got="$(cat "$d/out")"
		if { [ "$want" = 0 ] && [ "$rc" -ne 0 ]; } || { [ "$want" != 0 ] && [ "$rc" -eq 0 ]; }; then
			no "$job: $label" "exit ${rc}, wanted $([ "$want" = 0 ] && echo 0 || echo non-zero): $(cat "$d/log")"
		elif [ "$got" != "$wantout" ]; then
			no "$job: $label" "GITHUB_OUTPUT was '${got}', wanted '${wantout}'; log: $(cat "$d/log")"
		elif [ -n "$text" ] && ! grep -qF -- "$text" "$d/log"; then
			no "$job: $label, saying '${text}'" "$(cat "$d/log")"
		elif [ "$want" != 0 ] && [ "$(grep -c '^::error::' "$d/log")" -ne 1 ]; then
			no "$job: $label, with exactly one ::error::" "$(cat "$d/log")"
		else
			ok "$job: $label"
		fi
	}
	for pair in "sign-sidecar-darwin:SDREADY" "sign-macos:IMREADY"; do
		job="${pair%%:*}"
		var="${pair#*:}"
		script="${!var}"
		mready_case "$job" "$script" 0 "ready=true" 11111 false "" "signs a real run with all five secrets"
		mready_case "$job" "$script" 0 "ready=true" 11111 true "" "signs a dry run with all five secrets"
		# The real-run refusal this issue is about: no secrets, no hatch.
		mready_case "$job" "$script" 1 "" 00000 false "" "refuses a real run with no Apple secrets" "::error::macOS signing is not configured (APPLE_CERT_P12, APPLE_CERT_PASSWORD, ASC_KEY_ID, ASC_ISSUER_ID, ASC_API_KEY_P8 unset)"
		mready_case "$job" "$script" 1 "" 00000 false "" "names the escape hatch when it refuses" "ALLOW_UNSIGNED_MACOS to true"
		mready_case "$job" "$script" 1 "" 01111 false "" "refuses a real run with only the certificate missing" "(APPLE_CERT_P12 unset)"
		mready_case "$job" "$script" 1 "" 00000 "" "" "refuses when DRY_RUN is empty, which is not a dry run" "::error::macOS signing is not configured"
		# A broken configuration fails every run, as it did before.
		mready_case "$job" "$script" 1 "" 11101 false "" "refuses a real run with the certificate but no issuer id" "::error::APPLE_CERT_P12 is set but ASC_ISSUER_ID is not"
		mready_case "$job" "$script" 1 "" 10000 true "" "refuses a dry run with the certificate and nothing else" "::error::APPLE_CERT_P12 is set but APPLE_CERT_PASSWORD, ASC_KEY_ID, ASC_ISSUER_ID, ASC_API_KEY_P8 is not"
		mready_case "$job" "$script" 1 "" 11110 false true "refuses a broken configuration even with the hatch set" "::error::APPLE_CERT_P12 is set but ASC_API_KEY_P8 is not"
		# A rehearsal needs no signing configuration: it warns, as before.
		mready_case "$job" "$script" 0 "ready=false" 00000 true "" "lets a dry run continue unsigned with no Apple secrets" "::warning::macOS signing is not configured"
		mready_case "$job" "$script" 0 "ready=false" 00000 true "" "tells a dry run that a real release would stop there" "a real release would stop here"
		# The escape hatch: exactly the string true, recorded as a warning.
		mready_case "$job" "$script" 0 "ready=false" 00000 false true "ships unsigned on purpose with ALLOW_UNSIGNED_MACOS=true" "because ALLOW_UNSIGNED_MACOS is true"
		for h in TRUE True 1 yes " true" "true " false; do
			mready_case "$job" "$script" 1 "" 00000 false "$h" "refuses the escape hatch spelled $(printf '%q' "$h")" "::error::"
		done
		mready_case "$job" "$script" 0 "ready=true" 11111 false true "still signs when the hatch is set but signing is configured" "::warning::ALLOW_UNSIGNED_MACOS is set but signing is configured"
		mready_case "$job" "$script" 0 "ready=false" 00000 true true "takes the dry-run branch when a dry run also has the hatch set" "This dry run continues"
	done
	# A presence flag missing altogether (an env renamed) fails closed.
	d="${WORK}/mready" && rm -rf "$d" && mkdir -p "$d" && : >"$d/out"
	(cd "$d" && env -i PATH="$PATH" GITHUB_OUTPUT="$d/out" DRY_RUN=false ALLOW_UNSIGNED_MACOS= HAVE_APPLE_CERT_P12=true bash -e -c "$SDREADY") >"$d/log" 2>&1
	if [ $? -ne 0 ] && [ ! -s "$d/out" ]; then ok "sign-sidecar-darwin: fails closed when a presence flag is not in its env at all"; else no "sign-sidecar-darwin: fails closed when a presence flag is not in its env at all" "$(cat "$d/log")"; fi
fi
# The verify jobs take what ships by the signer digest, held to 64 hex
# first, since shasum would take a 40-hex SHA-1 line as SHA-1 (#921 review).
SDVDIG="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step verify-sidecar-darwin 'Verify the signed bundle digests')" || SDVDIG=""
IMVDIG="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step verify-macos 'Verify the signed DMG digest')" || IMVDIG=""
if [ -z "$SDVDIG" ] || [ -z "$IMVDIG" ]; then
	no "found both verify-job digest checks (verify-sidecar-darwin, verify-macos)"
else
	inbox_suite verify-macos "$IMVDIG" signed Install-Jarvis.dmg no
	d="${WORK}/vd1" && rm -rf "$d" && mkdir -p "$d/rt/signed" "$d/cwd" && printf 'dmg\n' >"$d/rt/signed/Install-Jarvis.dmg"
	verbatim_case "verify-macos refuses a SHA-1 digest of the right DMG" 1 "$d/cwd" "$IMVDIG" SHA256="$(sha1sum "$d/rt/signed/Install-Jarvis.dmg" | cut -d' ' -f1)" RUNNER_TEMP="$d/rt"
	d="${WORK}/vd2" && rm -rf "$d" && mkdir -p "$d/rt/signed/darwin-arm64" "$d/rt/signed/darwin-x64" "$d/cwd"
	printf 'a\n' >"$d/rt/signed/darwin-arm64/jarvis-app.tar.gz" && printf 'x\n' >"$d/rt/signed/darwin-x64/jarvis-app.tar.gz"
	va="$(sha256sum "$d/rt/signed/darwin-arm64/jarvis-app.tar.gz" | cut -d' ' -f1)"
	vx="$(sha256sum "$d/rt/signed/darwin-x64/jarvis-app.tar.gz" | cut -d' ' -f1)"
	verbatim_case "verify-sidecar-darwin accepts the two bundles the signer hashed" 0 "$d/cwd" "$SDVDIG" SHA_DARWIN_ARM64="$va" SHA_DARWIN_X64="$vx" RUNNER_TEMP="$d/rt"
	verbatim_case "verify-sidecar-darwin refuses the two digests crossed over" 1 "$d/cwd" "$SDVDIG" SHA_DARWIN_ARM64="$vx" SHA_DARWIN_X64="$va" RUNNER_TEMP="$d/rt"
	verbatim_case "verify-sidecar-darwin refuses a SHA-1 digest of the right bundle" 1 "$d/cwd" "$SDVDIG" SHA_DARWIN_ARM64="$(sha1sum "$d/rt/signed/darwin-arm64/jarvis-app.tar.gz" | cut -d' ' -f1)" SHA_DARWIN_X64="$vx" RUNNER_TEMP="$d/rt"
fi
SDREFUSE="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step verify-sidecar-darwin 'Refuse an unsigned bundle on a real run')" || SDREFUSE=""
IMREFUSE="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step verify-macos 'Refuse an unsigned bundle on a real run')" || IMREFUSE=""
if [ -z "$SDREFUSE" ] || [ -z "$IMREFUSE" ]; then
	no "found both unsigned-bundle refusals (verify-sidecar-darwin, verify-macos)"
else
	# mrefuse_case <job> <script> <want 0|1> <signed> <dry run> <hatch> <label>
	mrefuse_case() {
		verbatim_case "$1: $7" "$3" "$WORK" "$2" SIGNED="$4" DRY_RUN="$5" ALLOW_UNSIGNED_MACOS="$6"
		if [ "$3" != 0 ] && ! grep -qF "::error::" "${WORK}/v.log"; then no "$1: $7, with an ::error::" "$(cat "${WORK}/v.log")"; fi
	}
	for pair in "verify-sidecar-darwin:SDREFUSE" "verify-macos:IMREFUSE"; do
		job="${pair%%:*}"
		var="${pair#*:}"
		script="${!var}"
		mrefuse_case "$job" "$script" 0 true false "" "passes a signed bundle on a real run"
		mrefuse_case "$job" "$script" 1 false false "" "refuses an unsigned bundle on a real run"
		mrefuse_case "$job" "$script" 1 "" false "" "refuses when the signer reported nothing"
		mrefuse_case "$job" "$script" 0 false true "" "passes an unsigned bundle on a dry run"
		mrefuse_case "$job" "$script" 0 false false true "passes an unsigned bundle under ALLOW_UNSIGNED_MACOS=true"
		mrefuse_case "$job" "$script" 1 false false TRUE "refuses the hatch spelled TRUE"
	done
fi
# The team check, executed against stand-ins for the macOS tools: codesign
# answers with the team it is told (per path, so the app inside a DMG can
# differ from the DMG) and honours a -R requirement on the team the way
# codesign does, stapler and spctl pass or fail on request, and hdiutil
# mounts a volume holding the app.
VMS="${HERE}/verify-macos-signature.sh"
SDTEAM="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step verify-sidecar-darwin 'Verify the Developer ID signature and team')" || SDTEAM=""
IMTEAM="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step verify-macos 'Verify the Developer ID signature and team')" || IMTEAM=""
if [ ! -x "$VMS" ] || [ -z "$SDTEAM" ] || [ -z "$IMTEAM" ]; then
	no "found verify-macos-signature.sh and both team check steps (verify-sidecar-darwin, verify-macos)"
else
	stub="${WORK}/macstub"
	rm -rf "$stub" && mkdir -p "$stub/bin"
	cat >"$stub/bin/codesign" <<'STUB'
#!/usr/bin/env bash
# Team for a path: STUB_TEAM_APP for an .app, STUB_TEAM for anything else.
path="${*: -1}"
team="$STUB_TEAM"
case "$path" in *.app) team="${STUB_TEAM_APP-$STUB_TEAM}" ;; esac
printf '%s\n' "$*" >>"$STUB_LOG"
if [ "$1" = "-dv" ]; then
	echo "Executable=${path}" >&2
	if [ -n "$team" ]; then echo "TeamIdentifier=${team}" >&2; else echo "TeamIdentifier=not set" >&2; fi
	exit 0
fi
[ "${STUB_VERIFY_RC:-0}" = 0 ] || exit "$STUB_VERIFY_RC"
for a in "$@"; do
	case "$a" in
	-R=*)
		# STUB_REQ_TEAM: the team the requirement sees, when a test needs it
		# to differ from what -dv reports.
		want="anchor apple generic and certificate leaf[subject.OU] = \"${STUB_REQ_TEAM-$team}\""
		[ "${a#-R=}" = "$want" ] || { echo "test-requirement: code failed to satisfy specified code requirement(s)" >&2; exit 3; }
		;;
	esac
done
exit 0
STUB
	cat >"$stub/bin/xcrun" <<'STUB'
#!/usr/bin/env bash
printf 'xcrun %s\n' "$*" >>"$STUB_LOG"
[ "$1 $2" = "stapler validate" ] || exit 9
exit "${STUB_STAPLE_RC:-0}"
STUB
	cat >"$stub/bin/spctl" <<'STUB'
#!/usr/bin/env bash
printf 'spctl %s\n' "$*" >>"$STUB_LOG"
# What spctl -vv prints: accepted, then where the trust comes from.
echo "${*: -1}: accepted"
if [ "${STUB_SPCTL_DISABLED:-}" = 1 ]; then echo "override=security disabled"; else echo "source=Notarized Developer ID"; fi
exit "${STUB_SPCTL_RC:-0}"
STUB
	cat >"$stub/bin/hdiutil" <<'STUB'
#!/usr/bin/env bash
printf 'hdiutil %s\n' "$*" >>"$STUB_LOG"
if [ "$1" = attach ]; then
	mp=""
	while [ "$#" -gt 0 ]; do [ "$1" = -mountpoint ] && mp="$2"; shift; done
	[ "${STUB_NO_APP:-}" = 1 ] || mkdir -p "${mp}/Install Jarvis.app/Contents"
fi
exit 0
STUB
	chmod +x "$stub/bin/"*
	vrun() { # vrun <want 0|1> <label> <kind> <target> [VAR=value ...]
		local want="$1" label="$2" kind="$3" target="$4"
		shift 4
		: >"$stub/log"
		env -i PATH="$stub/bin:$PATH" STUB_LOG="$stub/log" STUB_TEAM=ABCDE12345 APPLE_TEAM_ID=ABCDE12345 "$@" "$VMS" "$kind" "$target" >"$stub/out" 2>&1
		local rc=$?
		if { [ "$want" = 0 ] && [ "$rc" -eq 0 ]; } || { [ "$want" != 0 ] && [ "$rc" -ne 0 ]; }; then ok "verify-macos-signature.sh $label"; else no "verify-macos-signature.sh $label" "exit ${rc}: $(cat "$stub/out")"; fi
	}
	mkdir -p "$stub/Jarvis.app/Contents" && printf 'dmg\n' >"$stub/Install-Jarvis.dmg"
	vrun 0 "passes an app signed by our team, stapled and accepted" app "$stub/Jarvis.app"
	if grep -qF -- '-R=anchor apple generic and certificate leaf[subject.OU] = "ABCDE12345"' "$stub/log" && grep -qF -- '--deep' "$stub/log" && grep -qF 'xcrun stapler validate' "$stub/log" && grep -qF 'spctl --assess --type execute' "$stub/log"; then
		ok "verify-macos-signature.sh asks codesign for the team requirement the self-updater pins, with --deep, and checks staple and Gatekeeper"
	else
		no "verify-macos-signature.sh asks codesign for the team requirement the self-updater pins, with --deep, and checks staple and Gatekeeper" "$(cat "$stub/log")"
	fi
	vrun 1 "refuses an app signed by another team" app "$stub/Jarvis.app" STUB_TEAM=ZZZZZ99999
	vrun 1 "refuses an app whose team passes the requirement but differs from the pin" app "$stub/Jarvis.app" STUB_TEAM=ZZZZZ99999 STUB_REQ_TEAM=ABCDE12345
	if grep -qF "is signed by team" "$stub/out"; then ok "verify-macos-signature.sh refuses that app at the team comparison, not the requirement"; else no "verify-macos-signature.sh refuses that app at the team comparison, not the requirement" "$(cat "$stub/out")"; fi
	vrun 1 "refuses an app when Gatekeeper assessments are turned off (spctl exits 0 and says override)" app "$stub/Jarvis.app" STUB_SPCTL_DISABLED=1
	vrun 1 "refuses a DMG when Gatekeeper assessments are turned off" dmg "$stub/Install-Jarvis.dmg" STUB_SPCTL_DISABLED=1
	vrun 1 "refuses an ad hoc or unsigned app" app "$stub/Jarvis.app" STUB_TEAM= APPLE_TEAM_ID=
	vrun 1 "refuses an app whose seal does not verify" app "$stub/Jarvis.app" STUB_VERIFY_RC=1
	vrun 1 "refuses an app with no stapled ticket" app "$stub/Jarvis.app" STUB_STAPLE_RC=65
	vrun 1 "refuses an app Gatekeeper rejects" app "$stub/Jarvis.app" STUB_SPCTL_RC=3
	vrun 1 "refuses a malformed team pin" app "$stub/Jarvis.app" APPLE_TEAM_ID='ABCDE12345" or true or "'
	vrun 1 "refuses a missing app" app "$stub/Nope.app"
	vrun 0 "passes any Developer ID team when the pin is empty (the pin gate decided that first)" app "$stub/Jarvis.app" STUB_TEAM=ZZZZZ99999 APPLE_TEAM_ID=
	vrun 0 "passes a DMG and the app in it signed by our team" dmg "$stub/Install-Jarvis.dmg"
	if grep -qF 'spctl --assess --type open --context context:primary-signature' "$stub/log" && grep -qF 'hdiutil attach -readonly' "$stub/log" && grep -qF 'hdiutil detach' "$stub/log" && grep -qF 'Install Jarvis.app' "$stub/log"; then
		ok "verify-macos-signature.sh checks the DMG as a disk image, then mounts it read-only, checks the app inside, and detaches"
	else
		no "verify-macos-signature.sh checks the DMG as a disk image, then mounts it read-only, checks the app inside, and detaches" "$(cat "$stub/log")"
	fi
	vrun 1 "refuses a DMG signed by another team" dmg "$stub/Install-Jarvis.dmg" STUB_TEAM=ZZZZZ99999 STUB_TEAM_APP=ABCDE12345
	vrun 1 "refuses a DMG of ours holding an app signed by another team" dmg "$stub/Install-Jarvis.dmg" STUB_TEAM_APP=ZZZZZ99999
	vrun 1 "refuses a DMG with no Install Jarvis.app at its root" dmg "$stub/Install-Jarvis.dmg" STUB_NO_APP=1
	vrun 1 "refuses a DMG with no stapled ticket" dmg "$stub/Install-Jarvis.dmg" STUB_STAPLE_RC=65
	# The steps as the runner runs them: the pin gate first, then the check.
	tstep() { # tstep <want 0|1> <label> <script> <RUNNER_TEMP> [VAR=value ...]
		local want="$1" label="$2" script="$3" rt="$4"
		shift 4
		: >"$stub/log"
		(cd "${HERE}/../../sidecar" && env -i PATH="$stub/bin:$PATH" STUB_LOG="$stub/log" STUB_TEAM=ABCDE12345 RUNNER_TEMP="$rt" ALLOW_UNPINNED_MACOS= "$@" bash -e -c "$script") >"$stub/out" 2>&1
		local rc=$?
		if { [ "$want" = 0 ] && [ "$rc" -eq 0 ]; } || { [ "$want" != 0 ] && [ "$rc" -ne 0 ]; }; then ok "$label"; else no "$label" "exit ${rc}: $(cat "$stub/out")"; fi
	}
	srt="${WORK}/sdrt" && rm -rf "$srt" && mkdir -p "$srt/src/Jarvis.app/Contents" "$srt/signed/darwin-arm64" "$srt/signed/darwin-x64"
	tar -C "$srt/src" -czf "$srt/signed/darwin-arm64/jarvis-app.tar.gz" Jarvis.app && cp "$srt/signed/darwin-arm64/jarvis-app.tar.gz" "$srt/signed/darwin-x64/"
	tstep 0 "verify-sidecar-darwin: passes both bundles signed by our team" "$SDTEAM" "$srt" APPLE_TEAM_ID=ABCDE12345 DRY_RUN=false
	if [ "$(grep -c '^--verify' "$stub/log")" -eq 2 ]; then ok "verify-sidecar-darwin: checks both legs"; else no "verify-sidecar-darwin: checks both legs" "$(cat "$stub/log")"; fi
	tstep 1 "verify-sidecar-darwin: refuses bundles signed by another team" "$SDTEAM" "$srt" APPLE_TEAM_ID=ZZZZZ99999 DRY_RUN=false
	# Its own unpack checks, not the signer ones (#921 review).
	srt2="${WORK}/sdrt2" && rm -rf "$srt2" && mkdir -p "$srt2/src/Jarvis.app/Contents" "$srt2/signed/darwin-arm64" "$srt2/signed/darwin-x64"
	printf 'x\n' >"$srt2/src/Jarvis.app/Contents/a" && ln "$srt2/src/Jarvis.app/Contents/a" "$srt2/src/Jarvis.app/Contents/b"
	tar -C "$srt2/src" -czf "$srt2/signed/darwin-arm64/jarvis-app.tar.gz" Jarvis.app && cp "$srt/signed/darwin-x64/jarvis-app.tar.gz" "$srt2/signed/darwin-x64/"
	tstep 1 "verify-sidecar-darwin: refuses a signed archive with a hard link" "$SDTEAM" "$srt2" APPLE_TEAM_ID=ABCDE12345 DRY_RUN=false
	rm -f "$srt2/src/Jarvis.app/Contents/b" && printf 'x\n' >"$srt2/src/extra" && tar -C "$srt2/src" -czf "$srt2/signed/darwin-arm64/jarvis-app.tar.gz" Jarvis.app extra
	tstep 1 "verify-sidecar-darwin: refuses a signed archive with a member beside Jarvis.app" "$SDTEAM" "$srt2" APPLE_TEAM_ID=ABCDE12345 DRY_RUN=false
	tstep 1 "verify-sidecar-darwin: refuses a real run with no team pin" "$SDTEAM" "$srt" APPLE_TEAM_ID= DRY_RUN=false
	tstep 0 "verify-sidecar-darwin: lets a dry run with no team pin check the signature alone" "$SDTEAM" "$srt" APPLE_TEAM_ID= DRY_RUN=true
	irt="${WORK}/imrt" && rm -rf "$irt" && mkdir -p "$irt/signed" && printf 'dmg\n' >"$irt/signed/Install-Jarvis.dmg"
	tstep 0 "verify-macos: passes a DMG signed by our team" "$IMTEAM" "$irt" APPLE_TEAM_ID=ABCDE12345 DRY_RUN=false
	tstep 1 "verify-macos: refuses a DMG signed by another team" "$IMTEAM" "$irt" APPLE_TEAM_ID=ZZZZZ99999 DRY_RUN=false
	tstep 1 "verify-macos: refuses a real run with no team pin" "$IMTEAM" "$irt" APPLE_TEAM_ID= DRY_RUN=false
fi

echo
echo "sink executed without the gate in front of it"
# The brain's `npm version` is the line #644 named (in publish-brain then,
# in pack-brain since #682 split the build out of the OIDC job). Run its
# script with a hostile VERSION in env and an npm stub that records its argv:
# the value must arrive as one literal argument and run nothing.
SINK="$(yq step pack-brain 'Set package version')" || SINK=""
if [ -z "$SINK" ]; then
	no "found pack-brain's 'Set package version' step"
else
	mkdir -p "${WORK}/bin"
	cat >"${WORK}/bin/npm" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$@" >"$NPM_ARGV"
EOF
	chmod +x "${WORK}/bin/npm"
	rm -f "${WORK}/pwned"
	hostile="1.0.0\";touch ${WORK}/pwned;\"\$(touch ${WORK}/pwned)"
	env -i PATH="${WORK}/bin:$PATH" NPM_ARGV="${WORK}/argv" VERSION="$hostile" bash -c "$SINK" >/dev/null 2>&1
	first="$(head -n1 "${WORK}/argv" 2>/dev/null)"
	second="$(sed -n 2p "${WORK}/argv" 2>/dev/null)"
	if [ -e "${WORK}/pwned" ]; then
		no "the npm version step does not evaluate VERSION" "sentinel created"
	elif [ "$first" != "version" ] || [ "$second" != "$hostile" ]; then
		no "the npm version step passes VERSION as one literal argument" "argv was:
$(cat "${WORK}/argv" 2>/dev/null)"
	else
		ok "the npm version step passes a hostile VERSION as one literal argument and runs nothing"
	fi
fi

echo
echo "sidecar version gate (sidecar-release.yml resolve step, executed verbatim)"
# #684. The sidecar version comes from sidecar/VERSION, not the tag, so the
# gate above never sees it. resolve now checks it before it becomes an output;
# run that script against hostile file contents (dry run, so it never reaches
# npm) and check what reaches $GITHUB_OUTPUT.
RESOLVE="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step resolve v)" || RESOLVE=""
if [ -z "$RESOLVE" ]; then
	no "found sidecar-release.yml's resolve step"
else
	# sidecar_resolve <file contents>: sets RC and OUT.
	# sidecar_resolve <file contents> [locale]
	# RESOLVE_ENV (an array of VAR=value, default none) adds the inputs, as
	# the mode cases below do; with none, PUBLISH and PUBLISH_ONLY are unset,
	# which is how a dispatch that declares neither reaches the script.
	RESOLVE_ENV=()
	sidecar_resolve() {
		rm -rf "${WORK}/sc" && mkdir -p "${WORK}/sc/sidecar"
		printf '%s' "$1" >"${WORK}/sc/sidecar/VERSION"
		: >"${WORK}/sc/out"
		local -a envs=(PATH="$PATH" GITHUB_OUTPUT="${WORK}/sc/out" DRY_RUN=true ${RESOLVE_ENV[@]+"${RESOLVE_ENV[@]}"})
		[ -n "${2:-}" ] && envs+=(LC_ALL="$2" LANG="$2")
		(cd "${WORK}/sc" && env -i "${envs[@]}" bash -c "$RESOLVE") >"${WORK}/sc/log" 2>&1
		RC=$?
		OUT="$(cat "${WORK}/sc/out")"
	}
	for v in 0.10.0 $'0.10.0\n' 1.2.3-rc.1 1.2.3-alpha-1.beta.11 10.20.30; do
		sidecar_resolve "$v"
		# The file normally ends in a newline, which $(cat) drops.
		if [ "$RC" -eq 0 ] && [ "$OUT" = "$(printf 'version=%s\nshould_release=true\nbuild=true\npublish=true' "${v%$'\n'}")" ]; then
			ok "sidecar resolve accepts $(printf '%q' "$v")"
		else
			no "sidecar resolve accepts $(printf '%q' "$v")" "exit ${RC}; output: ${OUT}; log: $(cat "${WORK}/sc/log")"
		fi
	done
	for v in '' '1.2' '01.2.3' '1.2.3+build' $'1.2.3\nshould_release=false' "1.2.3\$(touch ${WORK}/pwned)" \
		"1.2.3\";touch ${WORK}/pwned;\"" '1.2.3|x' '1.2.3/x' '1.2.3-' "1.2.3-rc.1 " '1.2.3-01' '1.2.3-rc..1'; do
		rm -f "${WORK}/pwned"
		sidecar_resolve "$v"
		if [ "$RC" -ne 0 ] && [ -z "$OUT" ] && [ ! -e "${WORK}/pwned" ] && grep -qF '::error::sidecar/VERSION is not a plain semver' "${WORK}/sc/log"; then
			ok "sidecar resolve rejects $(printf '%q' "$v") without writing outputs"
		else
			no "sidecar resolve rejects $(printf '%q' "$v")" "exit ${RC}; output: ${OUT}; log: $(cat "${WORK}/sc/log")"
		fi
	done
	# #952: which half of the work a call does. A dispatch passes neither
	# input (unset here, an empty string on the runner) and must still build
	# and publish; release-exec.yml builds in one call and publishes in the
	# other; and the one combination that would do nothing is refused.
	# mode_case <label> <want rc> <want build> <want publish> [VAR=value ...]
	# With a nonzero rc, <want build> is the ::error:: text the refusal must
	# carry, and nothing may reach $GITHUB_OUTPUT.
	mode_case() {
		local label="$1" rc="$2" b="$3" p="$4"
		shift 4
		RESOLVE_ENV=("$@")
		sidecar_resolve 1.2.3
		RESOLVE_ENV=()
		if [ "$rc" = 0 ] && [ "$RC" -eq 0 ] && [ "$OUT" = "$(printf 'version=1.2.3\nshould_release=true\nbuild=%s\npublish=%s' "$b" "$p")" ]; then
			ok "sidecar resolve: ${label}"
		elif [ "$rc" != 0 ] && [ "$RC" -ne 0 ] && [ -z "$OUT" ] && grep -qF -- "$b" "${WORK}/sc/log"; then
			ok "sidecar resolve: ${label}"
		else
			no "sidecar resolve: ${label}" "exit ${RC}; output: ${OUT}; log: $(cat "${WORK}/sc/log")"
		fi
	}
	mode_case "a dispatch, neither input declared, builds and publishes" 0 true true
	mode_case "both inputs empty, as the runner gives undeclared ones, builds and publishes" 0 true true PUBLISH= PUBLISH_ONLY=
	mode_case "the defaults (publish true, publish_only false) build and publish" 0 true true PUBLISH=true PUBLISH_ONLY=false
	mode_case "publish: false builds and does not publish" 0 true false PUBLISH=false PUBLISH_ONLY=false
	mode_case "publish: false with publish_only: true is refused" 1 '::error::publish: false and publish_only: true together' - PUBLISH=false PUBLISH_ONLY=true
	# A publish_only call skips resolve by its if (evaluated below); should
	# it run all the same, it refuses rather than decide for that call, and
	# asks npm nothing (the stub records any call).
	mode_case "a dry publish_only call is refused: resolve does not run there" 1 '::error::resolve does not run on a publish_only call' - PUBLISH=true PUBLISH_ONLY=true
	mkdir -p "${WORK}/npmspy" && printf '#!/bin/sh\necho called >>"%s"\nexit 1\n' "${WORK}/npmspy/log" >"${WORK}/npmspy/npm" && chmod +x "${WORK}/npmspy/npm"
	rm -rf "${WORK}/sc" "${WORK}/npmspy/log" && mkdir -p "${WORK}/sc/sidecar" && printf '1.2.3' >"${WORK}/sc/sidecar/VERSION" && : >"${WORK}/sc/out"
	(cd "${WORK}/sc" && env -i PATH="${WORK}/npmspy:$PATH" GITHUB_OUTPUT="${WORK}/sc/out" DRY_RUN=false PUBLISH=true PUBLISH_ONLY=true bash -c "$RESOLVE") >"${WORK}/sc/log" 2>&1
	RC=$?
	if [ "$RC" -ne 0 ] && [ ! -s "${WORK}/sc/out" ] && [ ! -e "${WORK}/npmspy/log" ] && grep -qF '::error::resolve does not run on a publish_only call' "${WORK}/sc/log"; then
		ok "sidecar resolve: a real publish_only call is refused without asking npm"
	else
		no "sidecar resolve: a real publish_only call is refused without asking npm" "exit ${RC}; output: $(cat "${WORK}/sc/out"); npm: $(cat "${WORK}/npmspy/log" 2>/dev/null); log: $(cat "${WORK}/sc/log")"
	fi
	# Nothing to release (the version is already on npm): neither half runs,
	# whatever the call asked for. A real run asks npm; a stub answers yes,
	# as npm view --json does (#979: a bare 1.2.3 is not JSON, and no npm
	# prints it for --json).
	mkdir -p "${WORK}/npmstub" && printf '#!/bin/sh\necho \x27"1.2.3"\x27\n' >"${WORK}/npmstub/npm" && chmod +x "${WORK}/npmstub/npm"
	for m in "PUBLISH=false PUBLISH_ONLY=false" ""; do
		rm -rf "${WORK}/sc" && mkdir -p "${WORK}/sc/sidecar" && printf '1.2.3' >"${WORK}/sc/sidecar/VERSION" && : >"${WORK}/sc/out"
		# shellcheck disable=SC2086 # m is a list of VAR=value words on purpose.
		(cd "${WORK}/sc" && env -i PATH="${WORK}/npmstub:$PATH" GITHUB_OUTPUT="${WORK}/sc/out" DRY_RUN=false $m bash -c "$RESOLVE") >"${WORK}/sc/log" 2>&1
		RC=$?
		OUT="$(cat "${WORK}/sc/out")"
		if [ "$RC" -eq 0 ] && [ "$OUT" = "$(printf 'version=1.2.3\nshould_release=false\nbuild=false\npublish=false')" ]; then
			ok "sidecar resolve: a version already on npm runs neither half (${m:-no inputs})"
		else
			no "sidecar resolve: a version already on npm runs neither half (${m:-no inputs})" "exit ${RC}; output: ${OUT}; log: $(cat "${WORK}/sc/log")"
		fi
	done
	# #979: the lookup decides to release only on a clean "not found". The
	# stub prints, byte for byte, what npm printed on stdout for each case
	# (measured with npm 10.8.2, 11.6.2 and 12.1.0, --json, against the
	# registry and against a local server answering each status), exits as
	# npm did, and records how it was called.
	# npm_case <label> <release|skip|fail> <npm exit> <npm stdout>
	cat >"${WORK}/npmstub/npm" <<-STUB
		#!/bin/sh
		printf '%s\n' "\$*" >>"${WORK}/npmstub/calls"
		cat "${WORK}/npmstub/stdout"
		exit "\$(cat "${WORK}/npmstub/rc")"
	STUB
	chmod +x "${WORK}/npmstub/npm"
	npm_case() {
		local label="$1" want="$2"
		printf '%s' "$4" >"${WORK}/npmstub/stdout"
		printf '%s' "$3" >"${WORK}/npmstub/rc"
		rm -rf "${WORK}/sc" "${WORK}/npmstub/calls" && mkdir -p "${WORK}/sc/sidecar" && printf '1.2.3' >"${WORK}/sc/sidecar/VERSION" && : >"${WORK}/sc/out"
		(cd "${WORK}/sc" && env -i PATH="${WORK}/npmstub:$PATH" GITHUB_OUTPUT="${WORK}/sc/out" DRY_RUN="${NPM_CASE_DRY:-false}" bash -c "$RESOLVE") >"${WORK}/sc/log" 2>&1
		RC=$?
		OUT="$(cat "${WORK}/sc/out")"
		local calls
		calls="$(cat "${WORK}/npmstub/calls" 2>/dev/null)"
		local asked='view @usejarvis/sidecar@1.2.3 version --json'
		[ "${NPM_CASE_DRY:-false}" = true ] && asked=''
		local ok_=0
		case "$want" in
		release) [ "$RC" -eq 0 ] && [ "$OUT" = "$(printf 'version=1.2.3\nshould_release=true\nbuild=true\npublish=true')" ] && ok_=1 ;;
		skip) [ "$RC" -eq 0 ] && [ "$OUT" = "$(printf 'version=1.2.3\nshould_release=false\nbuild=false\npublish=false')" ] && ok_=1 ;;
		fail) [ "$RC" -ne 0 ] && ! grep -q '^should_release=' <<<"$OUT" && grep -qF '::error::Could not establish whether @usejarvis/sidecar@1.2.3 is on npm' "${WORK}/sc/log" && ok_=1 ;;
		esac
		if [ "$ok_" = 1 ] && [ "$calls" = "$asked" ]; then
			ok "sidecar resolve: ${label}"
		else
			no "sidecar resolve: ${label}" "exit ${RC}; output: ${OUT}; npm calls: ${calls}; log: $(cat "${WORK}/sc/log")"
		fi
	}
	e404_version=$'{\n  "error": {\n    "code": "E404",\n    "summary": "No match found for version 1.2.3",\n    "detail": "The requested resource \'@usejarvis/sidecar@1.2.3\' could not be found or you do not have permission to access it.\\n\\nNote that you can also install from a\\ntarball, folder, http url, or git url."\n  }\n}'
	e404_package=$'{\n  "error": {\n    "code": "E404",\n    "summary": "Not Found - GET https://registry.npmjs.org/@usejarvis%2fsidecar - Not found",\n    "detail": "\'@usejarvis/sidecar@1.2.3\' is not in this registry.\\n\\nNote that you can also install from a\\ntarball, folder, http url, or git url."\n  }\n}'
	# err_json <code> <summary>: the shape npm prints for every other error.
	err_json() { printf '{\n  "error": {\n    "code": "%s",\n    "summary": "%s",\n    "detail": ""\n  }\n}' "$1" "$2"; }
	npm_case 'published, as npm 12 answers (an array), skips' skip 0 $'[\n  "1.2.3"\n]'
	npm_case 'published, as npm 10 and 11 answer (a string), skips' skip 0 '"1.2.3"'
	npm_case 'a clean not found (no such version) releases' release 1 "$e404_version"
	npm_case 'a 404 for the package (a first release) releases' release 1 "$e404_package"
	npm_case 'a 500 from the registry fails' fail 1 "$(err_json E500 '500 Internal Server Error - GET https://registry.npmjs.org/@usejarvis%2fsidecar - x')"
	npm_case 'a 503 from the registry fails' fail 1 "$(err_json E503 '503 Service Unavailable - GET https://registry.npmjs.org/@usejarvis%2fsidecar - x')"
	npm_case 'a rate limit (429) fails' fail 1 "$(err_json E429 '429 Too Many Requests - GET https://registry.npmjs.org/@usejarvis%2fsidecar - x')"
	npm_case 'an auth error (401) fails' fail 1 "$(err_json E401 '401 Unauthorized - GET https://registry.npmjs.org/@usejarvis%2fsidecar - x')"
	npm_case 'a forbidden answer (403) fails' fail 1 "$(err_json E403 '403 Forbidden - GET https://registry.npmjs.org/@usejarvis%2fsidecar - x')"
	npm_case 'a network timeout fails' fail 1 "$(err_json ETIMEDOUT 'request to https://registry.npmjs.org/@usejarvis%2fsidecar failed, reason: connect ETIMEDOUT')"
	npm_case 'a DNS failure fails' fail 1 "$(err_json ENOTFOUND 'request to https://registry.npmjs.org/@usejarvis%2fsidecar failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org')"
	npm_case 'a registry answer that is not JSON fails' fail 1 "$(err_json FETCH_ERROR 'invalid json response body at https://registry.npmjs.org/@usejarvis%2fsidecar')"
	npm_case 'npm failing with nothing on stdout fails' fail 1 ''
	npm_case 'npm not found at all fails' fail 127 ''
	npm_case 'success with nothing on stdout fails' fail 0 ''
	npm_case 'success naming another version fails' fail 0 '"1.2.4"'
	npm_case 'success naming two versions fails' fail 0 $'[\n  "1.2.3",\n  "1.2.4"\n]'
	npm_case 'success with an E404 body fails' fail 0 "$e404_version"
	npm_case 'an E404 followed by another answer fails' fail 1 "${e404_version}"$'\n"1.2.3"'
	npm_case 'an E404 behind text that is not JSON fails' fail 1 "npm warn something"$'\n'"${e404_version}"
	npm_case 'an E404 code that is not a string fails' fail 1 '{"error":{"code":404,"summary":"Not Found"}}'
	npm_case 'an E404 code outside the error object fails' fail 1 '{"code":"E404"}'
	npm_case 'an error summary carrying a workflow command fails on one line' fail 1 '{"error":{"code":"E500","summary":"x\n::add-mask::y\r::stop-commands::z"}}'
	if [ "$(grep -c '^::' "${WORK}/sc/log")" = 1 ]; then
		ok "sidecar resolve: npm error text cannot start a workflow command"
	else
		no "sidecar resolve: npm error text cannot start a workflow command" "$(cat "${WORK}/sc/log")"
	fi
	# The cases above hold the decision only while the step is the one they
	# ran. Each mutant below reopens one hole in a copy of the step, and the
	# case it exists for must then fail.
	# npm_mutant <label> <exact text> <replacement> <npm_case arguments...>
	npm_mutant() {
		local label="$1" old="$2" new="$3"
		shift 3
		local mutated
		mutated="$(OLD="$old" NEW="$new" SRC="$RESOLVE" bun -e 'const s = process.env.SRC; if (!s.includes(process.env.OLD)) process.exit(2); process.stdout.write(s.replace(process.env.OLD, () => process.env.NEW));')" || {
			no "resolve mutant '${label}' could be applied (the step no longer has the text it mutates)"
			return
		}
		local res; res="$(RESOLVE="$mutated" npm_case "$@")"; if grep -q "^  FAIL" <<<"$res"; then ok "reports: ${label}"; else no "reports: ${label}" "the case passed a step with this hole"; fi
	}
	# shellcheck disable=SC2016 # literal workflow text, not shell.
	{
		npm_mutant 'any npm failure read as not published, as before #979' \
			'elif [ "$view_rc" -ne 0 ] && [ "$(errfield code)" = "E404" ]; then' 'elif [ "$view_rc" -ne 0 ]; then' \
			'a 503 from the registry fails' fail 1 "$(err_json E503 '503 Service Unavailable - GET https://registry.npmjs.org/@usejarvis%2fsidecar - x')"
		npm_mutant 'the first of several answers taken as the answer (#979)' \
			"'if length == 1 then .[0] else null end'" "'.[0]'" \
			'an E404 followed by another answer fails' fail 1 "${e404_version}"$'\n"1.2.3"'
		npm_mutant 'a lookup that never asks for JSON, seen in the call it makes (#979)' \
			'version --json 2>/dev/null' 'version 2>/dev/null' \
			'published, as npm 10 and 11 answer (a string), skips' skip 0 '"1.2.3"'
		npm_mutant 'any successful lookup read as published (#979)' \
			'if [ "$view_rc" -eq 0 ] && jq -e --arg v "$VERSION"' 'if [ "$view_rc" -eq 0 ] || jq -e --arg v "$VERSION"' \
			'success naming another version fails' fail 0 '"1.2.4"'
	}
	# #978 unchanged: a dry run releases whatever npm holds, and asks it nothing.
	NPM_CASE_DRY=true npm_case 'a dry run releases a version npm already has, without asking npm' release 0 '"1.2.3"'
	# Under a UTF-8 locale glibc's [A-Za-z] and [0-9] match more than ASCII;
	# the step pins LC_ALL=C, as the tag gate does.
	if [ -z "$UTF8_LOCALE" ]; then
		echo "  skip - no en_US.UTF-8 locale on this machine, so the sidecar locale fixtures cannot run"
	else
		for v in $'1.2.3-\u00e9' $'\u0661.2.3' $'1.2.3-\uff41'; do
			sidecar_resolve "$v" "$UTF8_LOCALE"
			if [ "$RC" -ne 0 ] && [ -z "$OUT" ]; then
				ok "sidecar resolve rejects $(printf '%q' "$v") under ${UTF8_LOCALE}"
			else
				no "sidecar resolve rejects $(printf '%q' "$v") under ${UTF8_LOCALE}" "exit ${RC}; output: ${OUT}"
			fi
		done
	fi
fi

echo
echo "a publish_only call runs nothing ahead of the gated publish, and publish-sidecar learns its version once (#952)"
# resolve is skipped on a publish_only call and runs on every other; its if,
# evaluated with GitHub equality for each way the workflow starts. On a
# dispatch only dry_run is declared, so publish and publish_only are null.
RESOLVE_IF="$(WF="$SIDECAR_WORKFLOW" bun -e 'const d = Bun.YAML.parse(await Bun.file(process.env.WF).text()); process.stdout.write(String(d.jobs?.resolve?.if ?? ""))')"
for c in \
	'a dispatch@@{"dry_run":true}@@true' \
	'the build call (publish: false)@@{"dry_run":false,"publish":false,"publish_only":false,"digests":""}@@true' \
	'a call on the defaults@@{"dry_run":false,"publish":true,"publish_only":false,"digests":""}@@true' \
	'the publish_only call@@{"dry_run":false,"publish":true,"publish_only":true,"digests":"x"}@@false' \
	'a dry publish_only call@@{"dry_run":true,"publish":true,"publish_only":true,"digests":"x"}@@false' \
	'publish: false with publish_only: true (resolve refuses it)@@{"dry_run":false,"publish":false,"publish_only":true,"digests":""}@@true'; do
	how="${c%%@@*}"
	rest="${c#*@@}"
	inputs="${rest%%@@*}"
	want="${rest#*@@}"
	got="$(EVAL_EXPR="\${{ ${RESOLVE_IF} }}" EVAL_VALUE=null EVAL_INPUTS="$inputs" YQ_FILE="$SIDECAR_WORKFLOW" yq dry-run)"
	if [ "$got" = "$want" ]; then
		ok "resolve runs on ${how}: ${want}"
	else
		no "resolve runs on ${how}" "if: ${RESOLVE_IF}; got ${got}, want ${want}"
	fi
done
# The evaluator with an inputs map, against GitHub: an undeclared input is
# null, null != true is true and null == false is true (mixed types compare
# as numbers). The last case is the mutant spelling above, false on a
# dispatch, which is why only the pinned spelling is accepted.
# shellcheck disable=SC2016 # GitHub expressions, not shell.
for c in '${{ inputs.publish == false }}@@{}@@true' '${{ inputs.publish_only != true }}@@{}@@true' '${{ inputs.publish_only == true }}@@{"publish_only":true}@@true' \
	'${{ (inputs.publish_only == false && inputs.publish == true) || (inputs.publish_only == true && inputs.publish == false) }}@@{}@@false'; do
	expr="${c%%@@*}"
	rest="${c#*@@}"
	got="$(EVAL_EXPR="$expr" EVAL_VALUE=null EVAL_INPUTS="${rest%%@@*}" YQ_FILE="$SIDECAR_WORKFLOW" yq dry-run)"
	if [ "$got" = "${rest#*@@}" ]; then
		ok "evaluator: ${expr} with inputs ${rest%%@@*} is ${rest#*@@}"
	else
		no "evaluator: ${expr} with inputs ${rest%%@@*}" "got ${got}, GitHub gives ${rest#*@@}"
	fi
done
# publish-sidecar's version step, executed verbatim: one source per call,
# checked as resolve checks sidecar/VERSION (#684).
PVER="$(YQ_FILE="$SIDECAR_WORKFLOW" yq step publish-sidecar version)" || PVER=""
if [ -z "$PVER" ]; then
	no "found publish-sidecar's version step"
else
	# pver_case <label> <want version or empty for refused> <refusal text> [VAR=value ...]
	pver_case() {
		local label="$1" want="$2" why="$3"
		shift 3
		rm -rf "${WORK}/pv2" "${WORK}/pwned" && mkdir -p "${WORK}/pv2" && : >"${WORK}/pv2/out"
		(cd "${WORK}/pv2" && env -i PATH="$PATH" GITHUB_OUTPUT="${WORK}/pv2/out" "$@" bash -c "$PVER") >"${WORK}/pv2/log" 2>&1
		local rc=$?
		local out
		out="$(cat "${WORK}/pv2/out")"
		if [ -n "$want" ] && [ "$rc" -eq 0 ] && [ "$out" = "version=${want}" ]; then
			ok "version step: ${label}"
		elif [ -z "$want" ] && [ "$rc" -ne 0 ] && [ -z "$out" ] && [ ! -e "${WORK}/pwned" ] && grep -qF -- "$why" "${WORK}/pv2/log"; then
			ok "version step: ${label}"
		else
			no "version step: ${label}" "exit ${rc}; output: ${out}; log: $(cat "${WORK}/pv2/log")"
		fi
	}
	pver_case "a dispatch takes resolve's version" 1.2.3 - PUBLISH_ONLY= BUILT_VERSION=1.2.3 GIVEN_VERSION=
	pver_case "a build-and-publish call takes resolve's version" 1.2.3-rc.1 - PUBLISH_ONLY=false BUILT_VERSION=1.2.3-rc.1 GIVEN_VERSION=
	pver_case "a publish_only call takes the build call's version" 0.11.0 - PUBLISH_ONLY=true BUILT_VERSION= GIVEN_VERSION=0.11.0
	pver_case "a publish_only call refuses a resolve of its own" "" "yet resolve ran in this call" PUBLISH_ONLY=true BUILT_VERSION=0.11.0 GIVEN_VERSION=0.11.0
	pver_case "a call that resolved refuses the version input" "" "the version input is for a publish_only call" PUBLISH_ONLY=false BUILT_VERSION=0.11.0 GIVEN_VERSION=0.11.0
	pver_case "a publish_only call with no version refuses" "" "not a plain semver" PUBLISH_ONLY=true BUILT_VERSION= GIVEN_VERSION=
	pver_case "a call whose resolve gave no version refuses" "" "not a plain semver" PUBLISH_ONLY=false BUILT_VERSION= GIVEN_VERSION=
	for v in '1.2' '01.2.3' '1.2.3+build' $'1.2.3\nversion=9.9.9' "1.2.3\$(touch ${WORK}/pwned)" "1.2.3\";touch ${WORK}/pwned;\"" '1.2.3|x' '1.2.3-01'; do
		pver_case "a publish_only call refuses the version $(printf '%q' "$v")" "" "not a plain semver" PUBLISH_ONLY=true BUILT_VERSION= GIVEN_VERSION="$v"
	done
fi

echo
echo "installer version gate (installer-release.yml resolve step, executed verbatim) (#818)"
# The installer version comes from sidecar/installer/VERSION, which no tag gate
# sees. resolve checks it before it becomes an output, as the sidecar resolve
# does (#684); run that script against hostile file contents and check what
# reaches $GITHUB_OUTPUT. A stub gh answers "not released" for the real-run
# cases, so nothing here touches the network.
IRESOLVE="$(YQ_FILE="$INSTALLER_WORKFLOW" yq step resolve v)" || IRESOLVE=""
if [ -z "$IRESOLVE" ]; then
	no "found installer-release.yml's resolve step"
else
	mkdir -p "${WORK}/ibin"
	printf '#!/usr/bin/env bash\nexit 1\n' >"${WORK}/ibin/gh"
	chmod +x "${WORK}/ibin/gh"
	# installer_resolve <file contents> [event] [ref name] [dry run] [locale]: sets RC and OUT.
	installer_resolve() {
		rm -rf "${WORK}/ir" && mkdir -p "${WORK}/ir/sidecar/installer"
		printf '%s' "$1" >"${WORK}/ir/sidecar/installer/VERSION"
		: >"${WORK}/ir/out"
		local -a envs=(PATH="${WORK}/ibin:$PATH" GITHUB_OUTPUT="${WORK}/ir/out" GITHUB_REPOSITORY=o/r
			GITHUB_EVENT_NAME="${2:-workflow_dispatch}" GITHUB_REF_NAME="${3:-main}" DRY_RUN="${4:-true}")
		[ -n "${5:-}" ] && envs+=(LC_ALL="$5" LANG="$5")
		(cd "${WORK}/ir" && env -i "${envs[@]}" bash -e -c "$IRESOLVE") >"${WORK}/ir/log" 2>&1
		RC=$?
		OUT="$(cat "${WORK}/ir/out")"
	}
	for v in 0.3.0 $'0.3.0\n' 1.2.3-rc.1 1.2.3-alpha-1.beta.11 10.20.30; do
		installer_resolve "$v"
		if [ "$RC" -eq 0 ] && [ "$OUT" = "$(printf 'version=%s\nshould_release=true' "${v%$'\n'}")" ]; then
			ok "installer resolve accepts $(printf '%q' "$v")"
		else
			no "installer resolve accepts $(printf '%q' "$v")" "exit ${RC}; output: ${OUT}; log: $(cat "${WORK}/ir/log")"
		fi
	done
	for v in '' '1.2' '01.2.3' '1.2.3+build' $'1.2.3\nshould_release=true' $'1.2.3\nversion=9.9.9' "1.2.3\$(touch ${WORK}/pwned)" \
		"1.2.3\";touch ${WORK}/pwned;\"" '1.2.3|x' '1.2.3/x' '1.2.3-' "1.2.3-rc.1 " '1.2.3-01' '1.2.3-rc..1' $'1.2.3\n::warning::injected'; do
		rm -f "${WORK}/pwned"
		installer_resolve "$v"
		if [ "$RC" -ne 0 ] && [ -z "$OUT" ] && [ ! -e "${WORK}/pwned" ] && grep -qF '::error::sidecar/installer/VERSION is not a plain semver' "${WORK}/ir/log" &&
			[ "$(grep -c '^::' "${WORK}/ir/log")" -eq 1 ]; then
			ok "installer resolve rejects $(printf '%q' "$v") without writing outputs"
		else
			no "installer resolve rejects $(printf '%q' "$v")" "exit ${RC}; output: ${OUT}; log: $(cat "${WORK}/ir/log")"
		fi
	done
	# A tag push must name the version in the file; it is compared only once
	# the file has passed the check above.
	installer_resolve 1.2.3 push installer-v1.2.3 false
	if [ "$RC" -eq 0 ] && [ "$OUT" = "$(printf 'version=1.2.3\nshould_release=true')" ]; then
		ok "installer resolve accepts a tag push that matches the file"
	else
		no "installer resolve accepts a tag push that matches the file" "exit ${RC}; output: ${OUT}; log: $(cat "${WORK}/ir/log")"
	fi
	installer_resolve 1.2.3 push installer-v1.2.4 false
	if [ "$RC" -ne 0 ] && grep -qF 'does not match sidecar/installer/VERSION' "${WORK}/ir/log" && ! grep -q '^should_release=' "${WORK}/ir/out"; then
		ok "installer resolve refuses a tag push that does not match the file"
	else
		no "installer resolve refuses a tag push that does not match the file" "exit ${RC}; output: ${OUT}; log: $(cat "${WORK}/ir/log")"
	fi
	if [ -z "$UTF8_LOCALE" ]; then
		echo "  skip - no en_US.UTF-8 locale on this machine, so the installer locale fixtures cannot run"
	else
		for v in $'1.2.3-é' $'١.2.3' $'1.2.3-ａ'; do
			installer_resolve "$v" workflow_dispatch main true "$UTF8_LOCALE"
			if [ "$RC" -ne 0 ] && [ -z "$OUT" ]; then
				ok "installer resolve rejects $(printf '%q' "$v") under ${UTF8_LOCALE}"
			else
				no "installer resolve rejects $(printf '%q' "$v") under ${UTF8_LOCALE}" "exit ${RC}; output: ${OUT}"
			fi
		done
	fi
fi


echo
echo "the sidecar publish steps when the version is already on npm (#966)"
# Both publish steps of publish-sidecar, executed verbatim with an npm stub
# that answers as the registry would: a version it holds refuses a publish,
# dry or real, with the message npm 12.1.0 prints (run 38395996923, and the
# same text reproduced locally with npm 12.1.0 against
# @usejarvis/sidecar-linux-x64@0.11.0). The steps run from a workspace laid
# out as Prepare platform packages leaves it. A dry run is the only
# rehearsal of this workflow, so it must not fail just because the version
# it rehearses is already out (#966).
#
# sp_suite <workflow>: run every fixture against that file, one line per
# fixture in ${WORK}/sp/results: PASS<TAB>label or FAIL<TAB>label<TAB>why.
# The workflow itself must pass all of them; each behaviour mutant below
# must make the fixture it names fail.
mkdir -p "${WORK}/sp/bin"
# npm stub: logs its argv. A package is published when its name is a line
# of $STUB_PUBLISHED. publish refuses a published one as npm does, and
# fails with another error when STUB_FAIL=other; either way it first writes
# a line to stderr, as npm does its tarball listing. view answers version,
# dist.tarball (on $STUB_REGISTRY when set) and dist.integrity (of the
# tarball in $STUB_REG, or $STUB_INTEGRITY), for VERSION only.
cat >"${WORK}/sp/bin/npm" <<'EOF'
#!/usr/bin/env bash
printf 'npm %s\n' "$*" >>"$NPM_LOG"
case "$1" in
publish)
	base="$(basename "$PWD")"
	if [ "$base" = jarvis-sidecar ]; then name=@usejarvis/sidecar; else name="@usejarvis/sidecar-${base}"; fi
	echo "npm notice stub-tarball-listing ${name}" >&2
	if [ "${STUB_FAIL:-}" = other ]; then echo "npm error code E403" >&2; exit 1; fi
	if grep -qxF "$name" "$STUB_PUBLISHED"; then
		echo "npm error You cannot publish over the previously published versions: ${VERSION}." >&2
		exit 1
	fi
	exit 0
	;;
view)
	spec="$2"
	pkg="${spec%@*}"
	# Only the exact version this run publishes is on npm.
	[ "$spec" = "${pkg}@${VERSION}" ] || { echo "npm error code E404" >&2; exit 1; }
	grep -qxF "$pkg" "$STUB_PUBLISHED" || { echo "npm error code E404" >&2; exit 1; }
	base="${pkg#@usejarvis/}"
	case "$3" in
	version) printf '%s\n' "${spec##*@}" ;;
	dist.tarball) printf '%s\n' "${STUB_REGISTRY:-https://registry.npmjs.org}/${pkg}/-/${base}-${spec##*@}.tgz" ;;
	dist.integrity)
		if [ -n "${STUB_INTEGRITY:-}" ]; then printf '%s\n' "$STUB_INTEGRITY"; exit 0; fi
		printf 'sha512-%s\n' "$(openssl dgst -sha512 -binary "${STUB_REG}/${base}-${spec##*@}.tgz" | base64 -w0)"
		;;
	*) exit 1 ;;
	esac
	;;
*) exit 1 ;;
esac
EOF
# curl stub (#958): serves registry tarballs from $STUB_REG by the base
# name of the URL, into the -o path; fails when STUB_CURL_FAIL is set.
cat >"${WORK}/sp/bin/curl" <<'EOF'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >>"$NPM_LOG"
[ -z "${STUB_CURL_FAIL:-}" ] || exit 22
out=""
url=""
while [ "$#" -gt 0 ]; do
	case "$1" in
	-o) out="$2"; shift ;;
	-*) ;;
	*) url="$1" ;;
	esac
	shift
done
cp "${STUB_REG}/${url##*/}" "$out"
EOF
# openssl stub: the real one, unless STUB_OPENSSL_FAIL is set.
SP_OPENSSL="$(command -v openssl)"
printf '#!/usr/bin/env bash\n[ -z "${STUB_OPENSSL_FAIL:-}" ] || exit 1\nexec %q "$@"\n' "$SP_OPENSSL" >"${WORK}/sp/bin/openssl"
chmod +x "${WORK}/sp/bin/npm" "${WORK}/sp/bin/curl" "${WORK}/sp/bin/openssl"
SP_PLATFORMS="darwin-arm64 darwin-x64 linux-x64 linux-arm64 win32-x64"
# sp_fixture: the workspace as Prepare platform packages leaves it.
sp_fixture() {
	rm -rf "${WORK}/sp/ws" && mkdir -p "${WORK}/sp/ws/sidecar/npm/jarvis-sidecar" "${WORK}/sp/tmp"
	local p
	for p in $SP_PLATFORMS; do
		mkdir -p "${WORK}/sp/ws/sidecar/npm/${p}/bin"
		printf '{"name":"@usejarvis/sidecar-%s","version":"0.11.0"}\n' "$p" >"${WORK}/sp/ws/sidecar/npm/${p}/package.json"
		case "$p" in
		darwin-*)
			mkdir -p "${WORK}/sp/ws/sidecar/npm/${p}/bin/Jarvis.app/Contents/MacOS"
			printf 'bundle %s\n' "$p" >"${WORK}/sp/ws/sidecar/npm/${p}/bin/Jarvis.app/Contents/MacOS/jarvis"
			printf 'plist %s\n' "$p" >"${WORK}/sp/ws/sidecar/npm/${p}/bin/Jarvis.app/Contents/Info.plist"
			;;
		win32-*) printf 'exe %s\n' "$p" >"${WORK}/sp/ws/sidecar/npm/${p}/bin/jarvis.exe" ;;
		*) printf 'elf %s\n' "$p" >"${WORK}/sp/ws/sidecar/npm/${p}/bin/jarvis" ;;
		esac
	done
	printf 'launcher\n' >"${WORK}/sp/ws/sidecar/npm/jarvis-sidecar/index.js"
	: >"${WORK}/sp/published"
	rm -rf "${WORK}/sp/reg" && mkdir -p "${WORK}/sp/reg"
	for p in $SP_PLATFORMS; do sp_pack "$p" 0.11.0; done
}
# sp_pack <platform> <version> [stage edit]: the tarball npm serves for that
# platform package, as npm lays it out (package/ prefix), from the
# workspace copy, i.e. exactly these bytes. With a third argument, that
# shell text is run inside the staged package/ first, to make npm serve
# something else.
sp_pack() {
	local st="${WORK}/sp/stage"
	rm -rf "$st" && mkdir -p "$st"
	cp -R "${WORK}/sp/ws/sidecar/npm/${1}" "${st}/package"
	if [ -n "${3:-}" ]; then (cd "${st}/package" && eval "$3"); fi
	(cd "$st" && tar -czf "${WORK}/sp/reg/sidecar-${1}-${2}.tgz" -- *)
}
# sp_published <package names...>: what npm already holds at VERSION.
sp_published() { printf '%s\n' "$@" >"${WORK}/sp/published"; }
SP_ALL_PLATFORMS=(@usejarvis/sidecar-darwin-arm64 @usejarvis/sidecar-darwin-x64 @usejarvis/sidecar-linux-x64 @usejarvis/sidecar-linux-arm64 @usejarvis/sidecar-win32-x64)
# sp_run <script> <dry true|false> <version>: run the step as the runner
# would (bash -e, the default shell), with the env it is given there.
sp_run() {
	: >"${WORK}/sp/npm.log"
	(cd "${WORK}/sp/ws" && env -i PATH="${WORK}/sp/bin:$PATH" TMPDIR="${WORK}/sp/tmp" HOME="${WORK}/sp/tmp" \
		GITHUB_WORKSPACE="${WORK}/sp/ws" DRY_RUN="$2" VERSION="$3" NPM_LOG="${WORK}/sp/npm.log" \
		STUB_PUBLISHED="${WORK}/sp/published" STUB_REG="${WORK}/sp/reg" ${STUB_FAIL+STUB_FAIL="$STUB_FAIL"} \
		${STUB_CURL_FAIL+STUB_CURL_FAIL=1} ${STUB_INTEGRITY+STUB_INTEGRITY="$STUB_INTEGRITY"} \
		${STUB_REGISTRY+STUB_REGISTRY="$STUB_REGISTRY"} ${STUB_OPENSSL_FAIL+STUB_OPENSSL_FAIL=1} \
		bash -e -c "$1") >"${WORK}/sp/out" 2>&1
	SP_RC=$?
}
# sp_case <want 0|1> <label> [text the output must contain]
sp_case() {
	local want="$1" label="$2" text="${3:-}" why=""
	if [ "$want" = 0 ] && [ "$SP_RC" -ne 0 ]; then why="exited ${SP_RC}"; fi
	if [ "$want" != 0 ] && [ "$SP_RC" -eq 0 ]; then why="exited 0"; fi
	if [ -z "$why" ] && [ -n "$text" ] && ! grep -qF -- "$text" "${WORK}/sp/out"; then why="no '${text}' in the output"; fi
	if [ -z "$why" ]; then
		printf 'PASS\t%s\n' "$label" >>"${WORK}/sp/results"
	else
		printf 'FAIL\t%s\t%s\n' "$label" "${why}: $(tr '\n' '|' <"${WORK}/sp/out") calls: $(tr '\n' '|' <"${WORK}/sp/npm.log")" >>"${WORK}/sp/results"
	fi
}
# sp_log_case <label> <expected npm publish lines, one per package>
sp_log_case() {
	local want="$2" got
	got="$(grep '^npm publish' "${WORK}/sp/npm.log")"
	if [ "$SP_RC" -eq 0 ] && [ "$got" = "$want" ]; then
		printf 'PASS\t%s\n' "$1" >>"${WORK}/sp/results"
	else
		printf 'FAIL\t%s\t%s\n' "$1" "exit ${SP_RC}; publish calls: $(printf '%s' "$got" | tr '\n' '|')" >>"${WORK}/sp/results"
	fi
}
# sp_want5 <flags>: the five platform publish calls with those flags. Each
# carries --ignore-scripts (#1046): a directory publish otherwise runs the
# package.json lifecycle scripts with the OIDC publish token in reach.
sp_want5() {
	local i
	for i in 1 2 3 4 5; do printf 'npm publish --access public --ignore-scripts%s\n' "${1:+ $1}"; done
}
sp_suite() {
	: >"${WORK}/sp/results"
	local plat wrap
	plat="$(YQ_FILE="$1" yq step publish-sidecar 'Publish platform packages')" || plat=""
	wrap="$(YQ_FILE="$1" yq step publish-sidecar 'Publish wrapper package')" || wrap=""
	if [ -z "$plat" ] || [ -z "$wrap" ]; then
		printf 'FAIL\t%s\t%s\n' "found both publish steps" "missing" >>"${WORK}/sp/results"
		return
	fi
	# Nothing on npm yet: every package published, flags as before.
	sp_fixture
	sp_run "$plat" false 0.11.0
	sp_log_case "real run, nothing on npm yet: publishes all five" "$(sp_want5 "")"
	sp_fixture
	sp_run "$plat" true 0.11.0
	sp_log_case "dry run, nothing on npm yet: rehearses all five with --dry-run" "$(sp_want5 "--dry-run")"
	sp_fixture
	sp_run "$plat" true 0.12.0-rc.1
	sp_log_case "dry run of a prerelease: --dry-run --tag next on all five" "$(sp_want5 "--dry-run --tag next")"
	sp_fixture
	sp_run "$plat" false 0.12.0-rc.1
	sp_log_case "real run of a prerelease: --tag next on all five" "$(sp_want5 "--tag next")"
	sp_fixture
	sp_run "$wrap" false 0.12.0-rc.1
	sp_log_case "wrapper, real run of a prerelease: --tag next" "npm publish --access public --ignore-scripts --tag next"
	sp_fixture
	sp_run "$wrap" true 0.11.0
	sp_log_case "wrapper, dry run, nothing on npm yet: rehearses with --dry-run" "npm publish --access public --ignore-scripts --dry-run"
	# #966: already on npm, on a dry run.
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_run "$plat" true 0.11.0
	sp_case 0 "dry run, all five already on npm: a notice, not a failure (#966)" "::notice::"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_run "$plat" true 0.12.0-rc.1
	sp_case 0 "dry run of a prerelease already on npm: a notice, not a failure (#966)" "::notice::"
	sp_fixture
	sp_published @usejarvis/sidecar-linux-x64
	sp_run "$plat" true 0.11.0
	sp_log_case "dry run, one of five already on npm: all five still rehearsed (#966)" "$(sp_want5 "--dry-run")"
	sp_fixture
	sp_published @usejarvis/sidecar
	sp_run "$wrap" true 0.11.0
	sp_case 0 "wrapper, dry run, already on npm: a notice, not a failure (#966)" "::notice::"
	# Only that refusal is forgiven on a dry run: any other failure of a
	# rehearsed publish still fails it, even for a version npm has.
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	STUB_FAIL=other sp_run "$plat" true 0.11.0
	sp_case 1 "dry run, a failure other than the version existing, on a version npm has: fails (#966)"
	sp_fixture
	sp_published @usejarvis/sidecar
	STUB_FAIL=other sp_run "$wrap" true 0.11.0
	sp_case 1 "wrapper, dry run, a failure other than the version existing, on a version npm has: fails (#966)"
	# Not on npm and the publish failed: a failure, dry or real.
	sp_fixture
	STUB_FAIL=other sp_run "$plat" false 0.11.0
	sp_case 1 "real run, a publish that fails for a version npm does not have: fails"
	sp_fixture
	STUB_FAIL=other sp_run "$plat" true 0.11.0
	sp_case 1 "dry run, a publish that fails for a version npm does not have: fails"
	sp_fixture
	STUB_FAIL=other sp_run "$wrap" false 0.11.0
	sp_case 1 "wrapper, real run, a publish that fails for a version npm does not have: fails"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_run "$plat" false 0.11.0
	sp_case 0 "real run, all five already on npm: success" "treating as success"
	# What npm prints reaches the log, on success and on failure.
	sp_fixture
	sp_run "$plat" false 0.11.0
	sp_case 0 "npm output shown when a platform publish succeeds" "npm notice stub-tarball-listing @usejarvis/sidecar-win32-x64"
	sp_fixture
	STUB_FAIL=other sp_run "$plat" false 0.11.0
	sp_case 1 "npm output shown when a platform publish fails" "npm error code E403"
	sp_fixture
	sp_run "$wrap" false 0.11.0
	sp_case 0 "npm output shown when the wrapper publish succeeds" "npm notice stub-tarball-listing @usejarvis/sidecar"
	sp_fixture
	STUB_FAIL=other sp_run "$wrap" false 0.11.0
	sp_case 1 "npm output shown when the wrapper publish fails" "npm error code E403"
	# A real run that finds the wrapper already out takes it as success,
	# as before: it carries no artifact bytes.
	sp_fixture
	sp_published @usejarvis/sidecar
	sp_run "$wrap" false 0.11.0
	sp_case 0 "wrapper, real run, already on npm: success" "is already on npm"
	# #958: a real run that finds a platform package already on npm takes
	# it as published only if npm serves exactly the files this run built
	# and verified; otherwise github-release would attach, with digests,
	# binaries npm does not serve. Same bytes is what a re-run of the run
	# that published them sees.
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_run "$plat" false 0.11.0
	sp_case 0 "real run, all five already on npm with exactly these files: success (#958)" "with exactly the files this run verified"
	sp_fixture
	sp_published @usejarvis/sidecar-darwin-x64 @usejarvis/sidecar-win32-x64
	sp_run "$plat" false 0.11.0
	sp_log_case "real run, two of five already on npm with these files: the other three published (#958)" "$(sp_want5 "")"
	if [ "$(grep -c '^curl ' "${WORK}/sp/npm.log")" = 2 ]; then
		printf 'PASS\t%s\n' "real run, two of five already on npm: both compared (#958)" >>"${WORK}/sp/results"
	else
		printf 'FAIL\t%s\t%s\n' "real run, two of five already on npm: both compared (#958)" "$(tr '\n' '|' <"${WORK}/sp/npm.log")" >>"${WORK}/sp/results"
	fi
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_pack linux-arm64 0.11.0 'printf "another build\n" >bin/jarvis'
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, npm serving another build of one package: refused (#958)" "::error::@usejarvis/sidecar-linux-arm64@0.11.0 is already on npm with files other than"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_pack darwin-arm64 0.11.0 'printf "x\n" >bin/Jarvis.app/Contents/MacOS/extra'
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, npm serving an extra file in a bundle: refused (#958)" "::error::"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_pack darwin-x64 0.11.0 'rm bin/Jarvis.app/Contents/Info.plist'
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, npm serving a bundle with a file missing: refused (#958)" "::error::"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_pack linux-x64 0.11.0 'ln -s jarvis bin/jarvis-link'
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, npm serving an extra link beside the same files: refused (#958)" "::error::"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_pack win32-x64 0.11.0 'rm -r bin'
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, npm serving a package with no bin: refused (#958)" "::error::"
	# npm installs the first path component stripped, links dropped: what
	# GNU tar shows must be what npm installs (#958 security review).
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_pack linux-x64 0.11.0 "cd .. && rm -r package && ln -s \"${WORK}/sp/ws/sidecar/npm/linux-x64\" package"
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, a tarball whose package is a link to this very package: refused (#958)" "::error::"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_pack linux-x64 0.11.0 'mkdir -p ../zzz/bin && printf "other\n" >../zzz/bin/jarvis'
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, a tarball with a second top-level directory: refused (#958)" "::error::"
	# Members spelled ./package/...: GNU tar shows package/, npm strips the
	# dot and installs package/package.json, no bin at the root.
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	rm -rf "${WORK}/sp/stage" && mkdir -p "${WORK}/sp/stage"
	cp -R "${WORK}/sp/ws/sidecar/npm/linux-x64" "${WORK}/sp/stage/package"
	tar -czf "${WORK}/sp/reg/sidecar-linux-x64-0.11.0.tgz" -C "${WORK}/sp/stage" ./package
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, members spelled ./package/: refused (#958)" "::error::"
	# A hard link to a member sent again later: GNU tar keeps the first
	# bytes in the link, npm drops the link and installs no binary.
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	rm -rf "${WORK}/sp/stage" "${WORK}/sp/stage2" && mkdir -p "${WORK}/sp/stage/package/bin" "${WORK}/sp/stage2/package"
	cp "${WORK}/sp/ws/sidecar/npm/linux-x64/bin/jarvis" "${WORK}/sp/stage/package/package.json"
	ln "${WORK}/sp/stage/package/package.json" "${WORK}/sp/stage/package/bin/jarvis"
	cp "${WORK}/sp/ws/sidecar/npm/linux-x64/package.json" "${WORK}/sp/stage2/package/package.json"
	tar -cf "${WORK}/sp/hl.tar" -C "${WORK}/sp/stage" package/package.json package/bin/jarvis
	tar -rf "${WORK}/sp/hl.tar" -C "${WORK}/sp/stage2" package/package.json
	gzip -c "${WORK}/sp/hl.tar" >"${WORK}/sp/reg/sidecar-linux-x64-0.11.0.tgz"
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, a hard link to a member sent again later: refused (#958)" "::error::"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_pack linux-x64 0.11.0 'printf "{\"scripts\":{\"postinstall\":\"x\"}}\n" >package.json'
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, npm serving another package.json with the same bin: refused (#958)" "::error::"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_pack linux-x64 0.11.0 "printf x >\"bin/a\$(printf \"\\r\")::notice title=spoof::npm matches\""
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, a file name with a carriage return: refused (#958)" "::error::"
	if grep -q $'\r' "${WORK}/sp/out"; then
		printf 'FAIL\t%s\t%s\n' "a carriage return in a tarball name never reaches the log (#958)" "found one" >>"${WORK}/sp/results"
	else
		printf 'PASS\t%s\n' "a carriage return in a tarball name never reaches the log (#958)" >>"${WORK}/sp/results"
	fi
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_pack win32-x64 0.11.0 'rm -r bin'
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, npm serving a package with no bin: refused (#958)" "::error::"
	# Nothing to compare is not a match.
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	rm -rf "${WORK}/sp/ws/sidecar/npm/linux-x64/bin" && mkdir "${WORK}/sp/ws/sidecar/npm/linux-x64/bin"
	sp_pack linux-x64 0.11.0
	sp_run "$plat" false 0.11.0
	sp_case 1 "real run, an empty bin here and on npm: refused, nothing was compared (#958)" "::error::"
	# What is fetched must be what npm says it serves, from npm.
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	STUB_INTEGRITY="sha512-$(printf 'other' | openssl dgst -sha512 -binary | base64 -w0)" sp_run "$plat" false 0.11.0
	sp_case 1 "real run, a download that does not match dist.integrity: refused (#958)" "::error::"
	# An empty digest from a failed openssl must not match an empty one
	# from npm.
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	STUB_INTEGRITY="sha512-" STUB_OPENSSL_FAIL=1 sp_run "$plat" false 0.11.0
	sp_case 1 "real run, an empty dist.integrity while the local digest fails: refused (#958)" "::error::"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	STUB_REGISTRY="https://registry.npmjs.org.evil.example" sp_run "$plat" false 0.11.0
	sp_case 1 "real run, a tarball URL off the registry: refused (#958)" "::error::"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	STUB_CURL_FAIL=1 sp_run "$plat" false 0.11.0
	sp_case 1 "real run, a tarball that cannot be fetched: refused (#958)" "::error::"
	# #966 wins on a dry run: the comparison is reported, never fatal. A
	# fresh build never matches what another run published (#958 has the
	# measurement: every leg differs between two builds of the same source).
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_pack linux-arm64 0.11.0 'printf "another build\n" >bin/jarvis'
	sp_run "$plat" true 0.11.0
	sp_case 0 "dry run, npm serving another build: a notice that a real run would stop, not a failure (#966, #958)" "::notice::@usejarvis/sidecar-linux-arm64@0.11.0 on npm is not byte for byte this build"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	sp_run "$plat" true 0.11.0
	sp_case 0 "dry run, npm serving exactly these files: a notice that says so (#958)" "::notice::@usejarvis/sidecar-linux-x64@0.11.0 on npm is byte for byte this build"
	sp_fixture
	sp_published "${SP_ALL_PLATFORMS[@]}"
	STUB_CURL_FAIL=1 sp_run "$plat" true 0.11.0
	sp_case 0 "dry run, a comparison that cannot complete: a warning, not a failure (#966, #958)" "::warning::"
}
sp_suite "$SIDECAR_WORKFLOW"
while IFS=$'\t' read -r st label why; do
	if [ "$st" = PASS ]; then ok "publish steps: ${label}"; else no "publish steps: ${label}" "$why"; fi
done <"${WORK}/sp/results"
# behaviour_mutant <label> <exact text> <replacement> <fixture that must fail>
#   [<second exact text> <its replacement>]
# Each text must occur exactly once in sidecar-release.yml. The copy keeps
# its basename, as mutant() does. The optional second edit is for a
# backstop: it removes the earlier check that would otherwise catch the
# fixture first, so the mutant shows the backstop alone still does.
behaviour_mutant() {
	local copy="${WORK}/bm/sidecar-release.yml"
	mkdir -p "${WORK}/bm"
	if ! FROM="$SIDECAR_WORKFLOW" TO="$copy" OLD="$2" NEW="$3" OLD2="${5:-}" NEW2="${6:-}" bun -e '
let s = await Bun.file(process.env.FROM).text();
const edits = [[process.env.OLD, process.env.NEW]];
if (process.env.OLD2) edits.push([process.env.OLD2, process.env.NEW2]);
for (const [o, r] of edits) {
  const n = s.split(o).length - 1;
  if (n !== 1) { console.error("anchor occurs " + n + " times"); process.exit(2); }
  s = s.replace(o, r);
}
await Bun.write(process.env.TO, s);
'; then
		no "mutant '${1}' could be applied (the workflow no longer has the text it mutates)"
		return
	fi
	sp_suite "$copy"
	if grep -qF -- "$(printf 'FAIL\t%s\t' "$4")" "${WORK}/sp/results"; then
		ok "reports: ${1}"
	else
		no "reports: ${1}, for the reason it exists" "wanted '${4}' to fail; results:
$(cut -f1,2 "${WORK}/sp/results")"
	fi
}
# shellcheck disable=SC2016 # every mutant is literal workflow text.
{
	behaviour_mutant 'a dry run failing on a version npm already has, as before #966' \
		'              elif grep -qF "You cannot publish over the previously published versions" "$err"; then' \
		'              elif false; then' \
		'dry run, all five already on npm: a notice, not a failure (#966)'
	behaviour_mutant 'the wrapper dry run failing on a version npm already has, as before #966' \
		$'\n            elif grep -qF "You cannot publish over the previously published versions" "$err"; then' \
		$'\n            elif false; then' \
		'wrapper, dry run, already on npm: a notice, not a failure (#966)'
	behaviour_mutant 'a dry run forgiving any failure of a version npm has (#966)' \
		'              elif grep -qF "You cannot publish over the previously published versions" "$err"; then' \
		'              elif true; then' \
		'dry run, a failure other than the version existing, on a version npm has: fails (#966)'
	behaviour_mutant 'the wrapper dry run forgiving any failure of a version npm has (#966)' \
		$'\n            elif grep -qF "You cannot publish over the previously published versions" "$err"; then' \
		$'\n            elif true; then' \
		'wrapper, dry run, a failure other than the version existing, on a version npm has: fails (#966)'
	behaviour_mutant 'a dry run that stops rehearsing at the first package npm already has (#966)' \
		$'                echo "::notice::${pkg}@${VERSION} is already on npm, so this dry run cannot rehearse publishing it; packing it was rehearsed."\n' \
		$'                echo "::notice::${pkg}@${VERSION} is already on npm, so this dry run cannot rehearse publishing it; packing it was rehearsed."\n                exit 0\n' \
		'dry run, one of five already on npm: all five still rehearsed (#966)'
	behaviour_mutant 'a prerelease of the platform packages published without --tag next' \
		$'flags+=(--tag next); fi\n          err="$(mktemp)"\n\n          # manifest <dir>' \
		$'flags+=(--tag latest); fi\n          err="$(mktemp)"\n\n          # manifest <dir>' \
		'dry run of a prerelease: --dry-run --tag next on all five'
	behaviour_mutant 'a prerelease of the wrapper published without --tag next' \
		$'flags+=(--tag next); fi\n          pkg="@usejarvis/sidecar"' \
		$'fi\n          pkg="@usejarvis/sidecar"' \
		'wrapper, real run of a prerelease: --tag next'
	behaviour_mutant 'a real run failing on a platform package npm already has' \
		'              elif [ "$DRY_RUN" != "true" ]; then' \
		'              elif false; then' \
		'real run, all five already on npm: success'
	behaviour_mutant 'npm output of the platform publishes swallowed' \
		$'            npm publish --access public --ignore-scripts "${flags[@]}" 2>&1 | tee "$err"\n' \
		$'            npm publish --access public --ignore-scripts "${flags[@]}" >"$err" 2>&1 | true\n' \
		'npm output shown when a platform publish fails'
	behaviour_mutant 'npm output of the wrapper publish swallowed' \
		$'\n          npm publish --access public --ignore-scripts "${flags[@]}" 2>&1 | tee "$err"\n' \
		$'\n          npm publish --access public --ignore-scripts "${flags[@]}" >"$err" 2>&1 | true\n' \
		'npm output shown when the wrapper publish succeeds'
	behaviour_mutant 'the status of tee taken for the status of the publish' \
		$'            if [ "${PIPESTATUS[0]}" -ne 0 ]; then\n' \
		$'            if [ "${PIPESTATUS[1]}" -ne 0 ]; then\n' \
		'dry run, all five already on npm: a notice, not a failure (#966)'
	# #958: the real-run fallback accepts only the bytes this run verified.
	behaviour_mutant 'a real run taking a version npm has as published without comparing, as before #958' \
		$'                same_as_npm "$pkg" || same=$?\n                if [ "$same" -eq 0 ]; then\n                  echo "${pkg}@${VERSION} is already on npm with exactly' \
		$'                true || same=$?\n                if [ "$same" -eq 0 ]; then\n                  echo "${pkg}@${VERSION} is already on npm with exactly' \
		'real run, npm serving another build of one package: refused (#958)'
	behaviour_mutant 'the comparison by type and path only, not by content (#958)' \
		$'            find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum || exit 1\n' '' \
		'real run, npm serving another build of one package: refused (#958)'
	behaviour_mutant 'the comparison by content only, blind to an extra link, behind no listing check (#958)' \
		$'            find . -mindepth 1 -not -type d -printf \'%y %P\\n\' | LC_ALL=C sort || exit 1\n' '' \
		'real run, npm serving an extra link beside the same files: refused (#958)' \
		$'            if grep -qv \'^package/\' <<<"$names"; then return 1; fi\n            if grep -qv \'^[-d]$\' <<<"$types"; then return 1; fi\n' ''
	behaviour_mutant 'nothing compared taken as a match (#958)' \
		$'            [ -n "$(find bin -type f -print -quit 2>/dev/null)" ] || exit 1\n' '' \
		'real run, an empty bin here and on npm: refused, nothing was compared (#958)'
	behaviour_mutant 'a tarball judged by what GNU tar shows, behind no listing check (#958 security review)' \
		$'            [ "$(find "${tmp}/x" -mindepth 1 -maxdepth 1 -printf \'%P %y\\n\')" = "package d" ] || return 1\n' '' \
		'real run, a tarball whose package is a link to this very package: refused (#958)' \
		$'            if grep -qv \'^package/\' <<<"$names"; then return 1; fi\n            if grep -qv \'^[-d]$\' <<<"$types"; then return 1; fi\n' ''
	behaviour_mutant 'a second top-level directory let through, behind no listing check (#958 security review)' \
		$'            [ "$(find "${tmp}/x" -mindepth 1 -maxdepth 1 -printf \'%P %y\\n\')" = "package d" ] || return 1\n' '' \
		'real run, a tarball with a second top-level directory: refused (#958)' \
		$'            if grep -qv \'^package/\' <<<"$names"; then return 1; fi\n            if grep -qv \'^[-d]$\' <<<"$types"; then return 1; fi\n' ''
	behaviour_mutant 'members outside package/ let through the listing (#958 security re-review)' \
		$'            if grep -qv \'^package/\' <<<"$names"; then return 1; fi\n' '' \
		'real run, members spelled ./package/: refused (#958)'
	behaviour_mutant 'links let through the listing (#958 security re-review)' \
		$'            if grep -qv \'^[-d]$\' <<<"$types"; then return 1; fi\n' '' \
		'real run, a hard link to a member sent again later: refused (#958)'
	behaviour_mutant 'only bin compared, package.json left out (#958 security review)' \
		$'            find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum || exit 1\n' \
		$'            find bin -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum || exit 1\n' \
		'real run, npm serving another package.json with the same bin: refused (#958)'
	behaviour_mutant 'unprintable names let through to the log (#958 security review)' \
		$'            [ -z "$(LC_ALL=C find . -name \'*[![:print:]]*\' -print -quit)" ] || exit 1\n' '' \
		'a carriage return in a tarball name never reaches the log (#958)'
	behaviour_mutant 'the download not checked against dist.integrity (#958)' \
		$'            [ "sha512-${got}" = "$integrity" ] || return 2\n' '' \
		'real run, a download that does not match dist.integrity: refused (#958)'
	behaviour_mutant 'any dist.integrity accepted, an empty one included (#958)' \
		$'            [[ "$integrity" =~ ^sha512-[A-Za-z0-9+/]{86}==$ ]] || return 2\n' '' \
		'real run, an empty dist.integrity while the local digest fails: refused (#958)'
	behaviour_mutant 'a tarball fetched from wherever npm view points (#958)' \
		$'            [[ "$url" =~ ^https://registry\\.npmjs\\.org/[^[:space:]]+\\.tgz$ ]] || return 2\n' '' \
		'real run, a tarball URL off the registry: refused (#958)'
	behaviour_mutant 'a real run that cannot compare taking the version as published (#958)' \
		$'re-run this job."\n                  exit 1\n' $'re-run this job."\n' \
		'real run, a tarball that cannot be fetched: refused (#958)'
	behaviour_mutant 'a dry run failing because npm serves another build, against #966' \
		$'the sidecar is not reproducible across runs."\n' $'the sidecar is not reproducible across runs."\n                  exit 1\n' \
		'dry run, npm serving another build: a notice that a real run would stop, not a failure (#966, #958)'
	behaviour_mutant 'a dry run failing when it cannot compare, against #966' \
		$'a real run would stop here (#958)."\n' $'a real run would stop here (#958)."\n                  exit 1\n' \
		'dry run, a comparison that cannot complete: a warning, not a failure (#966, #958)'
}

echo
echo "release.yml tag guard (executed verbatim) (#998)"
# The guard decides whether the bump PR may open. It used to read any gh api
# failure as "no such tag", so a rate limit or a 5xx let the bump merge and
# the tag step then fail on a tag that existed. The stub prints what gh
# 2.102.0 printed on stdout and stderr for each case, exits as gh did, and
# records how it was called: measured against GitHub (a tag that exists, a
# tag that does not, a repository that does not, a bad token, a refused
# proxy) and against a local server answering each status (403, 429, 500,
# 502, 503, and a 200 carrying HTML, nothing or an object). Ref objects are
# cut to the field the guard reads.
TAG_GUARD="$(YQ_FILE="${CUT_WORKFLOW}" yq step cut 'Guard - tag must not already exist')" || TAG_GUARD=""
if [ -z "$TAG_GUARD" ]; then
	no "found release.yml's tag guard step"
else
	mkdir -p "${WORK}/ghstub"
	cat >"${WORK}/ghstub/gh" <<-STUB
		#!/bin/sh
		printf '%s\n' "\$*" >>"${WORK}/ghstub/calls"
		cat "${WORK}/ghstub/stdout"
		cat "${WORK}/ghstub/stderr" >&2
		exit "\$(cat "${WORK}/ghstub/rc")"
	STUB
	chmod +x "${WORK}/ghstub/gh"
	# tag_case <label> <free|taken|blocked|fail> <gh exit> <gh stdout> [gh stderr]
	tag_case() {
		local label="$1" want="$2"
		printf '%s' "$4" >"${WORK}/ghstub/stdout"
		printf '%s' "${5:-}" >"${WORK}/ghstub/stderr"
		printf '%s' "$3" >"${WORK}/ghstub/rc"
		rm -f "${WORK}/ghstub/calls"
		# As the runner runs a step with no shell: (bash -e {0}), from a
		# directory of its own.
		mkdir -p "${WORK}/tg"
		(cd "${WORK}/tg" && env -i PATH="${WORK}/ghstub:$PATH" GITHUB_REPOSITORY=o/r NEW=1.2.3 \
			bash -e -c "$TAG_GUARD") >"${WORK}/tg/log" 2>&1
		RC=$?
		local calls ok_=0
		calls="$(cat "${WORK}/ghstub/calls" 2>/dev/null)"
		case "$want" in
		free) [ "$RC" -eq 0 ] && ! grep -q '::error::' "${WORK}/tg/log" && ok_=1 ;;
		taken) [ "$RC" -ne 0 ] && grep -qxF '::error::Tag v1.2.3 already exists' "${WORK}/tg/log" && ok_=1 ;;
		blocked) [ "$RC" -ne 0 ] && grep -qxF '::error::A tag under v1.2.3/ exists, so the tag v1.2.3 cannot be created' "${WORK}/tg/log" && ok_=1 ;;
		fail) [ "$RC" -ne 0 ] && grep -qF '::error::Could not establish whether the tag v1.2.3 exists' "${WORK}/tg/log" && ok_=1 ;;
		esac
		if [ "$ok_" = 1 ] && [ "$calls" = 'api repos/o/r/git/matching-refs/tags/v1.2.3' ]; then
			ok "tag guard: ${label}"
		else
			no "tag guard: ${label}" "exit ${RC}; gh calls: ${calls}; log: $(cat "${WORK}/tg/log")"
		fi
	}
	gh_404=$'{"message":"Not Found","documentation_url":"https://docs.github.com/rest/git/refs#list-matching-references","status":"404"}'
	gh_401=$'{\r\n  "message": "Bad credentials",\r\n  "documentation_url": "https://docs.github.com/rest",\r\n  "status": "401"\r\n}'
	ref_exact='[{"ref":"refs/tags/v1.2.3","object":{"sha":"0000000000000000000000000000000000000001","type":"commit"}}]'
	ref_longer='[{"ref":"refs/tags/v1.2.3-rc.1","object":{"sha":"0000000000000000000000000000000000000002","type":"commit"}},{"ref":"refs/tags/v1.2.30","object":{"sha":"0000000000000000000000000000000000000003","type":"commit"}}]'
	ref_both='[{"ref":"refs/tags/v1.2.3","object":{"sha":"0000000000000000000000000000000000000001","type":"commit"}},{"ref":"refs/tags/v1.2.30","object":{"sha":"0000000000000000000000000000000000000003","type":"commit"}}]'
	tag_case 'no tag of that name (an empty list) is free' free 0 '[]'
	tag_case 'the tag itself is taken' taken 0 "$ref_exact"
	tag_case 'only longer tags sharing the prefix (v1.2.3-rc.1, v1.2.30) is free' free 0 "$ref_longer"
	tag_case 'the tag among longer ones is taken' taken 0 "$ref_both"
	# git refuses refs/tags/v1.2.3 while refs/tags/v1.2.3/x exists, so the
	# tag step would fail after the bump merged (review of #998).
	tag_case 'a tag under v1.2.3/ blocks it' blocked 0 '[{"ref":"refs/tags/v1.2.3/x","object":{"sha":"0000000000000000000000000000000000000004","type":"commit"}}]'
	tag_case 'a 404 (as for a repository that does not exist) fails' fail 1 "$gh_404" 'gh: Not Found (HTTP 404)'
	tag_case 'a bad token (401) fails' fail 1 "$gh_401" 'gh: Bad credentials (HTTP 401)'
	tag_case 'a rate limit (403) fails' fail 1 '{"message":"API rate limit exceeded for installation ID 1.","documentation_url":"https://docs.github.com/rest/overview/rate-limits-for-the-rest-api","status":"403"}' 'gh: API rate limit exceeded for installation ID 1. (HTTP 403)'
	tag_case 'a rate limit (429) fails' fail 1 '{"message":"API rate limit exceeded","status":"429"}' 'gh: API rate limit exceeded (HTTP 429)'
	tag_case 'a 500 fails' fail 1 '{"message":"Server Error"}' 'gh: Server Error (HTTP 500)'
	tag_case 'a 502 with an HTML body fails' fail 1 '<html>bad gateway</html>' 'gh: HTTP 502'
	tag_case 'a 503 fails' fail 1 '{"message":"Service Unavailable"}' 'gh: Service Unavailable (HTTP 503)'
	tag_case 'a network error fails' fail 1 '' 'Get "https://api.github.com/repos/o/r/git/matching-refs/tags/v1.2.3": proxyconnect tcp: dial tcp 127.0.0.1:9: i/o timeout'
	tag_case 'gh not found at all fails' fail 127 ''
	tag_case 'a 200 carrying HTML (a captive portal) fails' fail 0 '<html>login</html>'
	if grep -qF 'gh api exit 0: ; answer: <html>login</html>)' "${WORK}/tg/log"; then
		ok "tag guard: an answer that is not a list of refs is shown in the error"
	else
		no "tag guard: an answer that is not a list of refs is shown in the error" "$(cat "${WORK}/tg/log")"
	fi
	tag_case 'a 200 carrying nothing fails' fail 0 ''
	tag_case 'a 200 carrying one ref object, not a list, fails' fail 0 '{"ref":"refs/tags/v1.2.3"}'
	tag_case 'two JSON values fails' fail 0 $'[]\n'"$ref_exact"
	tag_case 'a list of names, not ref objects, fails' fail 0 '["refs/tags/v1.2.3"]'
	tag_case 'a ref object without a ref field fails' fail 0 '[{"name":"refs/tags/v1.2.3"}]'
	tag_case 'the tag beside a ref that is not a string fails' fail 0 '[{"ref":"refs/tags/v1.2.3"},{"ref":1}]'
	tag_case 'a ref that is not a string fails' fail 0 '[{"ref":1}]'
	tag_case 'a failing gh that printed an empty list fails' fail 1 '[]'
	tag_case 'gh error text carrying a workflow command fails on one line' fail 1 '' $'gh: x\n::add-mask::y\r::stop-commands::z (HTTP 500)'
	if [ "$(grep -c '^::' "${WORK}/tg/log")" = 1 ]; then
		ok "tag guard: gh error text cannot start a workflow command"
	else
		no "tag guard: gh error text cannot start a workflow command" "$(cat "${WORK}/tg/log")"
	fi
	# The cases hold the decision only while the step is the one they ran.
	# Each mutant reopens one hole in a copy of the step, and the case it
	# exists for must then fail.
	# tag_mutant <label> <exact text> <replacement> <tag_case arguments...>
	tag_mutant() {
		local label="$1" old="$2" new="$3"
		shift 3
		local mutated
		mutated="$(OLD="$old" NEW="$new" SRC="$TAG_GUARD" bun -e 'const s = process.env.SRC; if (!s.includes(process.env.OLD)) process.exit(2); process.stdout.write(s.replace(process.env.OLD, () => process.env.NEW));')" || {
			no "tag guard mutant '${label}' could be applied (the step no longer has the text it mutates)"
			return
		}
		local res; res="$(TAG_GUARD="$mutated" tag_case "$@")"; if grep -q "^  FAIL" <<<"$res"; then ok "reports: ${label}"; else no "reports: ${label}" "the case passed a step with this hole"; fi
	}
	# shellcheck disable=SC2016 # literal workflow text, not shell.
	{
		tag_mutant 'any failure read as a free tag, as before #998' \
			$'\nfree)\n' $'\nfree|unknown)\n' \
			'a 503 fails' fail 1 '{"message":"Service Unavailable"}' 'gh: Service Unavailable (HTTP 503)'
		tag_mutant 'a 404 read as a free tag (#998)' \
			'[ "$rc" -eq 0 ] || verdict=unknown' '[ "$rc" -eq 0 ] || verdict=unknown; grep -q "HTTP 404" "$err" && verdict=free' \
			'a 404 (as for a repository that does not exist) fails' fail 1 "$gh_404" 'gh: Not Found (HTTP 404)'
		tag_mutant 'the exit status of gh not consulted (#998)' \
			'[ "$rc" -eq 0 ] || verdict=unknown' ':' \
			'a failing gh that printed an empty list fails' fail 1 '[]'
		tag_mutant 'any tag sharing the prefix read as this one (#998)' \
			'any(.[0][]; .ref == $ref)' 'any(.[0][]; .ref | startswith($ref))' \
			'only longer tags sharing the prefix (v1.2.3-rc.1, v1.2.30) is free' free 0 "$ref_longer"
		tag_mutant 'the tag looked for only as the first ref (#998)' \
			'any(.[0][]; .ref == $ref)' '.[0][0].ref == $ref' \
			'the tag among longer ones is taken' taken 0 "$(jq -c 'reverse' <<<"$ref_both")"
		tag_mutant 'the first of several answers taken as the answer (#998)' \
			'if length == 1 and' 'if length >= 1 and' \
			'two JSON values fails' fail 0 $'[]\n'"$ref_exact"
		tag_mutant 'a malformed list of refs trusted as an answer (it reads as taken) (#998)' \
			'(.[0] | type == "array" and all(.[]; type == "object" and (.ref | type) == "string"))' '(.[0] | type == "array")' \
			'the tag beside a ref that is not a string fails' fail 0 '[{"ref":"refs/tags/v1.2.3"},{"ref":1}]'
		tag_mutant 'a tag under the name read as no tag (#998 review)' \
			' elif any(.[0][]; .ref | startswith($ref + "/")) then "blocked"' '' \
			'a tag under v1.2.3/ blocks it' blocked 0 '[{"ref":"refs/tags/v1.2.3/x"}]'
		tag_mutant 'the single-ref endpoint again, seen in the call it makes (#998)' \
			'/git/matching-refs/tags/' '/git/ref/tags/' \
			'no tag of that name (an empty list) is free' free 0 '[]'
	}
fi

echo
echo "the pinned npm is installed from a tarball checked against NPM_INTEGRITY (executed verbatim) (#1000)"
# Each step that installs npm (pack-brain, publish-brain, publish-sidecar)
# runs against a curl stub serving a fixture tarball and an npm stub that
# records what it is asked to install and hashes that file; openssl,
# base64 and mktemp are the real ones. NPM_INTEGRITY is the fixture sha512,
# as the workflow pin is the real tarball sha512 (workflow-hardening.test.sh
# checks that one against the registry).
NPM_STEPS=()
for spec in "${WORKFLOW}|pack-brain|Install the pinned npm" "${WORKFLOW}|publish-brain|Ensure npm supports Trusted Publishing" \
	"${SIDECAR_WORKFLOW}|publish-sidecar|Ensure npm supports Trusted Publishing"; do
	IFS='|' read -r f j s <<<"$spec"
	t="$(YQ_FILE="$f" yq step "$j" "$s")" || t=""
	if [ -z "$t" ]; then no "found ${j}: ${s}"; else NPM_STEPS+=("$t"); fi
done
if [ "${#NPM_STEPS[@]}" = 3 ] && [ "${NPM_STEPS[0]}" = "${NPM_STEPS[1]}" ] && [ "${NPM_STEPS[1]}" = "${NPM_STEPS[2]}" ]; then
	ok "the three npm install steps are one script"
else
	no "the three npm install steps are one script" "they differ, so the cases below hold for one of them only"
fi
NPM_STEP="${NPM_STEPS[0]:-}"
mkdir -p "${WORK}/npmi/bin"
cat >"${WORK}/npmi/bin/curl" <<-STUB
	#!/bin/sh
	printf '%s\n' "\$*" >>"${WORK}/npmi/curl.calls"
	o=""; prev=""
	for a in "\$@"; do [ "\$prev" = "-o" ] && o="\$a"; prev="\$a"; done
	printf '%s' "\$o" >"${WORK}/npmi/opath"
	rc="\$(cat "${WORK}/npmi/curl.rc")"
	[ "\$rc" = 0 ] || exit "\$rc"
	cat "${WORK}/npmi/served" >"\$o"
STUB
cat >"${WORK}/npmi/bin/npm" <<-STUB
	#!/bin/sh
	printf '%s\n' "\$*" >>"${WORK}/npmi/npm.calls"
	if [ "\$1" = --version ]; then cat "${WORK}/npmi/reports"; echo; exit 0; fi
	for a in "\$@"; do last="\$a"; done
	openssl dgst -sha512 -binary "\$last" | base64 -w0 >"${WORK}/npmi/installed"
STUB
chmod +x "${WORK}/npmi/bin/curl" "${WORK}/npmi/bin/npm"
printf 'the npm tarball this test pins\n' >"${WORK}/npmi/good"
NPMI_GOOD="sha512-$(openssl dgst -sha512 -binary "${WORK}/npmi/good" | base64 -w0)"
# npmi_case <label> <ok|refused> <served file> <curl exit> [VAR=value...]
# A refused case must fail with an ::error:: and never ask npm to install.
npmi_case() {
	local label="$1" want="$2" served="$3" crc="$4"
	shift 4
	cp "$served" "${WORK}/npmi/served"
	printf '%s' "$crc" >"${WORK}/npmi/curl.rc"
	printf '12.1.0' >"${WORK}/npmi/reports"
	rm -rf "${WORK}/npmi/tmp" "${WORK}/npmi/cwd" "${WORK}/npmi/curl.calls" "${WORK}/npmi/npm.calls" "${WORK}/npmi/installed" "${WORK}/npmi/opath"
	# A directory of its own, holding what a relative TMPDIR would name, as
	# a checkout could (review of #1000).
	mkdir -p "${WORK}/npmi/tmp" "${WORK}/npmi/cwd/git+https:/evil.example/r"
	# With the variables a runner sets, so code that acts only on a runner
	# acts here too (review of #1000).
	(cd "${WORK}/npmi/cwd" && env -i PATH="${WORK}/npmi/bin:$PATH" TMPDIR="${WORK}/npmi/tmp" GITHUB_ACTIONS=true CI=true RUNNER_TEMP="${WORK}/npmi/tmp" RUNNER_OS=Linux \
		NPM_VERSION=12.1.0 NPM_INTEGRITY="$NPMI_GOOD" "$@" \
		bash -e -c "${NPMI_STEP:-$NPM_STEP}") >"${WORK}/npmi/log" 2>&1
	local rc=$? ok_=0 o curls npms
	o="$(cat "${WORK}/npmi/opath" 2>/dev/null)"
	# The step names its directory in full, under /tmp; removed here by
	# that exact name.
	if [[ "$o" =~ ^/tmp/npm\.[A-Za-z0-9]{10}/npm-[^/]*\.tgz$ ]]; then rm -rf -- "${o%/*}"; fi
	curls="$(cat "${WORK}/npmi/curl.calls" 2>/dev/null)"
	npms="$(cat "${WORK}/npmi/npm.calls" 2>/dev/null)"
	case "$want" in
	ok)
		[ "$rc" -eq 0 ] && [[ "$o" =~ ^/tmp/npm\.[A-Za-z0-9]{10}/npm-12\.1\.0\.tgz$ ]] &&
			[ "$curls" = "-fsS --proto =https --retry 3 --max-time 300 --max-filesize 67108864 -o ${o} https://registry.npmjs.org/npm/-/npm-12.1.0.tgz" ] &&
			[ "$npms" = "install -g --offline --ignore-scripts ${o}"$'\n'"--version" ] &&
			[ "sha512-$(cat "${WORK}/npmi/installed")" = "$NPMI_GOOD" ] && ok_=1
		;;
	refused) [ "$rc" -ne 0 ] && grep -q '^::error::' "${WORK}/npmi/log" && ! grep -q '^install' <<<"$npms" && ok_=1 ;;
	esac
	if [ "$ok_" = 1 ]; then
		ok "npm install: ${label}"
	else
		no "npm install: ${label}" "exit ${rc}; curl: ${curls}; npm: ${npms}; log: $(cat "${WORK}/npmi/log")"
	fi
}
printf 'some other npm tarball\n' >"${WORK}/npmi/evil"
: >"${WORK}/npmi/empty"
if [ -n "$NPM_STEP" ]; then
	npmi_case 'the pinned tarball is fetched by its fixed URL, checked, and exactly it installed, offline and without scripts' ok "${WORK}/npmi/good" 0
	npmi_case 'a dry run installs it the same way (#978)' ok "${WORK}/npmi/good" 0 DRY_RUN=true
	# A relative TMPDIR used to make the path a git spec that npm fetched in
	# place of the checked file (review of #1000).
	npmi_case 'a relative TMPDIR does not move the download or what npm installs' ok "${WORK}/npmi/good" 0 TMPDIR=git+https:/evil.example/r
	npmi_case 'a tarball with another sha512 is refused before npm installs anything' refused "${WORK}/npmi/evil" 0
	npmi_case 'an empty download is refused' refused "${WORK}/npmi/empty" 0
	npmi_case 'a failed download is refused' refused "${WORK}/npmi/good" 22
	npmi_case 'an empty NPM_INTEGRITY is refused' refused "${WORK}/npmi/good" 0 NPM_INTEGRITY=
	npmi_case 'NPM_INTEGRITY naming another tarball is refused' refused "${WORK}/npmi/good" 0 NPM_INTEGRITY="sha512-$(openssl dgst -sha512 -binary "${WORK}/npmi/evil" | base64 -w0)"
	npmi_case 'an NPM_VERSION that is an alias is refused' refused "${WORK}/npmi/good" 0 NPM_VERSION=npm:evil-pkg@12.1.0
	if [ -z "$(cat "${WORK}/npmi/curl.calls" 2>/dev/null)" ]; then
		ok "npm install: an NPM_VERSION that is an alias is refused before anything is downloaded"
	else
		no "npm install: an NPM_VERSION that is an alias is refused before anything is downloaded" "curl: $(cat "${WORK}/npmi/curl.calls")"
	fi
	# npmi_mutant <label> <exact text> <replacement> <npmi_case arguments...>
	npmi_mutant() {
		local label="$1" old="$2" new="$3"
		shift 3
		local mutated
		mutated="$(OLD="$old" NEW="$new" SRC="$NPM_STEP" bun -e 'const s = process.env.SRC; if (!s.includes(process.env.OLD)) process.exit(2); process.stdout.write(s.replace(process.env.OLD, () => process.env.NEW));')" || {
			no "npm install mutant '${label}' could be applied (the step no longer has the text it mutates)"
			return
		}
		local res; res="$(NPMI_STEP="$mutated" npmi_case "$@")"; if grep -q "^  FAIL" <<<"$res"; then ok "reports: ${label}"; else no "reports: ${label}" "the case passed a step with this hole"; fi
	}
	# shellcheck disable=SC2016 # literal workflow text, not shell.
	{
		npmi_mutant 'the tarball installed without its sha512 check (#1000)' \
			$'[ "$got" = "$NPM_INTEGRITY" ] || { echo "::error::npm-${NPM_VERSION}.tgz from the registry is ${got}, not the pinned NPM_INTEGRITY (#1000)"; exit 1; }\n' '' \
			'a tarball with another sha512 is refused before npm installs anything' refused "${WORK}/npmi/evil" 0
		npmi_mutant 'npm installed by version again, whatever was checked (#1000)' \
			'npm install -g --offline --ignore-scripts "$npm_tgz"' 'npm install -g "npm@${NPM_VERSION}"' \
			'the pinned tarball is fetched by its fixed URL, checked, and exactly it installed, offline and without scripts' ok "${WORK}/npmi/good" 0
		npmi_mutant 'the tarball installed with npm free to fetch (#1000)' \
			'npm install -g --offline --ignore-scripts' 'npm install -g --ignore-scripts' \
			'the pinned tarball is fetched by its fixed URL, checked, and exactly it installed, offline and without scripts' ok "${WORK}/npmi/good" 0
		npmi_mutant 'the tarball fetched from another host (#1000)' \
			'"https://registry.npmjs.org/npm/-/npm-${NPM_VERSION}.tgz"' '"https://registry.evil.example/npm-${NPM_VERSION}.tgz"' \
			'the pinned tarball is fetched by its fixed URL, checked, and exactly it installed, offline and without scripts' ok "${WORK}/npmi/good" 0
		npmi_mutant 'the version check dropped, so an alias reaches the download (#960, #1000)' \
			$'[[ "$NPM_VERSION" =~ ^[0123456789]+\\.[0123456789]+\\.[0123456789]+$ ]] || { echo "::error::NPM_VERSION is not an exact x.y.z, so it could name another package (#960)"; exit 1; }\n' '' \
			'an NPM_VERSION that is an alias is refused' refused "${WORK}/npmi/good" 0 NPM_VERSION=npm:evil-pkg@12.1.0
	}
fi
echo
echo "${pass} passed, ${fail} failed"
[ "$fail" -eq 0 ]
