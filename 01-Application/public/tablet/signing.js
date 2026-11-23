/* Runs entirely inside the single document handed to the customer. */
(() => {
  'use strict';
  const element = id => document.getElementById(id);
  const packet = JSON.parse(element('packet').textContent);
  const pad = element('pad'), strokes = [];
  let active = null, line, pointCount = 0, result;
  function sample(event) {
    if (pointCount >= 900) return;
    const box = pad.getBoundingClientRect();
    const clamp = (value, max) => Math.min(max, Math.max(0, Math.round(value)));
    const point = [clamp((event.clientX-box.left)*1000/box.width,1000),clamp((event.clientY-box.top)*300/box.height,300)];
    const stroke = strokes[strokes.length-1], last = stroke[stroke.length-1];
    if (last && last[0] === point[0] && last[1] === point[1]) return;
    stroke.push(point); pointCount++;
    line.setAttribute('points',stroke.map(p=>p.join(',')).join(' '));
  }
  pad.addEventListener('pointerdown',event=>{
    if (active !== null || event.button !== 0 || pointCount >= 900 || strokes.length >= 60) return;
    active=event.pointerId;pad.setPointerCapture(active);strokes.push([]);
    line=document.createElementNS('http://www.w3.org/2000/svg','polyline');
    line.setAttribute('stroke','#17251f');line.setAttribute('stroke-width','3');line.setAttribute('fill','none');
    line.setAttribute('stroke-linecap','round');line.setAttribute('stroke-linejoin','round');pad.append(line);sample(event);
  });
  pad.addEventListener('pointermove',event=>{if(event.pointerId===active)sample(event);});
  pad.addEventListener('pointerup',event=>{if(event.pointerId===active){sample(event);active=null;}});
  pad.addEventListener('lostpointercapture',()=>{active=null;});
  element('clear').onclick=()=>{active=null;strokes.length=0;pointCount=0;pad.replaceChildren();};
  element('form').onsubmit=event=>{
    event.preventDefault();
    const name=element('name').value.trim();
    if(!element('accepted').checked||!name||!strokes.some(s=>s.length>1)){
      element('error').textContent=packet.snapshot.text.error;return;
    }
    result={format:'reschuhe-signature-v1',snapshot:packet.snapshot,id:packet.snapshot.id,digest:packet.digest,
      signature:{name,accepted:true,evidence:element('evidence').checked,marketing:element('marketing').checked,signedAt:Date.now(),strokes}};
    const key=window.sha256(packet.token);
    const v=result.signature;
    result.mac=window.sha256.hmac(key,JSON.stringify([result.format,result.id,result.digest,v.name,v.accepted,v.evidence,v.marketing,v.signedAt,v.strokes]));
    element('form').hidden=true;element('done').hidden=false;element('send').focus();
  };
  element('send').onclick=async()=>{
    const button=element('send');
    const file=new File([JSON.stringify(result)],'ReSchuhe-'+packet.snapshot.number+'-'+result.id+'.txt',{type:'text/plain'});
    if (!navigator.canShare?.({files:[file]})) {
      element('transfer-status').textContent=element('transfer-help').textContent;
      element('save').focus();
      return;
    }
    button.disabled=true;element('transfer-status').textContent='';
    try {await navigator.share({files:[file]});}
    catch (err) {element('transfer-status').textContent=err.name==='AbortError'?button.dataset.cancel:element('transfer-help').textContent;}
    finally {button.disabled=false;}
  };
  element('save').onclick=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(result)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='ReSchuhe-'+packet.snapshot.number+'-'+result.id+'.json';
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
  };
})();
