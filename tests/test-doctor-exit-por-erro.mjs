// test-doctor-exit-por-erro.mjs — `engine-kit doctor --exit-por-erro`: o exit 1 só vale para ERRO, ILEGÍVEL e ADULTERADO.
//
// O que precisa ser verdade:
//   • sem a flag nada muda: motor AUSENTE ou DESATUALIZADO sai com exit 1;
//   • com a flag, AUSENTE, DESATUALIZADO e sobras saem com 0, e ILEGÍVEL e ADULTERADO continuam saindo com 1, num motor só ou misturados a outros;
//   • no `--fix --dry-run` o exit segue o mesmo critério (o plano é mostrado igual; só o exit muda): sobras e motor a instalar dão 0, ADULTERADO dá 1;
//   • no `--fix` de verdade a flag não esconde falha: o que instala sai com 0 e a instalação que falha segue com 1;
//   • combina com `--json` (o stdout segue sendo só o JSON) e é recusada nos verbos que não a têm.
// Hermético: HOME, ENGINE_KIT_HOME e LOCALAPPDATA isolados, registry e downloads de memória (o .tgz é real), CLI de uma cópia do kit com o manifest do teste.
//
//   node tests/test-doctor-exit-por-erro.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-dexe-"));
const KIT_HOME = join(RUN, "kit-home");
const LOCAL = join(RUN, "local");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME, LOCALAPPDATA: LOCAL });
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { hashTree, FILES_MANIFEST } = await import("../kit/provision.mjs");
const { homeOf, registry, instalado, preinstalar } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };

const reg = registry({ "g-ausente": "1.0.0", "g-velho": "1.1.0", "g-adulterado": "1.0.0", "g-ilegivel": "1.0.0", "g-ok": "1.0.0", "g-fix": "1.0.0", "g-falha": "1.0.0" });
delete reg.artefatos["g-falha"];

preinstalar("g-velho", "1.0.0");
preinstalar("g-ok", "1.0.0");
preinstalar("g-adulterado", "1.0.0");
{
  const bin = join(homeOf("g-adulterado"), "bin");
  writeFileSync(join(bin, FILES_MANIFEST), JSON.stringify(hashTree(bin)));
  writeFileSync(join(bin, "g-adulterado.mjs"), "adulterado");
}
preinstalar("g-ilegivel", "1.0.0");
writeFileSync(join(homeOf("g-ilegivel"), "bin", "package.json"), "{ não é json");
mkdirSync(join(homeOf("g-ok"), "stage-1.0.0"), { recursive: true });

const { cli } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: reg.artefatos, kitHome: KIT_HOME, env: { LOCALAPPDATA: LOCAL } });
const doctor = (motor, ...extra) => cli("doctor", "--local", "--engine", motor, ...extra);
const exit = (r) => `exit=${r.status} ${r.stdout.slice(-160)}${r.stderr.slice(0, 200)}`;
const FLAG = "--exit-por-erro";

console.log("== sem a flag nada muda ==");
{
  const ausente = doctor("g-ausente");
  check("motor AUSENTE: exit 1", ausente.status === 1 && /AUSENTE/.test(ausente.stdout), exit(ausente));
  const velho = doctor("g-velho");
  check("motor DESATUALIZADO: exit 1", velho.status === 1 && /DESATUALIZADO/.test(velho.stdout), exit(velho));
  check("motor OK: exit 0", doctor("g-ok").status === 0);
}

console.log("\n== com a flag, só o que está quebrado sai com 1 ==");
{
  const ausente = doctor("g-ausente", FLAG);
  check("AUSENTE só: exit 0 (a linha continua dizendo AUSENTE)", ausente.status === 0 && /AUSENTE/.test(ausente.stdout), exit(ausente));
  const velho = doctor("g-velho", FLAG);
  check("DESATUALIZADO só: exit 0", velho.status === 0 && /DESATUALIZADO/.test(velho.stdout), exit(velho));
  const ok = doctor("g-ok", FLAG);
  check("motor OK com sobra na pasta: exit 0", ok.status === 0, exit(ok));
  const adulterado = doctor("g-adulterado", "--verify", FLAG);
  check("ADULTERADO: exit 1", adulterado.status === 1 && /ADULTERADO/.test(adulterado.stdout), exit(adulterado));
  const ilegivel = doctor("g-ilegivel", FLAG);
  check("ILEGÍVEL: exit 1", ilegivel.status === 1 && /ILEGÍVEL/.test(ilegivel.stdout), exit(ilegivel));
  const todos = cli("doctor", "--local", "--verify", FLAG);
  check("todos juntos, com AUSENTE, DESATUALIZADO e os quebrados: exit 1", todos.status === 1 && /AUSENTE/.test(todos.stdout) && /ADULTERADO/.test(todos.stdout), exit(todos));
  const semQuebrados = cli("doctor", "--local", FLAG);
  check("sem --verify o ADULTERADO não aparece, mas o ILEGÍVEL sim: exit 1", semQuebrados.status === 1 && !/ADULTERADO/.test(semQuebrados.stdout) && /ILEGÍVEL/.test(semQuebrados.stdout), exit(semQuebrados));
}

