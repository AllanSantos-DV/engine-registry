// test-doctor-fix-sem-auto-update.mjs — `doctor --fix` com ENGINE_KIT_NO_AUTO_UPDATE repara reinstalando a versão INSTALADA, não a do registry.
//
// O que precisa ser verdade:
//   • motor instalado numa versão, registry numa mais nova, conferência ADULTERADA ou ILEGÍVEL, atualização automática desligada: o plano diz reparar a instalada, o --fix a reinstala,
//     sai 0 e o --verify seguinte fecha OK;
//   • com a atualização automática ligada o reparo traz a versão do registry;
//   • ILEGÍVEL por package.json corrompido (versão instalada desconhecida), com a atualização desligada: o plano e o --fix PULAM como falha (exit 1), nomeiam
//     `ensure <motor> --version <v>` e não instalam a versão do registry; com a atualização ligada o reparo instala a do registry.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA e ENGINE_KIT_HOME isolados, registry e downloads de memória (o .tgz é real), o CLI roda numa cópia do kit sem rede.
//
//   node tests/test-doctor-fix-sem-auto-update.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const motores = ["s-adulterado", "s-ilegivel", "s-com-auto", "s-sem-versao", "s-sem-versao-com-auto"];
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
for (const n of ["s-sem-versao", "s-sem-versao-com-auto"]) { writeFileSync(join(bin(n), "package.json"), "{corrompido"); }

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

console.log("\n== ILEGÍVEL sem versão instalada (package.json corrompido), atualização automática desligada ==");
{
  const n = "s-sem-versao", pkg = () => readFileSync(join(bin(n), "package.json"), "utf8");
  check("a linha é ILEGÍVEL e a versão instalada é desconhecida", json(semAuto("doctor", "--engine", n, "--json").stdout)?.[0]?.state === "ILEGÍVEL");
  const dry = semAuto("doctor", "--fix", "--dry-run", "--engine", n, "--json"), plano = json(dry.stdout), m = plano?.motores?.[0];
  check("o --dry-run mostra o pulo com falha, sem versão a instalar", m?.acao === "pular" && m.falha === true && !m.versao && dry.status === 1, dry.stdout + dry.stderr);
  check("o motivo diz que a versão é desconhecida e traz o comando de propósito", /desconhecida/.test(m?.motivo ?? "") && /engine-kit ensure s-sem-versao --version <v>/.test(m?.motivo ?? ""), m?.motivo);
  const texto = semAuto("doctor", "--fix", "--dry-run", "--engine", n);
  check("o --dry-run em texto diz pularia", /PLANO s-sem-versao: pularia \(/.test(texto.stdout), texto.stdout + texto.stderr);
  const f = semAuto("doctor", "--fix", "--engine", n);
  check("o --fix conta a falha: FALHA, 1 falha(s), exit 1", f.status === 1 && / FALHA s-sem-versao — /.test(f.stdout) && /1 falha\(s\)/.test(f.stdout), f.stdout + f.stderr);
  check("a versão do registry NÃO foi instalada (o package.json segue corrompido)", pkg() === "{corrompido" && instalado(n) === null, pkg());
}

console.log("\n== ILEGÍVEL sem versão instalada, atualização automática ligada ==");
{
  const n = "s-sem-versao-com-auto", f = comAuto("doctor", "--fix", "--engine", n);
  check("o reparo traz a versão do registry (v1.1.0)", f.status === 0 && new RegExp(`OK   ${n} v1\\.1\\.0`).test(f.stdout) && instalado(n) === "1.1.0", f.stdout + f.stderr);
}

rmSync(RUN, { recursive: true, force: true });
console.log(failures ? `\n== ${failures} FALHA(S) ==` : "\n== TUDO VERDE ==");
process.exit(failures ? 1 : 0);
