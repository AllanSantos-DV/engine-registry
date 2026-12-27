// test-artefato-layout-package.mjs — o `fetch` e a instalação leem o artefato do mesmo jeito: `.tgz` com `package.json` na raiz ou em `package/` (o layout do `npm pack`).
//
// O que precisa ser verdade:
//   • o `.tgz` com `package/package.json` e os arquivos sob `package/` passa na conferência de versão do `fetch` (`versaoDivergente`) e é INSTALADO pelo `ensure`:
//     `bin/package.json` e o `entry` ficam direto em `extractTo`, sem a pasta `package/` no meio;
//   • o mesmo layout com a versão errada é recusado pelos dois, com a versão que o artefato diz;
//   • `.tgz` sem `package.json` em nenhum dos dois lugares é recusado pelos dois (o `ensure` diz "package.json ausente").
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME, TEMP e TMP isolados, downloads de memória, sem rede.
//
//   node tests/test-artefato-layout-package.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "layout-pkg-"));
const ambiente = { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: join(RUN, "local"), ENGINE_KIT_HOME: join(RUN, "kit-home"), TEMP: join(RUN, "tmp"), TMP: join(RUN, "tmp") };
for (const d of Object.values(ambiente).slice(2)) mkdirSync(d, { recursive: true });
Object.assign(process.env, ambiente);
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { ensureCommand } = await import("../kit/ensure.mjs");
const { fetchCommand } = await import("../kit/fetch.mjs");
const { versaoDivergente } = await import("../kit/fetch.mjs");
const { signBlob } = await import("../kit/index.mjs");
const { tarBinary } = await import("../kit/provision.mjs");
const { owner, homeOf, registry } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 400)}` : ""}`); };
const globalFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error("sem rede no teste"); };

/** `.tgz` no layout do `npm pack`: tudo sob `package/`, com o `package.json` de `pkg` (ou sem ele). */
const tgzNpm = (nome, pkg) => {
  const src = join(RUN, `src-${nome}`), dir = join(src, "package");
  mkdirSync(dir, { recursive: true });
  if (pkg) writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  writeFileSync(join(dir, `${nome}.mjs`), "");
  const tgz = `${src}.tgz`;
  execFileSync(tarBinary(), ["-czf", tgz, "-C", src, "package"], { stdio: "ignore", windowsHide: true });
  return { tgz, blob: readFileSync(tgz) };
};

/** Motor `nome` na 1.0.0 cujo artefato é `blob`, com o sha256 e a assinatura reais. */
const motorCom = (nome, blob) => {
  const reg = registry({ [nome]: "1.0.0" }), base = `https://github.com/x/y/releases/download/${nome}-v1.0.0/${nome}.tgz`;
  const mapa = { [base]: blob, [`${base}.sha256`]: Buffer.from(`${createHash("sha256").update(blob).digest("hex")}  ${nome}.tgz\n`), [`${base}.sig`]: signBlob(blob, owner.privateKeyHex) };
  const fetcher = async (url) => { if (!(url in mapa)) { const e = new Error("HTTP 404"); e.status = 404; throw e; } return mapa[url]; };
  return { opts: { bundled: reg.manifest, manifest: reg.manifest, fetcher } };
};

console.log("== package/package.json com a versão certa: o fetch aprova e o ensure instala ==");
{
  const { tgz, blob } = tgzNpm("pk-ok", { name: "pk-ok", version: "1.0.0" });
  const v = await versaoDivergente(tgz, { name: "pk-ok", version: "1.0.0" });
  check("versaoDivergente aprova", v === null, v);
  const m = motorCom("pk-ok", blob), dest = join(RUN, "dest-ok");
  mkdirSync(dest);
  const f = await fetchCommand("pk-ok", { ...m.opts, destDir: dest });
  check("fetchCommand aprova", f.ok === true, JSON.stringify(f));
  const r = await ensureCommand("pk-ok", m.opts);
  check("ensureCommand instala", r.ok === true && r.version === "1.0.0", JSON.stringify(r));
  const bin = join(homeOf("pk-ok"), "bin");
  check("  bin/package.json e o entry ficam direto em extractTo", existsSync(join(bin, "package.json")) && existsSync(join(bin, "pk-ok.mjs")), JSON.stringify(r));
  check("  sem a pasta package/ no meio", !existsSync(join(bin, "package")));
  const again = await ensureCommand("pk-ok", m.opts);
  check("  o segundo ensure reconhece a instalação (reusa)", again.ok === true && again.reused === true, JSON.stringify(again));
}

console.log("\n== package/package.json com a versão errada: os dois recusam ==");
{
  const { tgz, blob } = tgzNpm("pk-velho", { name: "pk-velho", version: "0.9.0" });
  const v = await versaoDivergente(tgz, { name: "pk-velho", version: "1.0.0" });
  check("versaoDivergente recusa dizendo v0.9.0", typeof v === "string" && /v0\.9\.0/.test(v), v);
  const m = motorCom("pk-velho", blob), dest = join(RUN, "dest-velho");
  mkdirSync(dest);
  const f = await fetchCommand("pk-velho", { ...m.opts, destDir: dest });
  check("fetchCommand recusa", f.ok === false && /v0\.9\.0/.test(f.reason), JSON.stringify(f));
  const r = await ensureCommand("pk-velho", m.opts);
  check("ensureCommand recusa dizendo v0.9.0", r.ok === false && /v0\.9\.0/.test(r.reason), JSON.stringify(r));
  check("  nada foi instalado", !existsSync(join(homeOf("pk-velho"), "bin")));
}

console.log("\n== sem package.json em nenhum dos dois lugares: os dois recusam ==");
{
  const { tgz, blob } = tgzNpm("pk-sem", null);
  const v = await versaoDivergente(tgz, { name: "pk-sem", version: "1.0.0" });
  check("versaoDivergente recusa", typeof v === "string" && /ausente|ilegível/.test(v), v);
  const m = motorCom("pk-sem", blob), r = await ensureCommand("pk-sem", m.opts);
  check("ensureCommand recusa: package.json ausente", r.ok === false && /package\.json ausente/.test(r.reason), JSON.stringify(r));
  check("  nada foi instalado", !existsSync(join(homeOf("pk-sem"), "bin")));
}

globalThis.fetch = globalFetch;
rmSync(RUN, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exitCode = failures ? 1 : 0;