console.log("\n== --json ==");
{
  const r = doctor("g-ausente", "--json", FLAG);
  const linhas = json(r.stdout);
  check("AUSENTE com --json: stdout é só o JSON das linhas e o exit é 0", r.status === 0 && Array.isArray(linhas) && linhas[0]?.state === "AUSENTE", exit(r));
  const sem = doctor("g-ausente", "--json");
  check("sem a flag o mesmo --json sai com 1", sem.status === 1 && json(sem.stdout)?.[0]?.state === "AUSENTE", exit(sem));
  const q = doctor("g-ilegivel", "--json", FLAG);
  check("ILEGÍVEL com --json: exit 1 e o JSON diz ILEGÍVEL", q.status === 1 && json(q.stdout)?.[0]?.state === "ILEGÍVEL", exit(q));
}

console.log("\n== --fix --dry-run: o plano é o mesmo e o exit segue a flag ==");
{
  const ausente = doctor("g-ausente", "--fix", "--dry-run", FLAG);
  check("AUSENTE: o plano diz instalaria e o exit é 0", ausente.status === 0 && /^PLANO g-ausente: instalaria/m.test(ausente.stdout), exit(ausente));
  const sem = doctor("g-ausente", "--fix", "--dry-run");
  check("sem a flag o mesmo plano sai com 1", sem.status === 1 && /^PLANO g-ausente: instalaria/m.test(sem.stdout), exit(sem));
  const sobras = doctor("g-ok", "--fix", "--dry-run", FLAG);
  check("só sobras a apagar: o plano as lista e o exit é 0", sobras.status === 0 && /PLANO sobras: apagaria .*stage-1\.0\.0/.test(sobras.stdout), exit(sobras));
  const semSobras = doctor("g-ok", "--fix", "--dry-run");
  check("sem a flag as mesmas sobras dão exit 1", semSobras.status === 1, exit(semSobras));
  const adulterado = doctor("g-adulterado", "--fix", "--dry-run", "--verify", FLAG);
  check("ADULTERADO: o plano diz repararia e o exit é 1", adulterado.status === 1 && /^PLANO g-adulterado: repararia/m.test(adulterado.stdout), exit(adulterado));
  const ilegivel = doctor("g-ilegivel", "--fix", "--dry-run", FLAG);
  check("ILEGÍVEL sem versão instalada (kit com a atualização automática desligada): o plano diz pularia e o exit é 1", ilegivel.status === 1 && /^PLANO g-ilegivel: pularia/m.test(ilegivel.stdout), exit(ilegivel));
  const json0 = doctor("g-ausente", "--fix", "--dry-run", "--json", FLAG);
  check("--json: só o plano no stdout e o exit é 0", json0.status === 0 && json(json0.stdout)?.motores?.[0]?.acao === "instalar", exit(json0));
  check("nada foi instalado pelos planos", !existsSync(homeOf("g-ausente")) && instalado("g-velho") === "1.0.0");
}

console.log("\n== --fix de verdade: a flag não esconde falha ==");
{
  const instala = doctor("g-fix", "--fix", FLAG);
  check("instala o que falta e sai com 0", instala.status === 0 && instalado("g-fix") === "1.0.0", exit(instala));
  const falha = doctor("g-falha", "--fix", FLAG);
  check("a instalação que falha sai com 1 mesmo com a flag", falha.status === 1 && /FALHA g-falha/.test(falha.stdout) && instalado("g-falha") === null, exit(falha));
  const falhaSem = doctor("g-falha", "--fix");
  check("sem a flag a mesma falha sai com 1", falhaSem.status === 1, exit(falhaSem));
}

console.log("\n== onde a flag não vale ==");
{
  const lista = cli("list", FLAG);
  check("`list` recusa a flag, exit 1", lista.status === 1 && /--exit-por-erro não vale para `list`/.test(lista.stderr), exit(lista));
  const uso = cli("doctor", "--ajuda-que-nao-existe");
  check("controle: flag desconhecida segue recusada no doctor", uso.status === 1 && /não vale para `doctor`/.test(uso.stderr), exit(uso));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
