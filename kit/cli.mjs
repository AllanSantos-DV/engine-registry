#!/usr/bin/env node
// engine-kit — comando de instalação dos motores (campo `bin` do package.json).
//
//   npx engine-kit ensure <motor>                    # instala/atualiza verificando sha256 + Ed25519
//   npx engine-kit ensure <motor> --version <x.y.z>  # pin de versão
//   npx engine-kit ensure <motor> --registry-url <url>
//   npx engine-kit pin <motor> [--version <x.y.z>]   # congela UM motor; a atualização automática pula só ele
//   npx engine-kit pin <motor> <motor>... | --instalados  # congela vários motores, ou todo motor instalado que o ensure --instalados atualiza
//   npx engine-kit unpin <motor> | --todos [--dry-run [--json]]  # o motor volta a receber atualizações (--todos: todos os pins gravados); --dry-run lista quem soltaria, sem gravar
//   npx engine-kit stop <motor> [--dry-run]           # desliga o motor pelo shutdownPath do registry; --dry-run só diz se desligaria o daemon vivo
//   npx engine-kit fetch <motor|app> [--dest <pasta>] # baixa e confere sha256 + Ed25519 SEM instalar
//   npx engine-kit fetch <motor>... --com-assinaturas # grava também o .sha256 e o .sig conferidos, para ensure --de-arquivo
//   npx engine-kit fetch <motor|app> --dry-run [--json]  # mostra versão, artefato, tamanho e destino, sem baixar o artefato nem criar a pasta
//   npx engine-kit versions <motor|app> [--json]      # as versões que o kit conhece do motor (a do registry, a instalada, a fixada)
//   npx engine-kit list [--json] [--apps]             # motores do pacote, plataformas que atendem e o que está instalado aqui
//   npx engine-kit list --registry [--registry-url <url>] [--apps] [--json]  # o catálogo que o registry publica, marcado contra o manifest embarcado (novo, difere, igual)
//   npx engine-kit doctor [--fix|--verify] [--engine <motor>]  # concilia os motores instalados com o registry
//   npx engine-kit doctor --fix --dry-run [--json]    # o que o --fix faria (instalar, atualizar, reparar, pular, sobras), sem tocar em nada
//   npx engine-kit doctor --exit-por-erro             # o exit 1 só para ERRO, ILEGÍVEL e ADULTERADO (motor ausente ou velho sai com 0)
//   npx engine-kit doctor --report                    # texto colável para suporte, sem token nem chave
//   npx engine-kit history [motor] [--json]           # trocas de versão gravadas nesta máquina
//   npx engine-kit check <manifesto.json>... [--json] # o bloco `engines` de um ou mais plugins contra o instalado
//   npx engine-kit url <motor> [--json]               # endereço do daemon vivo, nunca o token
//   npx engine-kit log <motor> [--json]               # o fim do boot.log do motor (a saída da última subida feita pelo kit), sem o token; só lê
//   npx engine-kit ensure --de <manifesto.json>... [--json]  # instala/atualiza o que o `check` de cada manifesto reprova
//   npx engine-kit rollback <motor> [--json]         # volta à versão anterior à última troca do histórico e fixa nela
//   npx engine-kit trust [motor] [--json]            # o que o trust.json guarda por motor (só chave pública), sem gravar
//   npx engine-kit trust --restaurar [--dry-run [--json]]  # devolve o trust.json a partir do .bak; --dry-run valida a cópia e diz o que restauraria, sem gravar
//   npx engine-kit export [arquivo]                  # os motores instalados aqui (nome, versão, pin) num documento JSON, sem chave nem caminho
//   npx engine-kit import <arquivo|-> [--dry-run] [--de-pasta <espelho>]    # instala a versão registrada de cada motor do documento (sha256 + Ed25519) e refixa o que estava fixado; `-` lê a entrada padrão
//   npx engine-kit export [arquivo] --formato cyclonedx  # inventário CycloneDX 1.6 dos motores instalados e dos arquivos deles
//   npx engine-kit lock [motor...]                    # grava engine-kit.lock.json na pasta atual: versão, sha256 do artefato assinado e dos arquivos instalados
//   npx engine-kit check --lock [arquivo] [--json]    # confere o instalado contra o lock, sem rede; exit 1 nomeia cada diferença
//   npx engine-kit completion <bash|zsh|powershell>  # imprime o script de completion do shell, sem rede e sem gravar nada
//   npx engine-kit mcp                               # servidor MCP (stdio) só de leitura sobre os verbos acima
//
// Por padrão o kit se atualiza (roda de novo como a última versão do npm) e atualiza o motor instalado.
// ENGINE_KIT_NO_AUTO_UPDATE=1 desliga os dois e deixa só o aviso de versão nova (ver update.mjs).
// Exit code: 0 = motor instalado (ou reusado). 1 = recusou/falhou, com o motivo na saída de erro.
import {ensureCommand, ensureDeCommand, pinCommand, unpinCommand, stopCommand, listCommand, listRegistryCommand, rollbackCommand, instaladosAtualizaveis, ensureDeArquivo, fetcherDeArquivo, planoEm, avisoDeVersao} from "./ensure.mjs";
import {planoDeArquivo} from "./de-arquivo.mjs";
import {registerNeuralLink, unregisterNeuralLink} from "./register.mjs";
import {fetchCommand} from "./fetch.mjs";
import {exportCommand, importCommand, lerDocumento} from "./export-import.mjs";
import {lockCommand, checkLockCommand} from "./lock.mjs";
import {historyCommand, checkCommand, urlCommand, updateCommand, reportCommand, trustCommand, trustRestoreCommand, pathCommand, infoCommand, versionsCommand, logCommand} from "./inspect.mjs";
import {completionScript, SHELLS} from "./completion.mjs";
import {selfUpdate, autoUpdateEnabled} from "./update.mjs";
import {DRY_RUN_SEM_FIX, JSON_FIX_SEM_DRY_RUN, quarantineOf, atestadoTexto} from "./diagnose.mjs";
import {pinOf, readTrust} from "./trust.mjs";

