import type {Issued,Saved,Snapshot,Returned} from './document';
const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
const json=(v:unknown)=>JSON.stringify(v).replaceAll('<','\\u003c');
const css=`
*{box-sizing:border-box}body{margin:0;color:#17251f;background:#f7f9f7;font:17px/1.55 system-ui,sans-serif}
main{max-width:48rem;margin:2rem auto;padding:clamp(1rem,4vw,3rem);background:white;border:1px solid #d4ddd7;border-radius:1rem}
header{border-bottom:2px solid #357a66;padding-bottom:1rem}h1{font-size:clamp(1.5rem,4vw,2.3rem);line-height:1.15}h2,legend{font-size:1.15rem;font-weight:650}
small{color:#415c50}fieldset{padding:1rem;border:1px solid #a8b8af;border-radius:.5rem;margin:1rem 0}
label{display:block;padding:.55rem 0}input[type=checkbox]{width:1.25rem;height:1.25rem;vertical-align:middle}
input:not([type]),button{font:inherit;padding:.7rem;border-radius:.5rem;border:1px solid #466857}
button{margin:.4rem .5rem .4rem 0;color:white;background:#17533d}button:disabled{opacity:.45}
svg{display:block;width:100%;height:auto;background:#f7f9f7;border:1px solid #728c7e;border-radius:.5rem;touch-action:none}
@media print{main{margin:0;border:0;max-width:none}button{display:none}section{break-inside:avoid}}
`;
const heading=(s:Snapshot)=>`<header><strong>ReSchuhe Studio</strong><h1>${escape(s.text.title)}</h1><p>${escape(s.customer)} · ${escape(s.number)}</p><small>${escape(s.text.version)} ${escape(s.version)} · ${escape(s.id)}</small></header>`;
const terms=(s:Snapshot)=>`<section><h2>${escape(s.text.terms)}</h2><p>${escape(s.text.termsBody)}</p><h2>${escape(s.text.privacy)}</h2><p>${escape(s.text.privacyBody)}</p></section>`;
function page(s:Snapshot,body:string,script=''){
 return `<!doctype html><html lang="${s.locale}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src ${script?"'unsafe-inline'":"'none'"}; base-uri 'none'; form-action 'none'"><title>${escape(s.text.title)}</title><style>${css}</style><main>${heading(s)}${terms(s)}${body}</main>${script}</html>`;
}
export function signingPage(issue:Issued,token:string,script:string){
 const s=issue.snapshot,t=s.text;
 const wireless = s.locale === 'ru'
   ? {send:'Вернуть на Mac через AirDrop', help:'Выберите Mac студии. Если меню недоступно, сохраните файл и отправьте через «Файлы» → «Поделиться» → AirDrop.', cancel:'Передача отменена. Подпись сохранена в этой открытой форме, можно повторить.'}
   : {send:'Per AirDrop an den Mac zurückgeben', help:'Den Studio-Mac wählen. Falls das Menü fehlt, die Datei sichern und in der Dateien-App über „Teilen“ und AirDrop senden.', cancel:'Übertragung abgebrochen. Die Unterschrift bleibt in diesem geöffneten Formular. Erneut versuchen.'};
 return page(s,`<form id="form"><label><input type="checkbox" id="accepted" required> ${escape(t.accept)}</label>
 <fieldset><legend>${escape(t.optional)}</legend><p>${escape(t.optionalHelp)}</p>
 <label><input type="checkbox" id="evidence"> ${escape(t.evidence)}</label><label><input type="checkbox" id="marketing"> ${escape(t.marketing)}</label></fieldset>
 <label>${escape(t.name)} <input id="name" maxlength="100" required autocomplete="off"></label>
 <h2>${escape(t.signature)}</h2><p id="draw">${escape(t.draw)}</p><svg viewBox="0 0 1000 300" role="img" aria-labelledby="draw" id="pad"></svg>
 <button type="button" id="clear">${escape(t.clear)}</button><button type="submit">${escape(t.submit)}</button>
 <p role="alert" id="error"></p></form><section id="done" hidden><p>${escape(t.done)}</p><button id="send" data-cancel="${escape(wireless.cancel)}">${escape(wireless.send)}</button><p id="transfer-help">${escape(wireless.help)}</p><p role="status" id="transfer-status"></p><button id="save">${escape(t.save)}</button></section>`,
 `<script type="application/json" id="packet">${json({...issue,token})}</script><script>${script}</script>`);
}
export function signedCopy(record:Saved){
 const {snapshot:s,signature:v}=record,t=s.text;
 const stamp=(n:number)=>new Intl.DateTimeFormat(s.locale,{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Berlin'}).format(n);
 const lines=v.strokes.map(points=>`<polyline fill="none" stroke="#17251f" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${points.map(p=>p.join(',')).join(' ')}"/>`).join('');
 return page(s,`<h2>${escape(t.copy)}</h2><p>${escape(t.accept)} · ${escape(t.yes)}</p><h2>${escape(t.optional)}</h2><p>${escape(t.optionalHelp)}</p>
 ${(['evidence','marketing'] as const).map(k=>`<p>${escape(t[k])} <strong>${escape(v[k]?t.yes:t.no)}</strong></p>`).join('')}
 <p>${escape(t.name)} · ${escape(v.name)}</p><svg viewBox="0 0 1000 300" aria-label="${escape(t.signature)}">${lines}</svg>
 <p>${escape(t.date)} · ${stamp(v.signedAt)} (Europe/Berlin)<br>${escape(t.received)} · ${stamp(record.receivedAt)} (Europe/Berlin)</p>`);
}
export async function readReturn(file:File):Promise<Returned>{
 if(file.size>16384)throw Error('INVALID_INPUT');
 const r=JSON.parse(await file.text());
 if(r?.format!=='reschuhe-signature-v1'||typeof r.id!=='string'||typeof r.mac!=='string'||typeof r.digest!=='string'||!r.signature)throw Error('INVALID_INPUT');
 return {snapshot:r.snapshot,id:r.id,mac:r.mac,digest:r.digest,signature:r.signature};
}
export function downloadText(text:string,name:string,type:string){
 const url=URL.createObjectURL(new Blob([text],{type})),link=document.createElement('a');
 link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
