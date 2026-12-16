/**
 * worker.js — Cloudflare Worker Anycast para Bancos, ISPB & Contas Pro API
 *
 * @license MIT
 * @see https://github.com/clepta2/bancos-pro
 */

import {
  buscarPorCodigo,
  buscarPorIspb,
  buscarPorCnpj,
  identificar,
  listarBancos,
  estatisticas,
  validarConta,
  gerarIban,
  validarIban,
  identificarBancoBoleto,
  validarChavePix,
  BANCOS_COM_VALIDACAO_DV,
  BANCOS_DB_GERADO_EM
} from './bancos-engine.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Expose-Headers': 'X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After, Allow',
  'Access-Control-Max-Age': '86400',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin'
};

const LIMITE_PUBLICO = { rpm: 30, cotaDiaria: 500 };

const minuteBuckets = new Map();
const dailyBuckets = new Map();

function bucketPorIp(request) {
  // Sem chave obrigatoria e sem elevacao por prefixo: limite publico por IP.
  const ip = request.headers.get('cf-connecting-ip') || 'sem-ip';
  let h = 2166136261;
  for (let i = 0; i < ip.length; i++) { h ^= ip.charCodeAt(i); h = Math.imul(h, 16777619); }
  return 'ip_' + (h >>> 0).toString(36);
}

function aplicarRateLimit(keyId, config) {
  const now = Date.now();
  let d = dailyBuckets.get(keyId);
  if (!d || now > d.resetAt) { d = { count: 0, resetAt: now + 86400000 }; dailyBuckets.set(keyId, d); }
  let m = minuteBuckets.get(keyId);
  if (!m || now > m.resetAt) { m = { count: 0, resetAt: now + 60000 }; minuteBuckets.set(keyId, m); }
  if (d.count >= config.cotaDiaria) {
    return { ok: false, error: 'DAILY_LIMIT_EXCEEDED', message: 'Cota diária pública excedida.', resetEmSegundos: Math.ceil((d.resetAt - now) / 1000) };
  }
  if (m.count >= config.rpm) {
    return { ok: false, error: 'RATE_LIMIT_EXCEEDED', message: `Limite público de ${config.rpm} RPM excedido.`, resetEmSegundos: Math.ceil((m.resetAt - now) / 1000) };
  }
  d.count++; m.count++;
  return { ok: true, rpmRestante: Math.max(0, config.rpm - m.count), resetAt: m.resetAt };
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS, ...extra }
  });
}

async function lerParametros(request, url) {
  const p = request.method === 'POST' ? {} : Object.fromEntries(url.searchParams.entries());
  if (request.method === 'POST') {
    const texto = await request.text();
    if (texto.length > 16384) { const e = new Error('CORPO_MUITO_GRANDE'); e.status = 413; throw e; }
    if (texto) { try { Object.assign(p, JSON.parse(texto)); } catch (_) { /* usa so a query */ } }
  }
  return p;
}