const USAGE = "uso: engine-kit ensure <motor> [--version <x.y.z>] [--registry-url <url>]\n" +
  "     engine-kit update <motor> [--check] [--json]   pede ao updater do daemon vivo (motor com runtime.updatePath) que se atualize; --check só compara as versões\n" +
  "     engine-kit ensure <motor> --dry-run [--version <x.y.z>] [--registry-url <url>] [--json] [--falhar-se-desatualizado]   diz o que o ensure faria (instalaria, atualizaria, reusaria, manteria) sem baixar o artefato nem criar a pasta; vale também com vários motores e com --de; --falhar-se-desatualizado (não vale com --de) sai com 1 se algum motor teria plano diferente de reusar\n" +
  "     engine-kit ensure <motor> --faixa <faixa> [--dry-run] [--json]   instala a versão do registry só se ela satisfaz a faixa (a mesma do check: >=, >, <=, <, = ou ^ de x.y.z); fora dela, mantém a instalada que satisfaz e avisa; sem nenhuma das duas, recusa (--version x.y.z escolhe); não combina com --version, --de nem --instalados\n" +
  "     engine-kit ensure <motor> --de-arquivo <artefato.tgz> [--version <x.y.z>] [--registry-url <url>] [--atestado <bundle.json>] [--json]   instala do artefato local (com <artefato>.sha256 e <artefato>.sig ao lado, os três assets da release), sem baixá-lo; sha256, Ed25519 e versão continuam obrigatórios; troca o motor instalado mesmo com a atualização automática desligada; o motor atestado usa o bundle Sigstore de --atestado (default <artefato>.sigstore.json) no lugar do .sig, conferido sem rede\n" +
  "     engine-kit ensure <motor> --de-arquivo <artefato.tgz> --dry-run [--json]   o plano do ensure conferindo o artefato local (sha256, Ed25519, versão) na pasta de conferência do cache do kit, apagada no fim; não troca a instalação, não religa daemon nem grava o trust.json; motor atestado sem bundle Sigstore é recusado\n" +
  "     engine-kit ensure --instalados [--dry-run] [--registry-url <url>] [--json] [--falhar-se-desatualizado]   atualiza, numa chamada, os motores instalados aqui (pin respeitado; self-managed e motor de outra plataforma ficam de fora); sem nomes, sem --version; com --dry-run, --falhar-se-desatualizado sai com 1 se algum teria plano diferente de reusar\n" +
  "     engine-kit ensure <motor> <motor>... [--registry-url <url>] [--json]   vários motores numa chamada; uma falha não esconde os outros (exit 1 se algum falhou; --json devolve { ok, engines })\n" +
  "     engine-kit pin <motor> [--version <x.y.z>] [--registry-url <url>]   fixa a versão instalada (ou instala e fixa x.y.z)\n" +
  "     engine-kit pin <motor> --version <x.y.z> --dry-run [--registry-url <url>] [--json]   diz o que o pin faria (fixaria, instalaria e fixaria, trocaria e fixaria) sem instalar nem gravar o pin; sem --version, o plano é fixar a versão instalada\n" +
  "     engine-kit pin <motor> <motor>... [--dry-run] [--registry-url <url>] [--json]   fixa cada motor instalado, numa chamada; uma falha não esconde os outros (exit 1 se algum falhou; --json devolve { ok, engines })\n" +
  "     engine-kit pin --instalados [--dry-run] [--registry-url <url>] [--json]   fixa todo motor que o ensure --instalados atualiza; sem nomes, sem --version\n" +
  "     engine-kit unpin <motor>                     solta o motor para voltar a atualizar\n" +
  "     engine-kit unpin --todos                     solta todos os pins gravados\n" +
  "     engine-kit unpin <motor> --dry-run [--json]   diz de qual versão soltaria o motor, sem gravar o trust.json; trust.json ilegível é recusado como no unpin\n" +
  "     engine-kit unpin --todos --dry-run [--json]   lista quem soltaria e de qual versão (was), sem gravar; --json devolve { ok, engines }; --todos não combina com nomes de motores\n" +
  "     engine-kit fetch <motor|app> [--version <x.y.z>] [--dest <pasta>] [--registry-url <url>]   baixa e confere (sha256 + Ed25519) sem instalar\n" +
  "     engine-kit fetch <motor|app> --dry-run [--version <x.y.z>] [--dest <pasta>] [--registry-url <url>] [--json]   mostra o que o fetch baixaria (versão, nome do artefato, tamanho se o descritor informar, destino) sem baixar o artefato nem criar a pasta; as mesmas recusas do fetch que se sabem sem baixar o artefato (sem ver ACL de pasta no Windows); não vê o que só existe depois do download ou nos arquivos de assinatura (sha256 e .sig inacessíveis, versão divergente) nem o atestado Sigstore; vale também com --instalados e --de-export; não combina com --com-assinaturas\n" +
  "     engine-kit fetch <motor> [<motor>...] --com-assinaturas [--dest <pasta>] [--registry-url <url>] [--json]   grava ao lado de cada .tgz conferido o <artefato>.sha256 e o <artefato>.sig da release (também conferidos; no motor atestado, o <artefato>.sigstore.json no lugar do .sig), a pasta que o ensure <motor> --de-arquivo aceita; vários motores numa chamada, uma falha não esconde os outros (exit 1 se algum falhou)\n" +
  "     engine-kit fetch --instalados [--com-assinaturas] [--dest <pasta>] [--registry-url <url>] [--json]   espelho em lote: baixa e confere (sha256 + Ed25519) o artefato de cada motor instalado aqui (o conjunto do ensure --instalados: sem self-managed nem motor de outra plataforma), sem instalar nada; a versão é a do registry (ou o pin), mesmo com quarentena, updatePath ou ENGINE_KIT_NO_AUTO_UPDATE; envelope { ok, engines }, uma falha não esconde os outros (exit 1 se algum falhou); sem nomes, sem --version\n" +
  "     engine-kit fetch --de-export <documento> [--com-assinaturas] [--dest <pasta>] [--registry-url <url>] [--json]   o mesmo para cada motor do documento do export, na versão registrada nele; documento inválido é recusado inteiro; sem nomes, sem --version, não combina com --instalados\n" +
  "     (ensure, pin, fetch e stop aceitam --json: um objeto JSON no formato das linhas do doctor --json, também na falha)\n" +
  "     engine-kit stop <motor> [--registry-url <url>]   desliga o motor pelo shutdownPath que o registry declara\n" +
  "     engine-kit stop <motor> --dry-run [--registry-url <url>] [--json]   diz se desligaria o daemon vivo ou se não há nada vivo para desligar, sem chamar o shutdown; as mesmas recusas (kind=cli, sem shutdownPath, motor fora do manifest)\n" +
  "     engine-kit ensure neural-link --register     além de instalar, registra os hooks no config global do usuário\n" +
  "     engine-kit ensure neural-link --unregister   além de instalar, desfaz esse registro (precisa de um neural-link que exponha uninstall)\n" +
  "     engine-kit list --registry [--registry-url <url>] [--apps] [--json]   o catálogo que o registry publica (usa a rede, só lê): cada motor (e, com --apps, cada app) marcado contra o manifest embarcado: NOVO (o kit ainda não traz: atualize o kit para instalar), DIFERE (outra versão que a embarcada) ou igual; registry fora é erro, nunca a lista embarcada; --json devolve { ok, registry, platform, engines, apps? } com `marca` e `embarcada` em cada linha\n" +
  "     engine-kit list [--json] [--apps]            motores do pacote, a plataforma de cada um e a versão instalada (sem rede); --apps acrescenta os apps de manifest.apps, com a plataforma e o pin de cada um; no --json cada motor traz também o pin e, em quarentena, `quarantined` (as versões); o texto marca o motor em quarentena\n" +
  "     engine-kit history [motor] [--json]          trocas de versão gravadas nesta máquina (de → para e a origem: ensure, auto-update, version, rollback, falha)\n" +
  "     engine-kit check <manifesto-do-plugin.json>... [--rede] [--registry-url <url>] [--json]   confere o bloco engines de um ou mais manifestos (faixas >=, >, <=, <, =, ^x.y.z) contra o instalado; exit 1 se algum não satisfaz; com vários, --json devolve { ok, manifests }; --rede diz, para o que falta ou está fora da faixa, se a versão publicada satisfaz\n" +
  "     engine-kit lock [motor...]                   grava engine-kit.lock.json na pasta atual com, por motor instalado (sem nomes, todos), a versão, o sha256 do artefato da release (conferido pelo .sig contra a chave do manifest embarcado; usa a rede) e o sha256 dos arquivos instalados; um motor que não confere recusa o lock inteiro\n" +
  "     engine-kit check --lock [arquivo] [--json]   confere versão e arquivos extraídos pela instalação contra o lock (default engine-kit.lock.json), sem rede; exit 1 nomeia cada diferença; arquivo criado depois não conta e o sha256 do artefato não é reconferido\n" +
  "     engine-kit ensure --de <manifesto-do-plugin.json>... [--registry-url <url>] [--json]   instala ou atualiza cada motor que o check reprova (ausente, fora da faixa) e reconfere; self-managed é pulado; faixa inválida aborta antes de instalar; exit 1 se algum não satisfaz no fim\n" +
  "     engine-kit rollback <motor> [--registry-url <url>] [--json]   volta à versão anterior à última troca do history (sha256 + Ed25519) e fixa nela; recusa primeira instalação e motor self-managed\n" +
  "     engine-kit rollback <motor> --dry-run [--registry-url <url>] [--json]   diz de qual versão para qual voltaria e que fixaria nela, sem trocar a versão nem gravar o pin; as mesmas recusas\n" +
  "     engine-kit trust [motor] [--json]            o que o trust.json guarda por motor (chave pública, origem, maior versão, pin) e se bate com o manifest embarcado; só lê\n" +
  "     engine-kit trust --restaurar                 devolve o trust.json a partir do .bak quando ele está ilegível (a cópia é validada; a troca é atômica)\n" +
  "     engine-kit trust --restaurar --dry-run [--json]   valida a cópia .bak como o --restaurar e diz quais motores restauraria e qual arquivo trocaria, sem gravar; as mesmas recusas\n" +
  "     engine-kit info <motor|app> [--json]         descritor, versão no manifest, versão instalada, estado, pin, plataformas e release de um motor (de um app: o descritor e o pin, sem versão instalada) e, no motor instalado com atestado Sigstore, a identidade dele; só lê, sem rede\n" +
  "     engine-kit versions <motor|app> [--json]     as versões que o kit conhece do motor: a do registry (que expõe só a versão atual), a instalada e a fixada, com a release de cada uma; sem rede\n" +
  "     engine-kit path <motor> [--json]             caminho do executável do motor instalado e o estado do cli.json dele; sem rede, não sobe nada\n" +
  "     engine-kit url <motor> [--json]              endereço do daemon vivo (url, versão e pid) lido do anúncio dele; nunca imprime o token\n" +
  "     engine-kit log <motor> [--json]              o fim do boot.log do motor (a saída da última subida feita pelo kit, em <home>/run/boot.log), sem o token do anúncio nem sequência longa que possa ser segredo; sem o arquivo diz que não há log; só lê, sem rede\n" +
  "     engine-kit export [arquivo]                  grava (ou imprime, sem arquivo) um JSON com, por motor instalado aqui, o nome, a versão instalada e o pin; nunca leva chave, assinatura, caminho, usuário nem máquina\n" +
  "     engine-kit export [arquivo] --formato cyclonedx   o inventário CycloneDX 1.6 dos motores instalados, com os arquivos de cada um e o SHA-256 (do registro da extração ou, sem ele, do disco); sem rede\n" +
  "     engine-kit import <arquivo|-> [--de-pasta <espelho>] [--dry-run] [--permitir-rebaixar] [--registry-url <url>] [--json]   instala a versão registrada de cada motor do documento do export (sha256 + Ed25519 como no ensure) e fixa o que estava fixado; `-` lê o documento da entrada padrão (engine-kit export | engine-kit import -); --dry-run mostra só o plano; documento inválido é recusado inteiro, um motor recusado não impede os outros (exit 1 se algum falhou); --de-pasta restaura sem rede, de uma pasta do fetch --de-export <documento> --com-assinaturas (sha256 e Ed25519 conferidos, descritor do manifest embarcado; motor atestado precisa do <artefato>.sigstore.json na pasta; com --dry-run o plano confere os arquivos)\n" +
  "     engine-kit completion <bash|zsh|powershell>  imprime o script de completion do shell (verbos, flags e motores), sem rede e sem gravar nada; ex.: eval \"$(engine-kit completion bash)\"\n" +
  "     engine-kit mcp                               servidor MCP (stdio) que não instala nem fixa nada: engine_list, engine_history, engine_check, engine_path, engine_url, engine_trust, engine_doctor, engine_info, engine_versions, engine_export, engine_report e, com rede, engine_plan, engine_import_plan, engine_fetch_plan (o plano do fetch --dry-run) e engine_check com rede:true (atualizam só o cache do descritor) e engine_verify_release (baixa o artefato para a pasta de conferência; progresso em engine_verify_release_job); não atualiza o kit\n" +
  "     engine-kit doctor [--fix|--json|--verify] [--engine <motor>] [--local] [--registry-url <url>]   diagnostica os motores instalados (--fix instala o que falta e atualiza o que está velho)\n" +
  "     engine-kit doctor --fix --dry-run [--json] [--engine <motor>] [--local] [--verify] [--registry-url <url>]   mostra o que o --fix faria sem tocar em nada: por motor instalar, atualizar, reparar ou pular (com o motivo) e as sobras que apagaria; não baixa, não derruba nem religa daemon e não apaga; exit 0 sem ação, 1 com ação ou erro; --json devolve { sobras, motores }; --dry-run sem --fix é recusado\n" +
  "     engine-kit doctor [--fix [--dry-run]] [--json] [--verify] --exit-por-erro   o exit 1 só vale para os estados ERRO, ILEGÍVEL e ADULTERADO; motor AUSENTE, desatualizado e sobras saem com 0 (no --fix --dry-run também); o --fix que falha continua saindo com 1; sem a flag o exit é o de sempre\n" +
  "     engine-kit doctor --proveniencia             confere o atestado npm deste kit: o tarball publicado desta versão saiu do workflow publish.yml do engine-registry (não confere os arquivos instalados)\n" +
  "     engine-kit doctor --report [--engine <motor>] [--local] [--verify]   texto colável para suporte (kit, Node, plataforma, motores, sobras, hooks); sem token nem chave\n" +
  "     (ensure, pin, fetch, check e rollback aceitam --retry <0-5>, ou ENGINE_KIT_RETRY=<0-5>: repete a conexão que caiu, o 5xx e o 429 com espera crescente; desligado por padrão, e o 404 nunca é repetido)\n" +
  "ENGINE_KIT_UPDATE_DELAY_HORAS=<h> (default 0): ensure e doctor só atualizam o motor h horas depois da release (ensure --de e --faixa inclusive; --version não espera); sem a data dela, fica a instalada.\n" +
  "ENGINE_KIT_NO_AUTO_UPDATE=1 desliga a atualização automática do kit e dos motores (fica só o aviso).";

