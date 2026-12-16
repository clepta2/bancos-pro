# 🏦 Bancos, ISPB & Contas Pro API • Base Oficial BACEN, DV de Contas e IBAN

> **API e SDK para Cloudflare Workers com a lista oficial de instituições do Banco Central (participantes do STR e do Pix). Inclui código COMPE, ISPB, CNPJ, modalidade Pix, validação de dígito verificador de agência e conta, IBAN brasileiro e identificação do banco emissor de boletos.**

[![Runtime](https://img.shields.io/badge/Runtime-Cloudflare%20Workers-orange.svg)](https://workers.cloudflare.com)
[![Fonte](https://img.shields.io/badge/Fonte-Banco%20Central%20do%20Brasil-blue.svg)](https://www.bcb.gov.br/estabilidadefinanceira/participantesstr)
[![License](https://img.shields.io/badge/License-MIT-purple.svg)](LICENSE)

---

## 🧭 Visão Geral

1. **Base oficial BACEN**: junta a [lista de participantes do STR](https://www.bcb.gov.br/estabilidadefinanceira/participantesstr) (código COMPE, ISPB, acesso RSFN e início da operação) com a [lista de participantes do Pix](https://www.bcb.gov.br/estabilidadefinanceira/participantespix) (CNPJ, tipo de instituição, modalidade, iniciação de pagamento e saque/troco). São cerca de 1.080 instituições.
2. **Consulta** por código COMPE, ISPB ou CNPJ, e busca textual que ignora acentos.
3. **Validação de DV de agência e conta** para Banco do Brasil, Itaú, Bradesco, Santander e Caixa (veja o status abaixo). Nos demais bancos, só o formato é validado.
4. **IBAN brasileiro (ISO 13616)**: gera a partir de ISPB/COMPE, agência e conta, e valida o checksum mod-97.
5. **Banco emissor do boleto** a partir da linha digitável ou do código de barras.

## ⚠️ Status dos dados

| Dado | Status |
|---|---|
| Instituições, COMPE, ISPB, CNPJ e participação no Pix | Origem: listas oficiais do BACEN (STR e Pix) baixadas em 17/11/2026; o gerador está em `scripts/build-bancos-db.mjs` |
| IBAN (ISO 13616, mod-97) | Algoritmo padrão; conferido com o IBAN de exemplo `BR1800360305000010009795493C1` |
| DV de Banco do Brasil e Itaú | Conferido **só com contas de exemplo**, não com a especificação do banco |
| **DV de Bradesco, Santander e Caixa** | **NÃO verificado** com a especificação oficial |
| Apelidos de marca (nubank, inter, c6...) | Mapeamento feito à mão sobre os códigos COMPE da base |

A resposta de `/api/bancos/conta/validar` traz `verificacao` e `aviso`. Não use o resultado como garantia de que a conta existe: ele só indica se o dígito confere com o algoritmo implementado.

> Os dados vão embutidos no Worker (`bancos-db.js`), sem nenhuma chamada externa em tempo de execução.

### Atualizar a base

```bash
npm run update:db   # baixa os CSVs atuais do BACEN para data/ e regenera bancos-db.js
npm test
```

---

## 🔓 Acesso e limites (antiabuso)

Sem chave de API: nenhuma chave é exigida nem eleva o limite. Leitura pública com limite por IP de **30 req/min e 500 req/dia** (janelas em memória por isolate), corpo POST até 16 KB, query até 4 KB, métodos diferentes de GET/POST/OPTIONS retornam `405`. Respostas com dados de conta/chave Pix/IBAN/boleto vão com `Cache-Control: no-store`; listagem pública de instituições pode ter cache público de 1h.

> **Estado em 2026-12-15:** host público vivo `https://bancos-pro-api.sharlayout.workers.dev` (`GET /health` 200 sem chave; busca `q=itau` sem acento encontra Itaú 341). Atenção à divergência: o Worker vivo é uma versão simplificada (30 bancos principais, limite 120 req/min por IP) e **não** é a engine completa deste repositório (base BACEN completa, limite 30/min e 500/dia descrito acima). Não publique o repo por cima do vivo sem decidir essa divergência — pode mudar respostas e limites.

---

## 🚀 Endpoints REST

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/bancos?q=&pix=true&compe=true&tipo=&pagina=&limite=` | Busca e lista instituições |
| GET | `/api/bancos/:codigo` | Consulta por código COMPE (ex.: `341`) |
| GET | `/api/bancos/ispb/:ispb` | Consulta por ISPB |
| GET | `/api/bancos/cnpj/:cnpj` | Consulta por CNPJ |
| GET | `/api/bancos/estatisticas` | Totais por tipo de instituição |
| GET/POST | `/api/bancos/conta/validar?banco=&agencia=&conta=` | Valida o DV de agência e conta |
| GET/POST | `/api/bancos/iban/gerar?banco=&agencia=&conta=&tipoConta=C` | Gera IBAN |
| GET | `/api/bancos/iban/validar/:iban` | Valida e decompõe IBAN |
| GET | `/api/bancos/boleto/:linha` | Identifica o banco emissor do boleto |
| GET | `/api/bancos/pix/validar?chave=` | Valida e normaliza chave Pix (CPF, CNPJ, Email, E.164, EVP UUIDv4) |

```bash
curl "https://bancos-pro-api.sharlayout.workers.dev/api/bancos/conta/validar?banco=341&agencia=2545&conta=02366-1"
```

---

## 💻 SDK

```javascript
import { BancosPro } from 'bancos-pro';

// Sem chave: nao configure apiKey.
const itau = await BancosPro.porCodigo('341');
const conta = await BancosPro.validarConta({ banco: '001', agencia: '1584-9', conta: '00210169-6' });
const iban = await BancosPro.gerarIban({ banco: '104', agencia: '00001', conta: '0009795493' });
```

---

## 📄 Licença

MIT — consulte [LICENSE](LICENSE). Os dados de instituições são públicos e foram publicados pelo Banco Central do Brasil.