const naoEncontrado = (tipo, valor, rh) => json({ ok: false, erro: 'INSTITUICAO_NAO_ENCONTRADA', mensagem: `Nenhuma instituição com ${tipo} "${valor}" na base do BACEN.` }, 404, rh);
const bool = v => v === true || v === 'true' || v === '1';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, '') || '/';

    const rate = aplicarRateLimit(bucketPorIp(request), LIMITE_PUBLICO);
    const rh = {
      'Cache-Control': 'no-store',
      'X-RateLimit-Limit': String(LIMITE_PUBLICO.rpm),
      'X-RateLimit-Remaining': String(rate.ok ? rate.rpmRestante : 0),
      'X-RateLimit-Reset': String(Math.ceil((rate.resetAt || Date.now() + 60000) / 1000))
    };
    if (!rate.ok) return json(rate, 429, { ...rh, 'Retry-After': String(rate.resetEmSegundos || 60) });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS_HEADERS, ...rh } });
    const ROTAS_SENSIVEIS = ['/api/bancos/conta/validar', '/api/bancos/validar-conta', '/api/bancos/iban/gerar', '/api/bancos/pix/validar', '/api/bancos/validar-pix'];
    if (request.method === 'GET' && ROTAS_SENSIVEIS.includes(path)) {
      return json({ ok: false, erro: 'METODO_NAO_PERMITIDO', mensagem: 'Use POST com JSON no corpo; agencia/conta/chave nao vao na URL.' }, 405, { ...rh, Allow: 'POST, OPTIONS' });
    }
    if (request.method !== 'GET' && request.method !== 'POST') {
      return json({ ok: false, erro: 'METODO_NAO_PERMITIDO' }, 405, { ...rh, Allow: 'GET, POST, OPTIONS' });
    }
    if (url.search.length > 4096) return json({ ok: false, erro: 'QUERY_MUITO_GRANDE' }, 414, rh);

    try {
      const p = await lerParametros(request, url);

      if (path === '/' || path === '/health' || path === '/status' || path === '/api/bancos/health') {
        return json({ ok: true, servico: 'Bancos, ISPB & Contas Pro API', versao: '1.0.0', semChave: true, baseAtualizadaEm: BANCOS_DB_GERADO_EM, rotas: ['GET /api/bancos?q=', 'GET /api/bancos/:codigo', 'POST /api/bancos/conta/validar'] }, 200, rh);
      }

      if (path === '/api/bancos' || path === '/api/bancos/lista' || path === '/api/bancos/buscar') {
        return json(listarBancos({ q: p.q || p.busca, compe: bool(p.compe), pix: bool(p.pix), comCodigo: bool(p.comCodigo), tipo: p.tipo, pagina: p.pagina, limite: p.limite }), 200, { ...rh, 'Cache-Control': 'public, max-age=3600' });
      }

      if (path === '/api/bancos/estatisticas') return json(estatisticas(), 200, rh);

      if (path === '/api/bancos/pix/validar' || path === '/api/bancos/validar-pix') {
        const chave = p.chave || p.key || p.valor || '';
        return json(validarChavePix(chave), 200, rh);
      }

      if (path === '/api/bancos/conta/validar' || path === '/api/bancos/validar-conta') {
        const r = validarConta({ banco: p.banco || p.codigo, agencia: p.agencia, conta: p.conta });
        return json({
          ...r,
          formatoValido: Boolean(r.valido ?? r.ok),
          digitoVerificadorConferido: r.verificacao === 'conferido',
          aviso: (r.aviso ? r.aviso + ' ' : '') + 'valido/formatoValido nao garante que a conta existe.',
          bancosComAlgoritmoDv: r.ok ? undefined : BANCOS_COM_VALIDACAO_DV
        }, r.ok ? 200 : 400, rh);
      }

      if (path === '/api/bancos/iban/gerar') {
        const r = gerarIban({ banco: p.banco, ispb: p.ispb, agencia: p.agencia, conta: p.conta, tipoConta: p.tipoConta || p.tipo || 'C', titular: p.titular || '1' });
        return json(r, r.ok ? 200 : 400, rh);
      }

      const mIban = path.match(/^\/api\/bancos\/iban\/validar(?:\/([A-Za-z0-9%\s]+))?$/i);
      if (mIban) {
        const valor = decodeURIComponent(mIban[1] || p.iban || '');
        if (!valor) return json({ ok: false, erro: 'PARAMETROS_OBRIGATORIOS', mensagem: 'Informe o IBAN.' }, 400, rh);
        return json(validarIban(valor), 200, rh);
      }

      const mBoleto = path.match(/^\/api\/bancos\/boleto(?:\/([0-9.\s%]+))?$/i);
      if (mBoleto) {
        const r = identificarBancoBoleto(decodeURIComponent(mBoleto[1] || p.linha || p.codigo || ''));
        return json(r, r.ok ? 200 : 400, rh);
      }

      const mIspb = path.match(/^\/api\/bancos\/ispb\/(\d{1,8})$/i);
      if (mIspb) {
        const b = buscarPorIspb(mIspb[1]);
        return b ? json({ ok: true, ...b }, 200, rh) : naoEncontrado('ISPB', mIspb[1], rh);
      }

      const mCnpj = path.match(/^\/api\/bancos\/cnpj\/([0-9.\-\/%]+)$/i);
      if (mCnpj) {
        const v = decodeURIComponent(mCnpj[1]);
        const b = buscarPorCnpj(v);
        return b ? json({ ok: true, ...b }, 200, rh) : naoEncontrado('CNPJ', v, rh);
      }

      const mCod = path.match(/^\/api\/bancos\/(\d{1,14})$/i);
      if (mCod) {
        const b = mCod[1].length <= 3 ? buscarPorCodigo(mCod[1]) : identificar(mCod[1]);
        return b ? json({ ok: true, ...b }, 200, { ...rh, 'Cache-Control': 'public, max-age=3600' }) : naoEncontrado('código', mCod[1], rh);
      }

      return json({ ok: false, erro: 'ROTA_NAO_ENCONTRADA', mensagem: `Rota "${path}" não existe. Consulte GET /health.` }, 404, rh);
    } catch (e) {
      if (e && e.status === 413) return json({ ok: false, erro: 'CORPO_MUITO_GRANDE' }, 413, rh);
      return json({ ok: false, erro: 'ERRO_INTERNO', mensagem: 'Falha inesperada ao processar a requisição.' }, 500, rh);
    }
  }
};
