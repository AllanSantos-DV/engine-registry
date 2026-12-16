// test-manifest-versions.mjs — cada produto do manifest.json lista a versão da última release publicada dele.
//
//   node tests/test-manifest-versions.mjs          # offline: o comparador contra fixtures
//   node tests/test-manifest-versions.mjs --live   # CI: lê as releases do GitHub e compara com o manifest.json
//
// A verdade é a release (não a tag): é dela que o consumidor baixa. Rascunho e pré-release não contam. Uma release
// `<produto>-vX.Y.Z` sem entrada no manifest também reprova, porque o produto publicado fica invisível no registro.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { versionProblems, products, publishedReleases } from "../tools/versoes-do-catalogo.mjs";

const REPO = join(import.meta.dirname, "..");
const live = process.argv.includes("--live");
let failures = 0;
const check = (name, cond, detail = "") => {
  if (!cond) { failures++; }
  console.log(`${cond ? "  OK  " : " FALHA"} ${name}${detail ? ` — ${detail}` : ""}`);
};

console.log(`== versões do manifest contra as releases (${live ? "ao vivo" : "offline"}) ==\n`);

const fixture = {
  engines: [{ name: "motor-a", version: "1.2.0", install: { repo: "o/r", tag: "motor-a-v{version}" } }],
  apps: [{ name: "app-b", version: "0.3.0", release: { repo: "o/r", tag: "app-b-v{version}" } }]
};
const releases = (extra = []) => ({ "o/r": ["motor-a-v1.1.9", "motor-a-v1.2.0", "app-b-v0.3.0", "engine-kit-v0.2.5", "app-b-latest", ...extra] });

check("manifest em dia com as releases passa", versionProblems(fixture, releases()).length === 0, versionProblems(fixture, releases()).join("; "));
check("release mais nova que o manifest reprova",
  versionProblems(fixture, releases(["motor-a-v1.10.0"])).some((p) => p.includes("lista 1.2.0, última release é 1.10.0")));
check("app defasado também reprova",
  versionProblems(fixture, releases(["app-b-v0.4.0"])).some((p) => p.startsWith("app-b:")));
check("produto sem nenhuma release reprova",
  versionProblems(fixture, { "o/r": ["app-b-v0.3.0"] }).some((p) => p.startsWith("motor-a: nenhuma release")));
check("release de produto sem entrada no manifest reprova",
  versionProblems(fixture, releases(["motor-c-v0.1.0"])).some((p) => p.includes("motor-c-v0.1.0") && p.includes("sem entrada")));
const pendente = { engines: [...fixture.engines, { name: "motor-novo", version: "0.1.0", status: "pending-release", install: { repo: "o/r", tag: "motor-novo-v{version}" } }], apps: fixture.apps };
check("motor pending-release sem release não reprova", versionProblems(pendente, releases()).length === 0, versionProblems(pendente, releases()).join("; "));
check("motor pending-release com a release já publicada reprova: falta tirar o status",
  versionProblems(pendente, releases(["motor-novo-v0.1.0"])).some((p) => p.startsWith("motor-novo:") && p.includes("pending-release")));
check("tag do próprio engine-kit e canal sem versão não contam como produto",
  !versionProblems(fixture, releases()).some((p) => p.includes("engine-kit") || p.includes("latest")));

if (live) {
  const manifest = JSON.parse(readFileSync(join(REPO, "manifest.json"), "utf8"));
  const repos = [...new Set(products(manifest).map((p) => p.repo))];
  const releasesByRepo = Object.fromEntries(await Promise.all(repos.map(async (r) => [r, await publishedReleases(r)])));
  const problems = versionProblems(manifest, releasesByRepo);
  for (const p of products(manifest)) {
    const own = problems.filter((x) => x.startsWith(`${p.name}:`));
    check(`${p.name} ${p.version} é a última release publicada`, own.length === 0, own.join("; "));
  }
  for (const p of problems.filter((x) => x.includes("sem entrada no manifest"))) { check("release publicada tem entrada no manifest", false, p); }
}

console.log(failures ? `\n== ${failures} FALHA(S) ==` : "\n== TUDO VERDE ==");
process.exit(failures ? 1 : 0);