const args = process.argv.slice(2);
const flag = (n) => {const i = args.indexOf(n); return i === -1 ? undefined : args[i + 1];};
const VERBS = ["ensure", "pin", "unpin", "fetch", "stop", "doctor", "list", "history", "check", "url", "rollback", "trust", "path", "update", "info", "export", "import", "completion", "mcp", "versions", "log", "lock"];
const NOME_OPCIONAL = ["doctor", "list", "history", "trust", "export", "mcp", "lock"];
const [cmd, name] = args;
const nomeOpcional = name?.startsWith("-") ? undefined : name;
const COM_VALOR = ["--formato", "--version", "--registry-url", "--dest", "--engine", "--de", "--de-arquivo", "--de-export", "--de-pasta", "--retry", "--atestado", "--faixa"];
const deManifesto = cmd === "ensure" && name === "--de";
const instalados = (cmd === "ensure" || cmd === "pin" || cmd === "fetch") && name === "--instalados";
const deExport = cmd === "fetch" && name === "--de-export";
const todos = cmd === "unpin" && name === "--todos";
const checkLock = cmd === "check" && args.includes("--lock");
const FLAGS = {
  ensure: ["--version", "--registry-url", "--register", "--unregister", "--json", "--de", "--dry-run", "--instalados", "--de-arquivo", "--retry", "--falhar-se-desatualizado", "--atestado", "--faixa"],
  pin: ["--version", "--registry-url", "--json", "--retry", "--dry-run", "--instalados"],
  unpin: ["--todos", "--dry-run", "--json"],
  fetch: ["--version", "--registry-url", "--dest", "--json", "--retry", "--com-assinaturas", "--instalados", "--de-export", "--dry-run"],
  stop: ["--registry-url", "--json", "--dry-run"],
  doctor: ["--fix", "--json", "--verify", "--report", "--engine", "--local", "--registry-url", "--dry-run", "--exit-por-erro", "--proveniencia"],
  list: ["--json", "--apps", "--registry", "--registry-url"],
  history: ["--json"],
  check: ["--json", "--rede", "--registry-url", "--retry", "--lock"],
  lock: [],
  url: ["--json"],
  log: ["--json"],
  rollback: ["--registry-url", "--json", "--retry", "--dry-run"],
  trust: ["--json", "--restaurar", "--dry-run"],
  path: ["--json"],
  info: ["--json"],
  versions: ["--json"],
  export: ["--formato"],
  import: ["--json", "--dry-run", "--registry-url", "--retry", "--permitir-rebaixar", "--de-pasta"],
  update: ["--json", "--check"],
  completion: [],
  mcp: [],
};
/** Primeira flag que o verbo não aceita, ou argumento solto além do nome do motor. */
const sobra = () => {
  const aceitas = FLAGS[cmd] ?? [];
  for (let i = deManifesto || instalados || deExport || (NOME_OPCIONAL.includes(cmd) && !(["history", "trust", "export"].includes(cmd) && nomeOpcional)) ? 1 : 2; i < args.length; i++) {
    if (!args[i].startsWith("-")) {if (cmd === "check" || cmd === "lock" || cmd === "ensure" || cmd === "pin" || deManifesto || (cmd === "fetch" && (args.includes("--com-assinaturas") || instalados || deExport))) continue; return `argumento inesperado: ${args[i]}`;}
    if (!aceitas.includes(args[i]) && /^--(un)?register$/.test(args[i])) return "--register e --unregister só valem para `engine-kit ensure neural-link`";
    if (!aceitas.includes(args[i])) return `${args[i]} não vale para \`${cmd}\``;
    if (COM_VALOR.includes(args[i])) i++;
  }
  if (checkLock && (posicionais().length > 1 || ["--rede", "--registry-url", "--retry"].some((f) => args.includes(f)))) return "--lock confere um lock só, sem rede: engine-kit check --lock [arquivo] [--json]";
  if (cmd === "list" && args.includes("--registry-url") && !args.includes("--registry")) return "--registry-url só vale com --registry: engine-kit list --registry [--registry-url <url>]";
  if (args.includes("--proveniencia") && args.length > 2) return "--proveniencia vai sozinho: engine-kit doctor --proveniencia";
  if (args.includes("--report") && (args.includes("--json") || args.includes("--fix"))) return "--report não combina com --json nem com --fix: o relatório é texto e só lê";
  if (args.includes("--json") && args.includes("--fix") && !dryRun) return JSON_FIX_SEM_DRY_RUN;
  if (cmd === "doctor" && dryRun && !args.includes("--fix")) return DRY_RUN_SEM_FIX;
  if (cmd === "trust" && dryRun && !args.includes("--restaurar")) return "--dry-run no trust só vale com --restaurar: engine-kit trust --restaurar --dry-run";
  if (cmd === "trust" && asJson && args.includes("--restaurar") && !dryRun) return "--restaurar imprime texto: --json só vale com --dry-run (engine-kit trust --restaurar --dry-run --json)";
  if (cmd === "fetch" && dryRun && args.includes("--com-assinaturas")) return "--dry-run não combina com --com-assinaturas: o plano não grava sidecar nenhum";
  if (cmd === "unpin" && asJson && !dryRun) return "--json não vale para `unpin` sem --dry-run: engine-kit unpin <motor>|--todos --dry-run --json";
  return args.includes("--json") && ["--register", "--unregister"].some((f) => args.includes(f)) ? "--json não combina com --register/--unregister: o registro dos hooks imprime texto" : null;
};
/** Argumentos soltos depois do verbo, sem as flags nem os valores delas: os manifestos extras de `check` e `ensure --de`. */
const posicionais = () => {const o = []; for (let i = 1; i < args.length; i++) if (!args[i].startsWith("-")) o.push(args[i]); else if (COM_VALOR.includes(args[i])) i++; return o;};
const comAssinaturas = cmd === "fetch" && args.includes("--com-assinaturas");
const motores = ((cmd === "ensure" && !deManifesto) || cmd === "pin") && !instalados || comAssinaturas ? [...new Set(posicionais())] : [];
const lista = instalados ? instaladosAtualizaveis() : null;
/** Os motores com pin gravado no trust.json, ou o motivo de não conseguir lê-lo. */
const fixados = () => {try {return {ok: true, names: Object.entries(readTrust()).filter(([, e]) => e?.pin).map(([m]) => m)};} catch (e) {return {ok: false, reason: e.message};}};
const USO_ESPELHO = "engine-kit fetch --instalados | --de-export <documento> [--com-assinaturas] [--dest <pasta>] [--registry-url <url>] [--json]";
/** Recusa das formas em lote do `fetch`: as duas juntas, nomes de motor ou --version. */
const recusaEspelho = () => !["--instalados", "--de-export"].some((f) => args.includes(f)) ? null
  : args.includes("--instalados") && args.includes("--de-export") ? `--instalados e --de-export não combinam: ${USO_ESPELHO}`
  : !(instalados || deExport) || posicionais().length || args.includes("--version") ? `--instalados e --de-export não combinam com nomes de motores nem com --version, e vêm logo depois de fetch: ${USO_ESPELHO}` : null;
