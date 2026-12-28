// test-export-cyclonedx.mjs — `engine-kit export --formato cyclonedx`: o inventário CycloneDX 1.6 dos motores instalados, sem rede.
//
// O que precisa ser verdade:
//   • um componente por motor instalado (type, name, version), com os arquivos aninhados e o SHA-256 de cada um;
//   • os arquivos vêm do registro da extração (`.engine-kit-files.json`) ou, sem ele, são calculados do disco, e o documento diz qual;
//   • registro corrompido é recusado, nunca trocado em silêncio pelo cálculo do disco;
//   • sem `--formato` o export é o de sempre; formato desconhecido é recusado.
import "./_tmp.mjs";
import "./_casa-isolada.mjs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { criarRegistroFalso } from "./_registro-falso.mjs";

const RUN = mkdtempSync(join(tmpdir(), "cdx-"));
const { registry, homeOf } = await criarRegistroFalso(RUN);
const { ensureCommand } = await import("../kit/ensure.mjs");
const { exportCommand } = await import("../kit/export-import.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${cond ? "" : ` — ${detail}`}`); };
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");

const v1 = registry({ "cx-um": "1.0.0", "cx-dois": "2.1.0" });
await ensureCommand("cx-um", { ...v1.opts, log: () => {} });
await ensureCommand("cx-dois", { ...v1.opts, log: () => {} });
rmSync(join(homeOf("cx-dois"), "bin", ".engine-kit-files.json"));

const r = exportCommand(undefined, { bundled: v1.manifest, formato: "cyclonedx" });
const d = r.doc ?? {};
check("documento CycloneDX 1.6", r.ok && d.bomFormat === "CycloneDX" && d.specVersion === "1.6", JSON.stringify(r).slice(0, 300));
check("um componente por motor, com type, name e version", JSON.stringify((d.components ?? []).map((c) => [c.type, c.name, c.version])) === JSON.stringify([["application", "cx-um", "1.0.0"], ["application", "cx-dois", "2.1.0"]]), JSON.stringify(d.components));
for (const [name, fonte] of [["cx-um", ".engine-kit-files.json"], ["cx-dois", "disco"]]) {
  const c = d.components?.find((x) => x.name === name);
  const esperado = [`${name}.mjs`, "package.json"].map((f) => ({ type: "file", name: f, hashes: [{ alg: "SHA-256", content: sha(join(homeOf(name), "bin", f)) }] }));
  check(`${name}: os arquivos aninhados com o SHA-256 de cada um`, JSON.stringify(c?.components) === JSON.stringify(esperado), JSON.stringify(c?.components));
  check(`${name}: diz que a lista veio de ${fonte}`, c?.properties?.[0]?.name === "engine-kit:fonte-dos-arquivos" && c.properties[0].value === fonte, JSON.stringify(c?.properties));
}
check("não leva caminho local", r.ok && !JSON.stringify(d).includes("homes"), JSON.stringify(d).slice(0, 300));

const arq = join(RUN, "bom.json");
const g = exportCommand(arq, { bundled: v1.manifest, formato: "cyclonedx" });
check("com arquivo grava o mesmo documento", g.ok && g.file === arq && JSON.stringify(JSON.parse(readFileSync(arq, "utf8"))) === JSON.stringify(d), JSON.stringify(g).slice(0, 200));

const antigo = exportCommand(undefined, { bundled: v1.manifest });
check("sem formato o documento é o do import", antigo.ok && Object.keys(antigo.doc).join() === "formato,kit,engines", JSON.stringify(antigo));
const outro = exportCommand(undefined, { bundled: v1.manifest, formato: "spdx" });
check("formato desconhecido é recusado", outro.ok === false && /spdx/.test(outro.reason), JSON.stringify(outro).slice(0, 200));

writeFileSync(join(homeOf("cx-um"), "bin", ".engine-kit-files.json"), "{ ilegível");
const torto = exportCommand(undefined, { bundled: v1.manifest, formato: "cyclonedx" });
check("registro de arquivos corrompido: recusa nomeando o motor", torto.ok === false && /cx-um/.test(torto.reason), JSON.stringify(torto).slice(0, 200));

const CLI = fileURLToPath(new URL("../kit/cli.mjs", import.meta.url));
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", windowsHide: true, env: { ...process.env, ENGINE_KIT_NO_NOTIFY: "1", ENGINE_KIT_UPDATED_FROM: "0.0.0" } });
const c1 = cli("export", "--formato", "cyclonedx");
check("cli: imprime o JSON CycloneDX no stdout", c1.status === 0 && JSON.parse(c1.stdout || "{}").bomFormat === "CycloneDX", `${c1.status} ${c1.stderr}`);
const c2 = cli("export", "--formato");
check("cli: --formato sem valor é recusado", c2.status === 1 && /--formato precisa de um valor/.test(c2.stderr), `${c2.status} ${c2.stderr}`);

console.log(failures ? `\n== ${failures} falha(s) ==` : "\n== export cyclonedx OK ==");
process.exitCode = failures ? 1 : 0;
