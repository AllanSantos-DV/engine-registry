/**
 * Gera a spec do quadro narrado (VXK, kind decisao) com o relatório real do engine-registry em 16/12/2026.
 *
 *   node docs/research/2026-12-16-board-relatorio-real.gen.mjs
 *   vxk_build com a spec docs/research/2026-12-16-board-relatorio-real.json
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

const blocks = [
  { type: 'hero', kicker: 'engine-registry · relatório real de 16/12/2026',
    title: 'Como fechar o buraco de confiança do registry? (pendência 3a178e)',
    subtitle: 'Antes da pergunta: o que foi publicado de verdade, conferido hoje. Quase nada disso muda a sua tela, e o Vox Engine não foi lançado ontem.',
    say: 'Este é o relatório real do engine-registry, conferido hoje no GitHub, no npm e nesta máquina. Você esperou versões novas e não viu nada. A resposta honesta: ontem saíram o engine-kit zero dois vinte e um, o mcp-gateway dezessete vinte e a casa de embeddings zero três treze; hoje saiu o Agent Launcher um três vinte e cinco. Quase nada disso aparece na sua tela. E o Vox Engine não foi lançado ontem: a última release dele é de dezenove de novembro, e o catálogo ainda lista uma versão antiga. No fim há uma decisão que só você pode tomar.' },

  { type: 'stat', items: [
    { value: '0.2.21', label: 'engine-kit no npm', hint: 'publicado 15/12 às 23:09; instalado aqui' },
    { value: '3 + 1', label: 'releases de ontem e hoje', hint: 'mcp-gateway 0.17.20, casa 0.3.13, kit; Agent Launcher 1.3.25 hoje 09:42' },
    { value: '0.33.8', label: 'última release do Vox', hint: 'de 19/11, não de ontem; o catálogo lista 0.33.4' },
    { value: 'TUDO VERDE', label: 'suíte do registry', hint: 'npm test completo, saída real' },
    { value: '0,46 s', label: 'engine-kit list', hint: 'processo curto, nada residente; pico de 98 MB de working set e 89 MB de commit' },
    { value: '76,9 MB', label: 'pico de commit da suíte inteira', hint: 'soma dos processos de teste, amostrada a cada 0,5 s' }
  ], say: 'Os números verificados. O kit zero dois vinte e um está no npm e instalado aqui. Foram três releases ontem e uma hoje. A última do Vox é a zero trinta e três oito, de novembro. A suíte do registry fechou toda verde. Sobre memória: o comando list roda em meio segundo, deixa nada residente e chega a noventa e oito megabytes de working set; a suíte inteira, setenta e sete megabytes de commit somados.' },

  { type: 'compare', title: 'Publicado, catalogado e instalado, produto a produto',
    columns: ['Última release', 'Catálogo na main', 'Catálogo na develop', 'Instalado aqui'],
    rows: [
      { label: 'engine-kit', cells: ['0.2.21 (npm)', 'não se aplica', 'não se aplica', '0.2.21'] },
      { label: 'mcp-gateway', cells: ['0.17.20', '0.17.20', '0.17.20', '0.17.20'] },
      { label: 'casa-de-embeddings', cells: ['0.3.13', '0.3.13', '0.3.12 (atrasado)', '0.3.13'] },
      { label: 'Agent Launcher', cells: ['1.3.25', '1.3.25', '1.3.24 (atrasado)', 'não conferido'] },
      { label: 'Vox Engine', cells: ['0.33.8', '0.33.4 (atrasado)', '0.33.4 (atrasado)', 'atualiza pelo próprio instalador'] }
    ],
    say: 'Produto a produto. O gateway está igual em tudo. A casa de embeddings e o Agent Launcher estão certos na main, mas a develop está atrás. E o Vox Engine é o defeito real: existem quatro releases, da zero trinta e três cinco à zero trinta e três oito, que o catálogo nunca recebeu; ele ainda lista a zero trinta e três quatro. O Vox atualiza pelo próprio instalador, então o seu Vox não depende disso, mas o catálogo, o README e a vitrine mostram versão velha. É um defeito técnico meu: eu corrijo sem precisar de você.' },

  { type: 'decisao', title: 'Esquema de confiança do registry',
    pergunta: 'Hoje quem pega o token do GitHub alcança o código das máquinas pelo kit, mesmo sem a chave dos motores. Qual esquema adotar?',
    resumo: 'Recomendo D. Custos: minutos pagos de CI nos repositórios privados e o nome deles gravado para sempre no log público.',
    opcoes: [
      { rotulo: 'S · Só a aprovação sua no npm', descricao: 'Motores seguem com chave local; o engine-kit só vai ao npm com a sua aprovação em dois fatores a cada release.' },
      { rotulo: 'D · Assinatura sem chave nos motores mais aprovação sua no kit', descricao: 'Motores assinados sem chave no CI, nos três repositórios pesados (native-java, cerne, vox-engine); o kit só vai ao npm com a sua aprovação em dois fatores.' },
      { rotulo: 'N · Manter como está', descricao: 'Chave local por motor e publicação do kit sem aprovação extra; o caminho pelo token do GitHub continua aberto.' }
    ],
    recomendadas: [1],
    say: 'Sua decisão: o esquema de confiança do registry. Hoje, quem pega o token do GitHub alcança o código das suas máquinas pelo kit, mesmo sem a chave dos motores. A opção S só põe a sua aprovação em dois fatores na publicação do kit. A opção D faz isso e ainda assina os motores sem chave no CI. A opção N mantém tudo como está. Recomendo a D, porque fecha o caminho do token; o custo são minutos pagos de CI nos repositórios privados e o nome deles no log público. Você precisa decidir; escolha e use o botão copiar decisão.' },

  { type: 'callout', tone: 'warn', title: 'Limites',
    body: '<p>Segunda decisão, que depende desta: o trust.json guardar a chave por registry e por motor (recomendo, esforço médio, migração do arquivo); só entra depois da escolha acima e não é perguntada agora.</p><p>Reclamação 1, processos Node: o engine-kit é um comando, sem processo residente; os daemons que ele serve são dos projetos deles e não foram tocados. Reclamação 2, memória de commit depois do C# nativo: o registry não passou por essa migração, então não existe antes e depois aqui; só medi o kit.</p><p>Não conferi a versão instalada do Agent Launcher nem rodei o verify-release do Vox. Nada foi alterado, publicado ou instalado neste relatório. A seguir eu sincronizo a develop com a main, confiro a release do Vox 0.33.8 e atualizo o catálogo, README e vitrine, com o teste ao vivo verde.</p><p>A atualização automática do kit já vem ligada, com aviso visível e opção ENGINE_KIT_NO_AUTO_UPDATE, e é coberta por testes dentro do npm test verde.</p>',
    say: 'Os limites. Há uma segunda decisão, onde o trust ponto json guarda a chave, que depende desta e não é perguntada agora. Sobre as reclamações: o kit não deixa processo Node residente; e o registry não passou pela migração para C#, então não há antes e depois, só medi o kit. Não conferi o Agent Launcher instalado nem o verify-release do Vox. Nada foi alterado neste relatório. A seguir eu corrijo o catálogo do Vox sozinho, sem precisar de você.' },

  { type: 'table', title: 'De onde vem cada afirmação',
    head: ['Afirmação', 'Fonte', 'Lido ou medido em'],
    rows: [
      ['Versão e data do engine-kit', 'npm view engine-kit version time.modified', '2026-12-16'],
      ['Releases e datas dos produtos', 'gh release list e gh release view (AllanSantos-DV/engine-registry)', '2026-12-16'],
      ['Catálogo atrasado do Vox, da casa e do Agent Launcher', 'node tests/test-manifest-versions.mjs --live e git show de manifest.json na main e na develop', '2026-12-16'],
      ['Suíte verde e pico de memória', 'npm test com amostragem de PageFileUsage a cada 0,5 s; engine-kit list com PeakWorkingSet64', '2026-12-16'],
      ['Token do GitHub alcança o código; assinatura sem chave e aprovação 2FA', 'docs/research/2026-11-09-confianca-do-registry-sem-custodia-de-chave.md, citando https://docs.sigstore.dev/cosign/signing/overview/ e https://docs.npmjs.com/staged-publishing/', 'fontes acessadas em 2026-11-09'],
      ['Material anterior aplicado', 'Backlog técnico e verify-release (12/11), rotação e diagnóstico (13/11), memória de commit do Boss (14/12), Smart Tool sozinho (15/11)', '2026-12-16']
    ],
    say: 'As fontes estão na tela, só texto.' }
];

const spec = {
  engine: 'vxk', mode: 'board', kind: 'decisao',
  title: 'engine-registry: o que foi publicado e uma decisão de confiança', slug: 'engine-registry-relatorio-real-2026-12-16',
  badge: 'VXK · decisão · engine-registry · 16/12/2026', accent: '#ffc15e',
  language: 'pt-BR', narrate: true, voiceStrict: false,
  intro: 'Relatório real do engine-registry, com as versões publicadas, a evidência e uma decisão de confiança.',
  blocks
};
writeFileSync(join(HERE, '2026-12-16-board-relatorio-real.json'), JSON.stringify(spec, null, 2) + '\n');
console.log(`json: ${blocks.length} blocos`);