const asJson = args.includes("--json");
const dryRun = args.includes("--dry-run");
const falharSeDesatualizado = args.includes("--falhar-se-desatualizado");
const log = (m) => {if (!asJson) console.log(m);};

/** Retorno de um verbo no formato das linhas do `doctor --json` (name, state, detail, warns, pin); o resto é do verbo. */
const jsonOf = (verb, name, r) => {
  if (!r.ok) return {name, ok: false, state: "ERRO", detail: r.reason, warns: [], pin: null, ...(r.restarted ? {version: r.version, restarted: r.restarted} : {})};
  const warns = [
    ...(r.staleCache ? ["registry inacessível: descritor do cache vencido"] : []),
    ...(r.warns ?? []),
    ...(r.available ? [avisoDeVersao(r)] : []),
    ...(r.pointer && !["OK", "AUSENTE"].includes(r.pointer.state) ? [`ponteiro cli.json ${r.pointer.state}: ${r.pointer.detail}`] : []),
  ];
  const base = {name, ok: true, warns, pin: r.pinned ?? null};
  if (r.dryRun) return {...base, state: "PLANO", plan: r.plan, detail: planoEm(r), version: r.version, ...(r.files ? {files: r.files} : {}), ...(r.installed ? {installed: r.installed} : {}), ...(r.available ? {available: r.available} : {}), ...(r.quarantined ? {quarantined: r.quarantined} : {}), ...(r.was !== undefined ? {was: r.was} : {}), ...(r.conferido ? {conferido: true} : {})};
  if (verb === "stop") return {...base, state: r.stopped ? "PARADO" : "SEM PROCESSO", detail: r.stopped ? "desligado" : "nada vivo para desligar", stopped: r.stopped};
  if (verb === "fetch") return {...base, state: "BAIXADO", detail: `v${r.version} conferido, não instalado`, version: r.version, files: r.files};
  if (verb === "update") return {...base, state: r.state, detail: r.detail, ...(r.current ? {current: r.current} : {}), ...(r.available ? {available: r.available} : {})};
  if (verb === "pin") return {...base, state: "FIXADO", detail: `v${r.pinned} fixado`, version: r.version};
  const state = r.reused ? "OK" : r.previous ? "ATUALIZADO" : "INSTALADO";
  return {...base, state, detail: r.previous ? `v${r.previous} → v${r.version}` : `v${r.version}${r.reused ? " reusado" : ""}`, version: r.version, signed: r.signed ?? null, ...(r.attested ? {attested: true, integradoEm: r.integradoEm} : {}), entryPath: r.entryPath, kind: r.kind, ...(r.previous ? {previous: r.previous} : {}), ...(r.pointer ? {pointer: r.pointer} : {}), ...(r.restarted ? {restarted: r.restarted} : {}), ...(r.quarantined ? {quarantined: r.quarantined} : {})};
};
const done = (verb, r, text) => {
  if (asJson) {console.log(JSON.stringify(jsonOf(verb, name, r), null, 2)); if (!r.ok) process.exitCode = 1; return;}
  if (!r.ok) {console.error(`FALHOU ${name}: ${r.reason}`); process.exitCode = 1; return;}
  text();
};
const avisoCache = (r, nome = name) => {if (r.staleCache) console.log(`aviso: registry inacessível; ${nome} usou o descritor em cache vencido`);};
const avisosDoPlano = (r) => {for (const w of r.warns ?? []) console.log(`aviso: ${w}`);};
const semValor = ["--formato", "--dest", "--registry-url", "--engine", "--de", "--de-arquivo", "--de-export", "--de-pasta", "--atestado", "--faixa"].find((f) => args.includes(f) && (flag(f) ?? "-").startsWith("-"));

