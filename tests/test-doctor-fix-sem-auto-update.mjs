// test-doctor-fix-sem-auto-update.mjs — `doctor --fix` com ENGINE_KIT_NO_AUTO_UPDATE reinstala a versão INSTALADA ao reparar, não a do registry.
//
// O que precisa ser verdade:
//   • motor v1.0.0 instalado, registry em v1.1.0, conferência ADULTERADA ou ILEGÍVEL, atualização automática desligada: o plano diz reparar a v1.0.0 e o --fix
//     reinstala a v1.0.0 (instalada), sai 0 e o --verify seguinte fica OK;
//   • sem a variável o reparo continua trazendo a versão do registry (v1.1.0).
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA e ENGINE_KIT_HOME isolados, registry e downloads de memória (o .tgz é real), o CLI roda numa cópia do kit sem rede.
//
//   node tests/test-doctor-fix-sem-auto-update.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-dfix-sem-au-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: join(RUN, "local-app-data"), ENGINE_KIT_HOME: KIT_HOME });
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { FILES_MANIFEST, hashTree } = await import("../kit/provision.mjs");
const { registry, preinstalar, homeOf, instalado } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
const bin = (n) => join(homeOf(n), "bin");

const motores = ["s-adulterado", "s-ilegivel", "s-com-auto"];
const novo = registry(Object.fromEntries(motores.map((n) => [n, "1.1.0"]))), antigo = registry(Object.fromEntries(motores.map((n) => [n, "1.0.0"])));
const extras = {};
for (const n of motores) {
  const base = `https://github.com/x/y/releases/download/${n}-v1.0.0/${n}.tgz`, a = antigo.artefatos[n];
  Object.assign(extras, { [base]: a.tgz, [`${base}.sha256`]: a.sha256, [`${base}.sig`]: a.sig });
  preinstalar(n, "1.0.0");
  writeFileSync(join(bin(n), FILES_MANIFEST), JSON.stringify(hashTree(bin(n))));
}
writeFileSync(join(bin("s-adulterado"), "s-adulterado.mjs"), "alterado");
writeFileSync(join(bin("s-ilegivel"), FILES_MANIFEST), "{corrompido");
writeFileSync(join(bin("s-com-auto"), "s-com-auto.mjs"), "alterado");

const cenario = async (nome, env) => {
  const pasta = join(RUN, nome);
  mkdirSync(pasta);
  return (await criarCliOffline(pasta, { manifest: novo.manifest, artefatos: novo.artefatos, kitHome: KIT_HOME, extras, env: { ...env, HOME: RUN, USERPROFILE: RUN } })).cli;
};
const semAuto = await cenario("sem-auto", { ENGINE_KIT_NO_AUTO_UPDATE: "1" });
const comAuto = await cenario("com-auto", { ENGINE_KIT_NO_AUTO_UPDATE: "0" });

for (const [rotulo, n, estado] of [["ADULTERADO", "s-adulterado", "ADULTERADO"], ["ILEGÍVEL", "s-ilegivel", "ILEGÍVEL"]]) {
  console.log(`\n== ${rotulo}, atualização automática desligada, registry em v1.1.0 ==`);
  const verify = () => semAuto("doctor", "--engine", n, "--verify", "--json");
  check(`o --verify marca ${estado}`, json(verify().stdout)?.[0]?.state === estado, verify().stdout);
  const plano = json(semAuto("doctor", "--fix", "--dry-run", "--verify", "--engine", n, "--json").stdout);
  check("o plano diz reparar e nomeia a v1.0.0", plano?.motores?.[0]?.acao === "reparar" && /ENGINE_KIT_NO_AUTO_UPDATE: reinstala v1\.0\.0/.test(plano.motores[0].motivo), JSON.stringify(plano));
  const f = semAuto("doctor", "--fix", "--verify", "--engine", n);
  check("o --fix reinstala a v1.0.0, sai 0, sem FALHA", f.status === 0 && new RegExp(`OK   ${n} v1\\.0\\.0`).test(f.stdout) && !/ FALHA /.test(f.stdout), f.stdout + f.stderr);
  check("o motor segue na v1.0.0", instalado(n) === "1.0.0", String(instalado(n)));
  check("a conferência seguinte fecha OK (o estado é DESATUALIZADO: o registry segue em v1.1.0)", json(verify().stdout)?.[0]?.integrity?.state === "OK", verify().stdout);
}

console.log("\n== ADULTERADO, atualização automática ligada ==");
{
  const f = comAuto("doctor", "--fix", "--verify", "--engine", "s-com-auto");
  check("o reparo traz a versão do registry (v1.1.0)", f.status === 0 && /OK   s-com-auto v1\.1\.0/.test(f.stdout) && instalado("s-com-auto") === "1.1.0", f.stdout + f.stderr);
}

rmSync(RUN, { recursive: true, force: true });
console.log(failures ? `\n== ${failures} FALHA(S) ==` : "\n== TUDO VERDE ==");
process.exit(failures ? 1 : 0);
