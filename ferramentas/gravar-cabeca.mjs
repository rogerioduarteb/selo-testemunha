// Modelo para o repositório público `selo-testemunha` (Story 2.11, AD-28): o fundador
// copia este arquivo para `ferramentas/gravar-cabeca.mjs` de lá. Sem dependência, Node 20+.
// A Action diária roda:
//   node ferramentas/gravar-cabeca.mjs <origem do Selo> <dia> [<dia> ...]
// Para cada dia, puxa `<origem>/api/v1/publico/cabeca/<dia>` (sem login), confere a forma
// (só {data, raizMerkle, ultimoHash, hashTsr}, só hashes) e grava
// `cabecas/AAAA/AAAA-MM-DD.json` em JSON canônico com "\n". Nunca reescreve um dia, salvo
// `hashTsr: null` → hash do carimbo com o resto igual. 404 (dia não selado) é pulado.
// Diferença ou resposta fora da forma: sai com código 1 (o GitHub avisa o dono por e-mail)
// e não grava nada daquele dia. A mensagem do commit sai na saída padrão.
// A forma é a mesma de pacotes/contrato/src/selagem/cabeca.ts (teste em testemunha.test.ts).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHA256 = /^[0-9a-f]{64}$/;
const DIA = /^\d{4}-\d{2}-\d{2}$/;

export function ehDia(dia) {
  if (typeof dia !== 'string' || !DIA.test(dia)) return false;
  const instante = Date.parse(`${dia}T00:00:00.000Z`);
  return !Number.isNaN(instante) && new Date(instante).toISOString().slice(0, 10) === dia;
}

/** Cabeça com exatamente os quatro campos, em JSON canônico (com ou sem "\n" final). */
export function lerCabeca(texto) {
  const semFim = texto.endsWith('\n') ? texto.slice(0, -1) : texto;
  let c;
  try {
    c = JSON.parse(semFim);
  } catch {
    return undefined;
  }
  if (typeof c !== 'object' || c === null || Array.isArray(c)) return undefined;
  if (Object.keys(c).sort().join(',') !== 'data,hashTsr,raizMerkle,ultimoHash') return undefined;
  const ok =
    ehDia(c.data) &&
    typeof c.raizMerkle === 'string' &&
    SHA256.test(c.raizMerkle) &&
    typeof c.ultimoHash === 'string' &&
    SHA256.test(c.ultimoHash) &&
    (c.hashTsr === null || (typeof c.hashTsr === 'string' && SHA256.test(c.hashTsr)));
  if (!ok || conteudo(c) !== `${semFim}\n`) return undefined;
  return c;
}

/** JSON canônico (chaves em ordem; os valores são só hex, data e null) e "\n". */
export function conteudo(c) {
  return `{"data":${JSON.stringify(c.data)},"hashTsr":${JSON.stringify(c.hashTsr)},"raizMerkle":${JSON.stringify(c.raizMerkle)},"ultimoHash":${JSON.stringify(c.ultimoHash)}}\n`;
}

export function caminho(dia) {
  return `cabecas/${dia.slice(0, 4)}/${dia}.json`;
}

/** gravar | igual | recusar, comparando com o arquivo já gravado (texto ou undefined). */
export function decidir(existente, nova) {
  if (existente === undefined) return 'gravar';
  const antiga = lerCabeca(existente);
  if (antiga === undefined) return 'recusar';
  if (antiga.data !== nova.data || antiga.raizMerkle !== nova.raizMerkle || antiga.ultimoHash !== nova.ultimoHash) return 'recusar';
  if (antiga.hashTsr === nova.hashTsr) return 'igual';
  return antiga.hashTsr === null ? 'gravar' : 'recusar';
}

export function mensagem(cabecas) {
  return `cabecas: ${cabecas.map((c) => c.data).join(', ')}\n\n${cabecas.map((c) => `cabeca ${c.data} raiz ${c.raizMerkle}`).join('\n')}\n`;
}

async function principal(origem, dias) {
  if (!/^https:\/\/[a-z0-9.-]+$/.test(origem ?? '')) throw new Error('origem precisa ser https://<host>, sem caminho');
  const gravadas = [];
  let falhou = false;
  for (const dia of dias) {
    if (!ehDia(dia)) throw new Error(`dia fora da forma: ${dia}`);
    const resposta = await fetch(`${origem}/api/v1/publico/cabeca/${dia}`, { redirect: 'error' });
    if (resposta.status === 404) continue;
    if (resposta.status !== 200) {
      console.error(`${dia}: o Selo respondeu ${resposta.status}`);
      falhou = true;
      continue;
    }
    const nova = lerCabeca(await resposta.text());
    if (nova === undefined || nova.data !== dia) {
      console.error(`${dia}: resposta fora da forma (só {data, raizMerkle, ultimoHash, hashTsr})`);
      falhou = true;
      continue;
    }
    const arquivo = caminho(dia);
    const decisao = decidir(existsSync(arquivo) ? readFileSync(arquivo, 'utf8') : undefined, nova);
    if (decisao === 'recusar') {
      console.error(`${dia}: a cabeça do Selo difere da já gravada aqui; nada foi reescrito`);
      falhou = true;
      continue;
    }
    if (decisao === 'gravar') {
      mkdirSync(dirname(arquivo), { recursive: true });
      writeFileSync(arquivo, conteudo(nova));
      gravadas.push(nova);
    }
  }
  if (gravadas.length > 0) process.stdout.write(mensagem(gravadas));
  if (falhou) process.exitCode = 1;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [origem, ...dias] = process.argv.slice(2);
  await principal(origem, dias);
}