if (cmd === "--help" || cmd === "-h") console.log(USAGE); else if (VERBS.includes(cmd) && args.includes("--todos") && !(todos && args.slice(2).every((a) => ["--dry-run", "--json"].includes(a)))) {
  console.error(cmd === "unpin" ? "--todos não combina com nomes de motores nem com outras opções além de --dry-run e --json: engine-kit unpin --todos [--dry-run [--json]]" : "--todos só vale para `engine-kit unpin --todos` (com --dry-run, só o plano)");
  process.exitCode = 1;
} else if (!VERBS.includes(cmd) || (!NOME_OPCIONAL.includes(cmd) && !deManifesto && !instalados && !deExport && !todos && !checkLock && (!name || (name.startsWith("-") && !(cmd === "import" && name === "-"))))) {
  console.error(cmd && !VERBS.includes(cmd) ? `comando desconhecido: ${cmd}\n${USAGE}` : USAGE);
  process.exitCode = 1;
} else if (semValor) {
  console.error(`${semValor} precisa de um valor`);
  process.exitCode = 1;
} else if (sobra()) {
  console.error(sobra());
  process.exitCode = 1;
} else if (cmd === "fetch" && recusaEspelho()) {
  console.error(recusaEspelho());
  process.exitCode = 1;
} else if (cmd === "pin" && args.includes("--instalados") && !instalados) {
  console.error("--instalados não combina com nomes de motores: engine-kit pin --instalados [--dry-run] [--registry-url <url>] [--json]");
  process.exitCode = 1;
} else if (instalados && (posicionais().length || ["--version", "--register", "--unregister", "--de"].some((f) => args.includes(f)))) {
  console.error(`--instalados não combina com nomes de motores, --version, --register, --unregister nem --de: engine-kit ${cmd} --instalados [--dry-run] [--registry-url <url>] [--json]`);
  process.exitCode = 1;
} else if (falharSeDesatualizado && (!dryRun || deManifesto)) {
  console.error("--falhar-se-desatualizado só vale com --dry-run e não combina com --de: engine-kit ensure <motor>... --dry-run --falhar-se-desatualizado   ou   engine-kit ensure --instalados --dry-run --falhar-se-desatualizado");
  process.exitCode = 1;
} else if (args.includes("--de-arquivo") && (motores.length !== 1 || deManifesto || instalados || ["--register", "--unregister"].some((f) => args.includes(f)))) {
  console.error("--de-arquivo vale para um motor só e não combina com --instalados, --de, --register nem --unregister: engine-kit ensure <motor> --de-arquivo <artefato.tgz> [--version <x.y.z>] [--registry-url <url>] [--json]");
  process.exitCode = 1;
} else if (args.includes("--atestado") && !args.includes("--de-arquivo")) {
  console.error("--atestado só vale com --de-arquivo: engine-kit ensure <motor> --de-arquivo <artefato.tgz> [--atestado <bundle.json>]");
  process.exitCode = 1;
} else if (args.includes("--faixa") && (motores.length !== 1 || deManifesto || instalados || args.includes("--version"))) {
  console.error("--faixa vale para um motor só e não combina com --version, --de nem --instalados: engine-kit ensure <motor> --faixa <faixa> [--dry-run] [--json]");
  process.exitCode = 1;
} else if (lista && !lista.ok) {
  console.error(`FALHOU ${cmd} --instalados: ${lista.reason}`);
  process.exitCode = 1;
} else if (comAssinaturas && motores.length > 1 && args.includes("--version")) {
  console.error("--version vale para um motor só, não para vários motores: engine-kit fetch <motor> [<motor>...] --com-assinaturas [--dest <pasta>] [--registry-url <url>] [--json]");
  process.exitCode = 1;
} else if (motores.length > 1 && ["--version", "--register", "--unregister"].some((f) => args.includes(f))) {
  console.error(`--version, --register e --unregister valem para um motor só, não para vários motores: engine-kit ${cmd} <motor> <motor>... [--registry-url <url>] [--json]`);
  process.exitCode = 1;
} else if (["--register", "--unregister"].some((f) => args.includes(f)) && !(cmd === "ensure" && name === "neural-link")) {
  console.error("--register e --unregister só valem para `engine-kit ensure neural-link`");
  process.exitCode = 1;
} else if (dryRun && ["--register", "--unregister"].some((f) => args.includes(f))) {
  console.error("--dry-run não combina com --register nem --unregister: o plano não grava nada");
  process.exitCode = 1;
} else if (args.includes("--register") && args.includes("--unregister")) {
  console.error("--register e --unregister não combinam");
  process.exitCode = 1;
} else if (args.includes("--de") && (!deManifesto || ["--version", "--register", "--unregister"].some((f) => args.includes(f)))) {
  console.error("--de substitui o nome do motor e não combina com --version, --register nem --unregister: engine-kit ensure --de <manifesto-do-plugin.json> [--registry-url <url>] [--json]");
  process.exitCode = 1;
} else if (args.includes("--retry") && !/^[0-5]$/.test(flag("--retry") ?? "")) {
  console.error(`--retry precisa de um número de 0 a 5 (recebi: ${flag("--retry") ?? "nada"})`);
  process.exitCode = 1;
} else if (args.includes("--version") && !/^\d+\.\d+\.\d+$/.test(flag("--version") ?? "")) {
  console.error(`--version precisa de x.y.z (recebi: ${flag("--version") ?? "nada"})`);
  process.exitCode = 1;
} else if (cmd === "completion" && !SHELLS.includes(name)) {
  console.error(`shell desconhecido: ${name} (${SHELLS.join(", ")})\n${USAGE}`);
  process.exitCode = 1;
} else if (cmd === "completion") {
  const l = listCommand();
  try {if (!l.ok) throw new Error(l.reason); console.log(completionScript(name, {verbs: VERBS, flags: FLAGS, engines: l.engines.map((e) => e.name)}));}
  catch (e) {console.error(`FALHOU completion: ${e.message}`); process.exitCode = 1;}
} else if (cmd === "mcp") await (await import("./mcp.mjs")).serve(); else if (args.includes("--proveniencia")) {
  // Antes do selfUpdate: o relançamento rodaria outra versão no lugar da que se quer conferir.
  const r = await (await import("./proveniencia.mjs")).provenienciaCommand();
  if (r.ok) console.log(`OK proveniência: ${r.text}`); else {console.error(`FALHOU doctor --proveniencia: ${r.reason}`); process.exitCode = 1;}
} else if (checkLock) {
  // Antes do selfUpdate: é a conferência sem rede, e o relançamento julgaria o lock com outra versão do kit.
  const r = checkLockCommand(posicionais()[0]);
  if (asJson) console.log(JSON.stringify(r, null, 2));
  else if (!r.engines) console.error(`FALHOU check --lock: ${r.reason}`);
  else for (const e of r.engines) console.log(`${e.differences.length ? "  !!  " : "  OK  "} ${e.name}  v${e.version}${e.differences.length ? `: ${e.differences.join("; ")}` : ""}`);
  if (!r.ok) process.exitCode = 1;
} else {
  if (args.includes("--retry")) process.env.ENGINE_KIT_RETRY = flag("--retry");
  // Sem process.exit() depois de rede: no Windows o Node aborta com sockets ainda fechando (ver doctor.mjs).
  const u = await selfUpdate(args);
  if (u.action === "relaunched") process.exitCode = u.status; else if (cmd === "doctor" && args.includes("--report")) {
    const r = await reportCommand({only: flag("--engine"), local: args.includes("--local"), verify: args.includes("--verify"), registryUrl: flag("--registry-url")});
    if (r.ok) console.log(r.text); else {console.error(`FALHOU doctor --report: ${r.reason}`); process.exitCode = 1;}
  } else if (cmd === "doctor") await import("./doctor.mjs"); else if (cmd === "list" && args.includes("--registry")) {
    const r = await listRegistryCommand({registryUrl: flag("--registry-url"), apps: args.includes("--apps")});
    if (asJson) console.log(JSON.stringify(r, null, 2));
    else if (!r.ok) console.error(`FALHOU list --registry: ${r.reason}`);
    else {
      const texto = (e) => e.recusado ? `RECUSADO: ${e.recusado}` : e.marca === "novo" ? "NOVO: o manifest embarcado não traz; atualize o kit (npx engine-kit@latest) para instalar" : e.marca === "difere" ? `DIFERE: o manifest embarcado traz v${e.embarcada}` : "igual ao manifest embarcado";
      const mostra = (itens) => {const w = Math.max(0, ...itens.map((e) => e.name.length)); for (const e of itens) console.log(`${e.supported ? "  ok  " : " fora "} ${e.name.padEnd(w)}  v${e.version.padEnd(8)} ${e.platforms.join(",")}${e.supported ? "" : ` (esta máquina: ${r.platform})`}  ${texto(e)}${e.status ? ` (${e.status})` : ""}`);};
      console.log(`registry ${r.registry}:`);
      mostra(r.engines);
      if (r.apps) {console.log("apps:"); mostra(r.apps);}
    }
    if (!r.ok) process.exitCode = 1;
  } else if (cmd === "list") {
    const r = listCommand({apps: args.includes("--apps")});
    const quarentenaDe = (e, pin) => (pin ? undefined : quarantineOf(e.name, e.version, e.installed));
    // O texto segue listando com o trust.json ilegível; a marca de quarentena só perde a checagem do pin.
    const pinOuNada = (n) => {try {return pinOf(n);} catch {return undefined;}};
    if (!r.ok) {console.error(`FALHOU list: ${r.reason}`); process.exitCode = 1;}
    else if (asJson) {
      try {console.log(JSON.stringify({...r, engines: r.engines.map((e) => {const pin = pinOf(e.name) ?? null, q = quarentenaDe(e, pin); return {...e, pin, ...(q ? {quarantined: [q.version]} : {})};})}, null, 2));}
      catch (e) {console.error(`FALHOU list: ${e.message}`); process.exitCode = 1;}
    } else {
      const w = Math.max(...r.engines.map((e) => e.name.length));
      for (const e of r.engines) {
        const q = quarentenaDe(e, pinOuNada(e.name));
        console.log(`${e.supported ? "  ok  " : " fora "} ${e.name.padEnd(w)}  v${e.version.padEnd(8)} ${e.platforms.join(",")}${e.supported ? "" : ` (esta máquina: ${r.platform})`}  ${e.selfManaged ? "instala pelo próprio updater" : e.installed ? `instalado v${e.installed}` : "não instalado"}${q ? `  (v${q.version} em quarentena)` : ""}`);
      }
      if (r.apps) {
        const wa = Math.max(0, ...r.apps.map((a) => a.name.length));
        console.log("apps:");
        for (const a of r.apps) console.log(`${a.supported ? "  ok  " : " fora "} ${a.name.padEnd(wa)}  v${a.version.padEnd(8)} ${a.platforms.join(",")}${a.supported ? "" : ` (esta máquina: ${r.platform})`}  app: engine-kit fetch ${a.name}${a.pin ? `; fixado v${a.pin}` : ""}`);
      }
    }
  } else if (cmd === "update") {
    const r = await updateCommand(name, {check: args.includes("--check")});
    done("update", r, () => console.log(r.state === "applying" ? `OK ${name}: ${r.detail}` : `OK ${name} ${r.detail}`));
  } else if (cmd === "url") {
    const r = await urlCommand(name);
    if (asJson) console.log(JSON.stringify(r, null, 2));
    else if (!r.ok) console.error(`FALHOU url ${name}: ${r.reason}`);
    else console.log(`url: ${r.url}\nversão: ${r.version ?? "?"}\npid: ${r.pid ?? "?"}`);
    if (!r.ok) process.exitCode = 1;
  } else if (cmd === "lock") {
    const r = await lockCommand(posicionais());
    if (!r.ok) {console.error(`FALHOU lock: ${r.reason}`); process.exitCode = 1;}
    else {for (const e of r.engines) console.log(`  ${e.name}  v${e.version}`); console.log(`OK ${r.engines.length} motor(es) travado(s) em ${r.file}`);}
  } else if (cmd === "check" || deManifesto) {
    const files = deManifesto ? [flag("--de"), ...posicionais()] : posicionais();
    const rs = [];
    for (const f of files) rs.push(deManifesto ? await ensureDeCommand(f, {registryUrl: flag("--registry-url"), autoUpdate: autoUpdateEnabled(), dryRun, log}) : await checkCommand(f, {rede: args.includes("--rede"), registryUrl: flag("--registry-url")}));
    if (asJson) console.log(JSON.stringify(files.length > 1 ? {ok: rs.every((r) => r.ok), manifests: rs} : rs[0], null, 2));
    else {
      for (const [i, r] of rs.entries()) {
        if (files.length > 1) console.log(`${i ? "\n" : ""}-- ${files[i]} --`);
        if (!r.engines) {console.error(`FALHOU ${cmd}: ${r.reason}`); continue;}
        const w = Math.max(0, ...r.engines.map((e) => e.name.length));
        for (const e of r.engines) {console.log(`${e.satisfied ? "  OK  " : "  !!  "} ${e.name.padEnd(w)}  ${String(e.range).padEnd(10)} ${e.acao ? `[${e.acao}] ` : ""}${e.state === "OK" ? e.detail : `${e.state}: ${e.detail}`}${e.available ? ` (${avisoDeVersao(e)})` : ""}`); for (const w of r.dryRun ? e.warns ?? [] : []) console.log(`aviso: ${e.name}: ${w}`);}
        if (r.reason) console.error(r.reason);
        console.log(r.dryRun ? "\n== plano: nada foi instalado ==" : r.engines.length ? (r.ok ? `\n== os ${r.engines.length} motor(es) satisfazem o manifesto ==` : `\n== ${r.engines.filter((e) => !e.satisfied).length} motor(es) não satisfazem o manifesto ==`) : "nenhum motor declarado no bloco engines");
      }
    }
    if (rs.some((r) => !r.ok)) process.exitCode = 1;
  } else if (cmd === "info") {
    const r = await infoCommand(name);
    if (asJson) console.log(JSON.stringify(r, null, 2));
    else if (!r.ok) console.error(`FALHOU info ${name}: ${r.reason}`);
    else {
      console.log(`${r.name}  (${r.kind})  ${r.summary}`);
      console.log(`versão no manifest: v${r.version}   instalado: ${r.app ? "fora do alcance do kit" : r.installed ? `v${r.installed}` : "não instalado"}   estado: ${r.state} (${r.detail})`);
      console.log(`pin: ${r.pin ?? "-"}   plataformas: ${r.platforms.join(",") || "todas"}${r.supported ? "" : " (esta máquina não é atendida)"}`);
      console.log(`release: ${r.release ?? "-"}`);
      if (r.attestation) console.log(`atestado: ${atestadoTexto(r.attestation)}`);
      if (r.quarantined) console.log(`quarentena: v${r.quarantined.version}`);
      for (const w of r.warns) console.log(`aviso: ${w}`);
    }
    if (!r.ok) process.exitCode = 1;
  } else if (cmd === "versions") {
    const r = await versionsCommand(name);
    if (asJson) console.log(JSON.stringify(r, null, 2));
    else if (!r.ok) console.error(`FALHOU versions ${name}: ${r.reason}`);
    else {
      console.log(`${r.name}  (${r.kind})`);
      for (const v of r.versions) console.log(`  v${v.version.padEnd(10)} ${[v.registry && "registry", v.installed && "instalada", v.pinned && "fixada"].filter(Boolean).join(", ").padEnd(26)} ${v.release ?? "-"}`);
      console.log(`nota: ${r.nota}`);
    }
    if (!r.ok) process.exitCode = 1;
  } else if (cmd === "log") {
    const r = await logCommand(name);
    if (asJson) console.log(JSON.stringify(r, null, 2));
    else if (!r.ok) console.error(`FALHOU log ${name}: ${r.reason}`);
    else if (!r.exists) console.log(`SEM LOG ${name}: não há ${r.file}; o kit ainda não subiu este motor por aqui (o arquivo nasce na primeira subida feita pelo kit)`);
    else {console.log(r.lines.length ? r.file : `${r.file} (vazio)`); for (const l of r.lines) console.log(l);}
    if (!r.ok) process.exitCode = 1;
  } else if (cmd === "path") {
    const r = await pathCommand(name);
    if (asJson) console.log(JSON.stringify(r, null, 2));
    else if (!r.ok) console.error(`FALHOU path ${name}: ${r.reason}`);
    else {console.log(r.path); if (!["OK", "AUSENTE"].includes(r.pointer.state)) console.error(`aviso: ponteiro cli.json ${r.pointer.state}: ${r.pointer.detail}`);}
    if (!r.ok) process.exitCode = 1;
  } else if (cmd === "trust" && args.includes("--restaurar")) {
    const r = nomeOpcional ? {ok: false, reason: "--restaurar não combina com um motor"} : trustRestoreCommand({dryRun});
    if (asJson) console.log(JSON.stringify(r, null, 2));
    else if (r.ok && r.dryRun) console.log(`PLANO trust: restauraria ${r.file} a partir de ${r.backup} (motores: ${r.restored.join(", ") || "nenhum"})`);
    else if (r.ok) console.log(`trust.json restaurado de ${r.file}.bak (motores: ${r.restored.join(", ") || "nenhum"}); confira com engine-kit trust`);
    else console.error(`FALHOU trust --restaurar: ${r.reason}`);
    if (!r.ok) process.exitCode = 1;
  } else if (cmd === "trust") {
    const r = trustCommand(nomeOpcional);
    if (asJson) console.log(JSON.stringify(r, null, 2));
    else {
      console.log(`${r.file}  (cópia .bak: ${r.backup.exists ? (r.backup.readable ? "legível" : "ILEGÍVEL") : "ausente"})`);
      if (!r.ok) console.error(`FALHOU trust: ${r.reason}`);
      for (const e of r.engines) console.log(`  ${e.state.padEnd(15)} ${e.name}  chave ${e.publicKey ?? "(nenhuma)"}${e.source ? ` (${e.source}, ${e.firstSeen})` : ""}  maior versão ${e.maxVersion ?? "-"}  pin ${e.pin ?? "-"}${e.state === "CHAVE-DIFERENTE" ? `  embarcada ${e.embeddedKey}` : ""}`);
    }
    if (!r.ok) process.exitCode = 1;
  } else if (cmd === "rollback") {
    const r = await rollbackCommand(name, {registryUrl: flag("--registry-url"), dryRun, log});
    done("rollback", r, () => {if (r.dryRun) {console.log(`PLANO ${name}: ${planoEm(r)}`); return avisoCache(r);} console.log(`motor revertido: ${name} v${r.previous} → v${r.version}; fixado em v${r.pinned} (engine-kit unpin ${name} volta a atualizar)`); avisoCache(r);});
  } else if (cmd === "export") {
    const r = exportCommand(nomeOpcional, {formato: flag("--formato")});
    if (!r.ok) {console.error(`FALHOU export: ${r.reason}`); process.exitCode = 1;}
    else {
      console.log(r.file ? `OK ${(r.doc.engines ?? r.doc.components).length} motor(es) exportado(s) para ${r.file}` : JSON.stringify(r.doc, null, 2));
      if (r.pinOmitido) console.error(`aviso: pin omitido de ${r.pinOmitido.join(", ")}: o pin gravado é diferente da versão instalada`);
    }
  } else if (cmd === "import" && name === "-" && process.stdin.isTTY) {
    console.error("import - lê o documento do stdin: use um pipe, ex.: engine-kit export | engine-kit import -");
    process.exitCode = 1;
  } else if (cmd === "import") {
    const r = await importCommand(name, {registryUrl: flag("--registry-url"), dryRun, permitirRebaixar: args.includes("--permitir-rebaixar"), dePasta: flag("--de-pasta"), log});
    if (!r.engines) if (asJson) console.log(JSON.stringify(jsonOf("import", name, r), null, 2)); else console.error(`FALHOU import: ${r.reason}`);
    else if (asJson) console.log(JSON.stringify({ok: r.ok, ...(r.dryRun ? {dryRun: true} : {}), engines: r.engines.map(([m, e]) => jsonOf("ensure", m, e))}, null, 2));
    else {
      if (!r.engines.length) console.log("nenhum motor no documento");
      for (const [m, e] of r.engines) {
        if (!e.ok) console.error(`FALHOU ${m}: ${e.reason}`);
        else console.log(e.dryRun ? `PLANO ${m}: ${planoEm(e)}` : `OK ${m} v${e.version} (${e.reused ? "já instalado, reusado" : e.previous ? `atualizado de v${e.previous}` : "instalado"})${e.pinned ? `; fixado em v${e.pinned}` : ""}`);
      }
    }
    if (!r.ok) process.exitCode = 1;
  } else if (cmd === "history") {
    const r = historyCommand(nomeOpcional);
    if (!r.ok) {console.error(`FALHOU history: ${r.reason}`); process.exitCode = 1;}
    else if (asJson) console.log(JSON.stringify(r.entries, null, 2));
    else if (!r.entries.length) console.log(`nenhuma troca registrada${nomeOpcional ? ` para ${nomeOpcional}` : ""}`);
    else for (const e of r.entries) console.log(`${e.ts}  ${e.engine}  ${e.from ?? "(nenhuma)"} → ${e.to}  (${e.via})`);
  } else if (cmd === "unpin") {
    const l = todos ? fixados() : {ok: true, names: [name]};
    const rs = [];
    if (!l.ok && asJson) console.log(JSON.stringify(jsonOf("unpin", "--todos", l), null, 2));
    else if (!l.ok) console.error(`FALHOU unpin --todos: ${l.reason}`);
    if (!l.ok) process.exitCode = 1;
    if (l.ok && todos && !l.names.length && !asJson) console.log("nenhum motor fixado");
    for (const m of l.ok ? l.names : []) {
      const r = unpinCommand(m, {dryRun});
      rs.push([m, r]);
      if (asJson) continue;
      if (!r.ok) {console.error(`FALHOU ${m}: ${r.reason}`); process.exitCode = 1;}
      else if (r.dryRun) {console.log(`PLANO ${m}: ${planoEm(r)}`); if (!todos) avisosDoPlano(r);}
      else {console.log(r.was ? `OK ${m} solto (estava fixado em v${r.was}); o próximo ensure traz a versão do registry` : `OK ${m} não estava fixado`); if (!todos) avisosDoPlano(r);}
    }
    if (asJson && l.ok) console.log(JSON.stringify(todos ? {ok: rs.every(([, r]) => r.ok), engines: rs.map(([m, r]) => jsonOf("unpin", m, r))} : jsonOf("unpin", name, rs[0][1]), null, 2));
    if (asJson && rs.some(([, r]) => !r.ok)) process.exitCode = 1;
  } else if (cmd === "stop") {
    const r = await stopCommand(name, {registryUrl: flag("--registry-url"), dryRun, log});
    done("stop", r, () => {if (r.dryRun) {console.log(`PLANO ${name}: ${planoEm(r)}`); return avisoCache(r);} console.log(r.stopped ? `OK ${name} desligado` : `OK ${name}: nada vivo para desligar`); avisoCache(r);});
  } else if (cmd === "fetch") {
    const doc = deExport ? lerDocumento(flag("--de-export")) : null;
    if (doc && !doc.ok) {
      if (asJson) console.log(JSON.stringify(jsonOf("fetch", flag("--de-export"), doc), null, 2)); else console.error(`FALHOU fetch --de-export: ${doc.reason}`);
      process.exitCode = 1;
    } else {
      const pedido = {version: flag("--version"), registryUrl: flag("--registry-url"), destDir: flag("--dest"), comAssinaturas, soMotor: deExport, dryRun, log};
      const alvos = doc ? doc.doc.engines.map((e) => [e.name, e.version]) : lista ? lista.names.map((m) => [m]) : (comAssinaturas ? motores : [name]).map((m) => [m]);
      if (!alvos.length) log(doc ? "nenhum motor no documento" : "nenhum motor instalado por este kit para baixar");
      const rs = [];
      for (const [m, v] of alvos) rs.push([m, await fetchCommand(m, v ? {...pedido, version: v} : pedido)]);
      const linhas = (m, r) => {if (r.dryRun) {console.log(`PLANO ${m}: ${planoEm(r)}`); return avisoCache(r, m);} for (const f of r.files) console.log(`OK ${m} v${r.version} (${f.sidecar ? `${f.sidecar} conferido contra o artefato` : f.attested ? "atestado Sigstore conferido" : f.signed ? "assinatura Ed25519 conferida" : "SEM assinatura no registry"}), não instalado: ${f.path}`); avisoCache(r, m);};
      if (!lista && !doc && motores.length < 2) done("fetch", rs[0][1], () => linhas(name, rs[0][1]));
      else {
        if (asJson) console.log(JSON.stringify({ok: rs.every(([, r]) => r.ok), engines: rs.map(([m, r]) => jsonOf("fetch", m, r))}, null, 2));
        else for (const [m, r] of rs) if (r.ok) linhas(m, r); else console.error(`FALHOU ${m}: ${r.reason}`);
        if (rs.some(([, r]) => !r.ok)) process.exitCode = 1;
      }
    }
  } else if (cmd === "pin" && motores.length < 2 && !lista) {
    const r = await pinCommand(name, {version: flag("--version"), registryUrl: flag("--registry-url"), dryRun, log});
    done("pin", r, () => {if (r.dryRun) {console.log(`PLANO ${name}: ${planoEm(r)}`); return avisoCache(r);} console.log(`OK ${name} fixado em v${r.pinned}; a atualização automática pula este motor (engine-kit unpin ${name} solta)`); avisoCache(r);});
  } else if (motores.length > 1 || lista) {
    const rs = [];
    if (lista && !lista.names.length) log(`nenhum motor instalado por este kit para ${cmd === "pin" ? "fixar" : "atualizar"}`);
    for (const m of lista ? lista.names : motores) rs.push([m, cmd === "pin" ? await pinCommand(m, {registryUrl: flag("--registry-url"), dryRun, log}) : await ensureCommand(m, {registryUrl: flag("--registry-url"), autoUpdate: autoUpdateEnabled(), dryRun, log})]);
    if (asJson) console.log(JSON.stringify({ok: rs.every(([, r]) => r.ok), engines: rs.map(([m, r]) => jsonOf(cmd, m, r))}, null, 2));
    else for (const [m, r] of rs) if (r.ok && r.dryRun) {console.log(`PLANO ${m}: ${planoEm(r)}`); avisosDoPlano(r);} else if (r.ok && cmd === "pin") console.log(`OK ${m} fixado em v${r.pinned}`); else if (r.ok) console.log(`OK ${m} v${r.version} (${r.reused ? "já instalado, reusado" : r.previous ? `atualizado de v${r.previous}` : "instalado"}) em ${r.entryPath}`); else console.error(`FALHOU ${m}: ${r.reason}`);
    if (rs.some(([, r]) => !r.ok || (falharSeDesatualizado && r.plan !== "reusar"))) process.exitCode = 1;
  } else {
    const autoUpdate = autoUpdateEnabled();
    const arquivo = flag("--de-arquivo"), pedido = {version: flag("--version"), registryUrl: flag("--registry-url"), autoUpdate, dryRun, faixa: flag("--faixa"), log};
    const atestado = flag("--atestado"), r = arquivo ? await (dryRun ? planoDeArquivo(name, fetcherDeArquivo(arquivo, atestado), pedido) : ensureDeArquivo(name, arquivo, {...pedido, atestado})) : await ensureCommand(name, pedido);
    if (falharSeDesatualizado && r.plan !== "reusar") process.exitCode = 1;
    if (asJson) done("ensure", r);
    else if (r.ok && r.dryRun) {console.log(`PLANO ${name}: ${planoEm(r)}`); avisoCache(r); avisosDoPlano(r);}
    else if (r.ok) {
      const how = r.reused ? "já instalado, reusado" : r.attested ? "atestado Sigstore conferido" : r.signed ? "assinatura Ed25519 conferida" : "SEM assinatura no registry";
      if (r.previous) console.log(`motor atualizado: ${name} v${r.previous} → v${r.version}`);
      console.log(`OK ${name} v${r.version} (${how}) em ${r.entryPath}`);
      avisoCache(r);
      if (r.pointer && !["OK", "AUSENTE"].includes(r.pointer.state)) console.log(`aviso: ponteiro cli.json ${r.pointer.state}: ${r.pointer.detail}`);
      if (r.pinned) console.log(`fixado: ${name} fica em v${r.pinned} (engine-kit unpin ${name} volta a atualizar)`);
      if (r.available) console.log(`aviso: ${name} ${avisoDeVersao(r)}${r.updater || r.reason ? "" : " — rode sem ele para atualizar"}`);
      if (args.includes("--register")) {
        try {
          const reg = await registerNeuralLink(r.entryPath);
          console.log(`OK neural-link: hooks registrados em ~/.copilot/hooks (${reg.written?.length ?? 0} gravado(s), ${reg.unchanged?.length ?? 0} já estava(m) em dia, ${reg.companions?.selados?.length ?? 0} companion(s) selado(s))`);
          if (reg.written?.length) console.log(`  eventos gravados: ${reg.written.join(", ")}`);
          if (reg.removed?.length) console.log(`  eventos removidos: ${reg.removed.join(", ")}`);
        } catch (e) {console.error(`FALHOU neural-link --register: ${e?.message || e}`); process.exitCode = 1;}
      } else if (args.includes("--unregister")) {
        try {
          const reg = await unregisterNeuralLink(r.entryPath);
          console.log(`OK neural-link: hooks desregistrados de ~/.copilot/hooks${reg?.removed?.length ? ` (eventos removidos: ${reg.removed.join(", ")})` : ""}`);
        } catch (e) {console.error(`FALHOU neural-link --unregister: ${e?.message || e}`); process.exitCode = 1;}
      } else if (name === "neural-link") console.log("hooks não registrados: para registrá-los no config global rode `npx engine-kit ensure neural-link --register`");
      if (r.kind === "daemon" && !r.restarted) console.log("daemon: quem sobe o motor é o consumidor (ensureEngine com healthCheck).");
    } else {
      console.error(`FALHOU ${name}: ${r.reason}`);
      process.exitCode = 1;
    }
  }
}
