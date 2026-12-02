import { useState, useEffect, useRef } from 'preact/hooks';
import { html } from '../html.js';
import { MarcaOO } from '../lib/marca.js';

let libQR = null;
const carregarQR = () => (libQR ||= import('https://cdn.jsdelivr.net/npm/qrcode@1.5.4/+esm').then((m) => m.default || m));

export function QR({ texto, tamanho = 240, escura = '#131313', clara = '#FFFFFF', classe = '' }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let ativo = true;
    carregarQR()
      .then((QRCode) => QRCode.toDataURL(texto, { margin: 1, width: tamanho * 2, errorCorrectionLevel: 'M', color: { dark: escura, light: clara } }))
      .then((url) => { if (ativo) setSrc(url); })
      .catch(() => {});
    return () => { ativo = false; };
  }, [texto, tamanho, escura, clara]);
  return html`<div class=${`qr ${classe}`} style=${{ width: tamanho, height: tamanho }}>
    ${src ? html`<img src=${src} alt=${`QR code para ${texto}`} width=${tamanho} height=${tamanho} />` : null}
  </div>`;
}

export function Assinatura({ classe = '' }) {
  return html`<div class=${`assinatura ${classe}`}>
    <${MarcaOO} classe="assinatura-marca" />
    <span>Metodologia Oito&Onze</span>
  </div>`;
}

export function Carregando({ texto = 'Carregando…' }) {
  return html`<div class="centro"><div class="giro" aria-hidden="true"></div><p class="suave">${texto}</p></div>`;
}

export function MarcaCliente({ sessao, classe = '' }) {
  const logo = sessao?.visual?.logo_url;
  return html`<div class=${`marca-cliente ${classe}`}>
    ${logo ? html`<img src=${logo} alt=${sessao.cliente || ''} />` : html`<span>${sessao?.cliente || ''}</span>`}
  </div>`;
}

export function useAgora(ms = 1000) {
  const [t, setT] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setT(Date.now()), ms); return () => clearInterval(i); }, [ms]);
  return t;
}

// Campo que salva ao sair (blur); volta ao valor salvo se o salvamento falhar.
export function Campo({ valor, aoSalvar, tipo = 'text', multilinha = false, ...resto }) {
  const [v, setV] = useState(valor ?? '');
  const editando = useRef(false);
  useEffect(() => { if (!editando.current) setV(valor ?? ''); }, [valor]);
  const salvar = async (novo = v) => {
    editando.current = false;
    if (String(valor ?? '') === String(novo)) return;
    const ok = await aoSalvar(novo);
    if (ok === false) setV(valor ?? '');
  };
  const props = {
    class: 'campo',
    value: v,
    onFocus: () => { editando.current = true; },
    onInput: (e) => { editando.current = true; setV(e.currentTarget.value); },
    onBlur: () => salvar(),
    ...resto,
  };
  if (tipo === 'color') {
    return html`<input type="color" ...${props} class="campo-cor" onBlur=${undefined} onChange=${(e) => salvar(e.currentTarget.value)} />`;
  }
  return multilinha ? html`<textarea ...${props}></textarea>` : html`<input type=${tipo} ...${props} />`;
}
